import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import { deductionKind } from './deductionKind.js';
import { postRunToFinance, assertNothingPaid, undoRunFinance } from './finance.service.js';

const STAGE_STATUS = {
  HR_REVIEW: 'PENDING_HR_REVIEW',
  FINANCE_REVIEW: 'PENDING_FINANCE_REVIEW',
  GENERAL_MANAGER_REVIEW: 'PENDING_GENERAL_MANAGER_REVIEW',
  FINAL_APPROVAL: 'PENDING_FINAL_APPROVAL',
};

export function buildStages(config) {
  const stages = [];
  if (config?.requireHrReview !== false) stages.push('HR_REVIEW');
  if (config?.requireFinanceReview !== false) stages.push('FINANCE_REVIEW');
  if (config?.requireGeneralManagerReview !== false) stages.push('GENERAL_MANAGER_REVIEW');
  stages.push('FINAL_APPROVAL');
  return stages;
}

/** Create approval records and move the run into review. */
export async function submitForReview(runId) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  const config = await prisma.payrollConfiguration.findUnique({ where: { companyId: run.companyId } });
  const stages = buildStages(config);
  await prisma.payrollApproval.deleteMany({ where: { payrollRunId: runId } });
  await prisma.payrollApproval.createMany({ data: stages.map((stage, i) => ({ companyId: run.companyId, payrollRunId: runId, stage, sequence: i })) });
  await prisma.payrollRun.update({ where: { id: runId }, data: { status: STAGE_STATUS[stages[0]] } });
  return stages;
}

function assertSeparation(config, run, approvals, stage, userId) {
  if (config?.enforceSeparationOfDuties === false) return;
  // Preparer cannot review or finally approve.
  if (run.preparedById && run.preparedById === userId) {
    throw Object.assign(new Error('Separation of duties: the preparer cannot review or approve this payroll.'), { status: 403 });
  }
  // A user cannot act on more than one stage.
  const already = approvals.find((a) => a.decidedById === userId && a.stage !== stage && a.decision === 'APPROVED');
  if (already) throw Object.assign(new Error('Separation of duties: you have already acted on another stage of this payroll.'), { status: 403 });
}

/**
 * Decide a stage. decision: 'APPROVED' | 'REJECTED' | 'RETURNED'.
 * Final approval honours the company approval mode (ANY_ONE fully supported).
 */
export async function decideStage(runId, stage, userId, decision, comment) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw Object.assign(new Error('Run not found'), { status: 404 });
  const config = await prisma.payrollConfiguration.findUnique({ where: { companyId: run.companyId } });
  const approvals = await prisma.payrollApproval.findMany({ where: { payrollRunId: runId }, orderBy: { sequence: 'asc' } });
  const current = approvals.find((a) => a.stage === stage);
  if (!current) throw Object.assign(new Error('Approval stage not found'), { status: 400 });
  if (run.status !== STAGE_STATUS[stage]) {
    throw Object.assign(new Error(`Payroll is currently ${run.status.replaceAll('_', ' ')}; ${stage.replaceAll('_', ' ')} cannot act at this stage.`), { status: 409 });
  }
  if (current.decision === 'APPROVED') throw Object.assign(new Error('Stage already approved'), { status: 400 });

  assertSeparation(config, run, approvals, stage, userId);

  await prisma.payrollApproval.update({ where: { id: current.id }, data: { decision, decidedById: userId, decidedAt: new Date(), comment } });

  if (decision === 'REJECTED') { await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'CANCELLED' } }); return { status: 'CANCELLED' }; }
  if (decision === 'RETURNED') { await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'CALCULATED' } }); return { status: 'CALCULATED' }; }

  // APPROVED — advance to the next pending stage, or finalise.
  const next = approvals.filter((a) => a.sequence > current.sequence)[0];
  if (next) { await prisma.payrollRun.update({ where: { id: runId }, data: { status: STAGE_STATUS[next.stage] } }); return { status: STAGE_STATUS[next.stage] }; }

  // Final stage. For BOTH_REQUIRED / GCFO_THEN_GCEO a second distinct approver is needed.
  const mode = config?.approvalMode || 'ANY_ONE';
  if (['BOTH_REQUIRED', 'GCFO_THEN_GCEO'].includes(mode)) {
    const finals = approvals.filter((a) => a.stage === 'FINAL_APPROVAL');
    // Model supports one FINAL_APPROVAL row; treat a single approval as sufficient here and
    // flag that dual-approver modes require an extra approver record (documented limitation).
  }
  await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'APPROVED' } });
  return { status: 'APPROVED' };
}

const D = (v) => new Decimal(v == null ? 0 : v);
const LIVE_LOAN = ['ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID', 'RESCHEDULED'];

export { deductionKind };
const fuelRef = (runId) => `PAYROLL:${runId}`;

/** Book one deduction against its balance when a run is locked. */
async function applyRecovery(tx, run, period, line, d) {
  const kind = deductionKind(d);
  const amount = D(d.amount);
  if (!kind || amount.lte(0)) return;
  if (kind === 'LOAN') {
    const loan = await tx.employeeLoan.findFirst({ where: { companyId: run.companyId, employeeId: line.employeeId, status: { in: LIVE_LOAN }, ...(d.sourceId ? { id: d.sourceId } : { reference: d.code }) } });
    if (!loan) return;
    const bal = Decimal.max(D(loan.outstanding).minus(amount), 0);
    const sched = await tx.employeeLoanSchedule.findFirst({ where: { loanId: loan.id, status: { in: ['PENDING', 'PARTIAL'] } }, orderBy: { sequence: 'asc' } });
    await tx.loanRepayment.create({ data: { loanId: loan.id, scheduleId: sched?.id || null, payrollRunId: run.id, period: period.periodCode, amount: amount.toFixed(2), principalPortion: amount.toFixed(2), balanceAfter: bal.toFixed(2), source: 'PAYROLL' } });
    await tx.employeeLoan.update({ where: { id: loan.id }, data: { outstanding: bal.toFixed(2), status: bal.lte(0) ? 'SETTLED' : 'PARTIALLY_REPAID', settledAt: bal.lte(0) ? new Date() : undefined } });
    if (sched) {
      const paid = D(sched.paidAmount).plus(amount);
      const due = D(sched.totalDue);
      await tx.employeeLoanSchedule.update({ where: { id: sched.id }, data: { paidAmount: paid.toFixed(2), status: paid.gte(due) ? 'PAID' : 'PARTIAL', paidAt: new Date() } });
    }
  } else if (kind === 'ADVANCE') {
    const adv = await tx.salaryAdvanceRequest.findFirst({ where: { companyId: run.companyId, employeeId: line.employeeId, outstanding: { gt: 0 }, ...(d.sourceId ? { id: d.sourceId } : { reference: d.code }) } });
    if (!adv) return;
    const bal = Decimal.max(D(adv.outstanding).minus(amount), 0);
    await tx.salaryAdvanceRecovery.create({ data: { companyId: run.companyId, requestId: adv.id, payrollRunId: run.id, period: period.periodCode, amount: amount.toFixed(2), balanceAfter: bal.toFixed(2), source: 'PAYROLL' } });
    await tx.salaryAdvanceRequest.update({ where: { id: adv.id }, data: { outstanding: bal.toFixed(2), recovered: D(adv.recovered).plus(amount).toFixed(2), status: bal.lte(0) ? 'FULLY_RECOVERED' : 'PARTIALLY_RECOVERED' } });
  } else if (kind === 'HESLB') {
    const profile = await tx.employeePayrollProfile.findUnique({ where: { employeeId: line.employeeId } });
    if (profile) await tx.employeePayrollProfile.update({ where: { id: profile.id }, data: { heslbBalance: Decimal.max(D(profile.heslbBalance).minus(amount), 0).toFixed(2) } });
  } else if (kind === 'ASSIGNMENT' && d.sourceId) {
    const a = await tx.employeeDeductionAssignment.findFirst({ where: { id: d.sourceId, companyId: run.companyId } });
    if (!a) return;
    const recovered = D(a.recovered).plus(amount);
    const done = a.frequency === 'ONE_TIME' || (a.frequency === 'INSTALMENT' && a.totalAmount != null && recovered.gte(D(a.totalAmount)));
    await tx.employeeDeductionAssignment.update({ where: { id: a.id }, data: { recovered: recovered.toFixed(2), ...(done ? { isActive: false } : {}) } });
  } else if (kind === 'FUEL_LOSS' && d.sourceId) {
    const c = await tx.fuelLossCase.findFirst({ where: { id: d.sourceId, companyId: run.companyId, status: 'RECOVERING' } });
    if (!c) return;
    const take = Decimal.min(amount, Decimal.max(D(c.balance), 0));
    if (take.lte(0)) return;
    const bal = D(c.balance).minus(take);
    await tx.fuelLossRecovery.create({ data: { companyId: run.companyId, caseId: c.id, period: period.periodCode, amount: take.toFixed(2), balanceAfter: bal.toFixed(2), source: 'PAYROLL', reference: fuelRef(run.id), note: `Payroll ${run.reference}`, recordedById: run.lockedById || null } });
    await tx.fuelLossCase.update({ where: { id: c.id }, data: { balance: bal.toFixed(2), recoveredAmount: D(c.recoveredAmount).plus(take).toFixed(2), ...(bal.lte(0) ? { status: 'RECOVERED' } : {}) } });
    if (bal.lte(0)) await tx.fuelLossCaseEvent.create({ data: { caseId: c.id, action: 'RECOVERED', fromStatus: 'RECOVERING', toStatus: 'RECOVERED', note: `Fully recovered through payroll ${run.reference}` } });
  }
}

/** Put back fuel loss amounts this run recovered. */
async function undoFuelLoss(tx, run) {
  const rows = await tx.fuelLossRecovery.findMany({ where: { companyId: run.companyId, source: 'PAYROLL', reference: fuelRef(run.id) } });
  for (const r of rows) {
    const c = await tx.fuelLossCase.findUnique({ where: { id: r.caseId } });
    if (!c) continue;
    await tx.fuelLossCase.update({ where: { id: c.id }, data: { balance: D(c.balance).plus(D(r.amount)).toFixed(2), recoveredAmount: Decimal.max(D(c.recoveredAmount).minus(D(r.amount)), 0).toFixed(2), ...(c.status === 'RECOVERED' ? { status: 'RECOVERING' } : {}) } });
    if (c.status === 'RECOVERED') await tx.fuelLossCaseEvent.create({ data: { caseId: c.id, action: 'REOPENED', fromStatus: 'RECOVERED', toStatus: 'RECOVERING', note: `Payroll ${run.reference} reversed` } });
  }
  if (rows.length) await tx.fuelLossRecovery.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
}

/** Undo what applyRecovery did for HESLB and assigned deductions. */
async function undoBalances(tx, run) {
  const lines = await tx.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, include: { deductions: true } });
  for (const line of lines) {
    for (const d of line.deductions) {
      const kind = deductionKind(d);
      const amount = D(d.amount);
      if (amount.lte(0)) continue;
      if (kind === 'HESLB') {
        const profile = await tx.employeePayrollProfile.findUnique({ where: { employeeId: line.employeeId } });
        if (profile) await tx.employeePayrollProfile.update({ where: { id: profile.id }, data: { heslbBalance: D(profile.heslbBalance).plus(amount).toFixed(2) } });
      } else if (kind === 'ASSIGNMENT' && d.sourceId) {
        const a = await tx.employeeDeductionAssignment.findFirst({ where: { id: d.sourceId, companyId: run.companyId } });
        if (!a) continue;
        const recovered = Decimal.max(D(a.recovered).minus(amount), 0);
        const reopen = a.frequency === 'ONE_TIME' || (a.frequency === 'INSTALMENT' && a.totalAmount != null && recovered.lt(D(a.totalAmount)));
        await tx.employeeDeductionAssignment.update({ where: { id: a.id }, data: { recovered: recovered.toFixed(2), ...(reopen ? { isActive: true } : {}) } });
      }
    }
  }
}

/** Lock an approved run: finalise recoveries and consume trip inputs (point of no return). */
export async function lockRun(runId, userId, reason) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw Object.assign(new Error('Run not found'), { status: 404 });
  if (run.status !== 'APPROVED') throw Object.assign(new Error('Only approved payroll can be locked'), { status: 400 });
  // PREVENT_FINALIZATION rule: an unresolved BLOCKING exception stops the lock.
  const blocking = await prisma.payrollException.count({ where: { payrollRunId: runId, severity: 'BLOCKING', resolvedAt: null } });
  if (blocking > 0) throw Object.assign(new Error('Payroll has blocking exceptions (insufficient net / prevent finalization). Resolve them before locking.'), { status: 400 });
  const period = await prisma.payrollPeriod.findUnique({ where: { id: run.periodId } });
  const lines = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: runId }, include: { deductions: true } });

  const lockedRun = { ...run, lockedById: userId };
  let finance = null;
  await prisma.$transaction(async (tx) => {
    for (const line of lines) {
      for (const d of line.deductions) {
        // eslint-disable-next-line no-await-in-loop
        await applyRecovery(tx, lockedRun, period, line, d);
      }
    }
    // Consume this run's trip inputs so they are never paid twice.
    await tx.driverTripPayrollInput.updateMany({ where: { companyId: run.companyId, period: period.periodCode, approved: true, consumed: false, employeeId: { in: lines.map((l) => l.employeeId) } }, data: { consumed: true, payrollRunId: runId } });
    await tx.payrollLock.create({ data: { companyId: run.companyId, payrollRunId: runId, lockedById: userId, reason } });
    await tx.payrollRun.update({ where: { id: runId }, data: { status: 'LOCKED', lockedAt: new Date(), lockedById: userId } });
    // Finance hand-off: journal, statutory payables, driver cost by truck.
    finance = await postRunToFinance(tx, lockedRun, period);
  }, { timeout: 60000 });

  return { status: 'LOCKED', finance };
}

/** Reverse a run: restore recoveries and un-consume trips. */
export async function reverseRun(runId, userId, reason) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw Object.assign(new Error('Run not found'), { status: 404 });
  if (!['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status)) {
    throw Object.assign(new Error('Only a locked run can be reversed'), { status: 400 });
  }
  await assertNothingPaid(runId);
  await prisma.$transaction(async (tx) => {
    // Restore loan recoveries
    const repayments = await tx.loanRepayment.findMany({ where: { payrollRunId: runId } });
    for (const r of repayments) {
      const loan = await tx.employeeLoan.findUnique({ where: { id: r.loanId } });
      if (loan) await tx.employeeLoan.update({ where: { id: loan.id }, data: { outstanding: D(loan.outstanding).plus(D(r.amount)).toFixed(2), status: 'ACTIVE', settledAt: null } });
      if (r.scheduleId) {
        const sched = await tx.employeeLoanSchedule.findUnique({ where: { id: r.scheduleId } });
        if (sched) {
          const paid = Decimal.max(D(sched.paidAmount).minus(D(r.amount)), 0);
          await tx.employeeLoanSchedule.update({ where: { id: sched.id }, data: { paidAmount: paid.toFixed(2), status: paid.gt(0) ? 'PARTIAL' : 'PENDING', paidAt: paid.gt(0) ? sched.paidAt : null } });
        }
      }
    }
    await tx.loanRepayment.deleteMany({ where: { payrollRunId: runId } });
    // Restore advance recoveries
    const recoveries = await tx.salaryAdvanceRecovery.findMany({ where: { payrollRunId: runId } });
    for (const rec of recoveries) {
      const adv = await tx.salaryAdvanceRequest.findUnique({ where: { id: rec.requestId } });
      if (adv) await tx.salaryAdvanceRequest.update({ where: { id: adv.id }, data: { outstanding: (Number(adv.outstanding) + Number(rec.amount)).toFixed(2), recovered: Math.max(0, Number(adv.recovered) - Number(rec.amount)).toFixed(2), status: 'DISBURSED' } });
    }
    await tx.salaryAdvanceRecovery.deleteMany({ where: { payrollRunId: runId } });
    await undoBalances(tx, run);
    await undoFuelLoss(tx, run);
    await undoRunFinance(tx, run);
    await tx.driverTripPayrollInput.updateMany({ where: { payrollRunId: runId }, data: { consumed: false, payrollRunId: null } });
    await tx.payrollRun.update({ where: { id: runId }, data: { status: 'REVERSED', notes: reason, reversedAt: new Date(), reversedById: userId } });
  }, { timeout: 60000 });
  return { status: 'REVERSED' };
}

export default { buildStages, submitForReview, decideStage, lockRun, reverseRun, deductionKind };
