import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import { deductionKind } from './deductionKind.js';
import { postRunToFinance, assertNothingPaid, undoRunFinance } from './finance.service.js';
import ApiError from '../../utils/ApiError.js';
import { FINAL_STAGES, STAGE_ROLES, STAGE_STATUS, buildStages, nextApprovals, requiresApprovalRestart, separationIssue } from './approvalPlan.js';

const SUBMITTABLE = ['CALCULATED', 'REVIEW_REQUIRED'];
const RESTART_MESSAGE = 'This run was submitted before its final approval requirements could be enforced. Restart approval to use the configured workflow.';

async function lockWorkflowRow(tx, runId) {
  await tx.$queryRaw`SELECT id FROM "PayrollRun" WHERE id = ${runId} FOR UPDATE`;
  const run = await tx.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw ApiError.notFound('Run not found');
  return run;
}

/** Create approval records and move the run into review. */
export async function submitForReview(runId) {
  return prisma.$transaction(async (tx) => {
    const run = await lockWorkflowRow(tx, runId);
    const config = await tx.payrollConfiguration.findUnique({ where: { companyId: run.companyId } });
    if (!SUBMITTABLE.includes(run.status) && !requiresApprovalRestart(run, config)) throw ApiError.conflict('This run cannot be submitted for approval in its current status.');
    const blocking = await tx.payrollException.count({ where: { payrollRunId: runId, severity: 'BLOCKING', status: 'OPEN' } });
    if (blocking) throw ApiError.badRequest('Resolve blocking exceptions before submitting');
    const stages = buildStages(config);
    await tx.payrollApproval.deleteMany({ where: { payrollRunId: runId } });
    await tx.payrollApproval.createMany({ data: stages.map((stage, sequence) => ({ companyId: run.companyId, payrollRunId: runId, stage, sequence })) });
    await tx.payrollRun.update({ where: { id: runId }, data: { status: STAGE_STATUS[stages[0]], finalApprovalMode: config?.approvalMode ?? 'ANY_ONE', approvalSeparation: config?.enforceSeparationOfDuties !== false } });
    return stages;
  });
}

/**
 * Decide a stage. decision: 'APPROVED' | 'REJECTED' | 'RETURNED'.
 * The final approval plan is fixed when the run is submitted.
 */
export async function decideStage(runId, stage, actor, decision, comment) {
  if (!Object.hasOwn(STAGE_STATUS, stage) || !['APPROVED', 'REJECTED', 'RETURNED'].includes(decision)) throw ApiError.badRequest('Invalid payroll approval stage or decision.');
  if (STAGE_ROLES[stage] && STAGE_ROLES[stage] !== actor.role) throw ApiError.forbidden(`This step requires the ${STAGE_ROLES[stage]} role.`);

  return prisma.$transaction(async (tx) => {
    const run = await lockWorkflowRow(tx, runId);
    const config = await tx.payrollConfiguration.findUnique({ where: { companyId: run.companyId } });
    if (requiresApprovalRestart(run, config)) throw ApiError.conflict(RESTART_MESSAGE);
    const approvals = await tx.payrollApproval.findMany({ where: { payrollRunId: runId }, orderBy: { sequence: 'asc' } });
    const pending = nextApprovals(approvals, run.finalApprovalMode ?? 'ANY_ONE');
    const current = pending.find((step) => step.stage === stage);
    if (run.status !== STAGE_STATUS[stage] || !current) throw ApiError.conflict('This payroll is no longer waiting for that approval step.');
    const issue = separationIssue(config, run, approvals, stage, actor);
    if (issue) throw ApiError.forbidden(issue);

    await tx.payrollApproval.update({ where: { id: current.id }, data: { decision, decidedById: actor.id, decidedAt: new Date(), comment } });
    const next = approvals.find((step) => step.id !== current.id && step.decision === 'PENDING');
    let status = next ? STAGE_STATUS[next.stage] : 'APPROVED';
    if (decision === 'REJECTED') status = 'CANCELLED';
    if (decision === 'RETURNED') status = 'CALCULATED';
    await tx.payrollRun.update({ where: { id: runId }, data: { status } });
    return { status };
  });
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
  return prisma.$transaction(async (tx) => {
    const run = await lockWorkflowRow(tx, runId);
    if (run.status !== 'APPROVED') throw ApiError.badRequest('Only approved payroll can be locked');
    if (run.finalApprovalMode) {
      const finalStages = FINAL_STAGES[run.finalApprovalMode];
      const signed = await tx.payrollApproval.findMany({ where: { payrollRunId: runId, stage: { in: finalStages }, decision: 'APPROVED', decidedById: { not: null } } });
      if (new Set(signed.map((step) => step.stage)).size !== finalStages.length || new Set(signed.map((step) => step.decidedById)).size !== finalStages.length) {
        throw ApiError.conflict('All required final approvals must be recorded before locking payroll.');
      }
    } else {
      const config = await tx.payrollConfiguration.findUnique({ where: { companyId: run.companyId } });
      if (requiresApprovalRestart(run, config)) throw ApiError.conflict(RESTART_MESSAGE);
    }
    const blocking = await tx.payrollException.count({ where: { payrollRunId: run.id, severity: 'BLOCKING', resolvedAt: null } });
    if (blocking > 0) throw ApiError.badRequest('Payroll has blocking exceptions (insufficient net / prevent finalization). Resolve them before locking.');
    const period = await tx.payrollPeriod.findUnique({ where: { id: run.periodId } });
    const lines = await tx.payrollRunEmployee.findMany({ where: { payrollRunId: runId }, include: { deductions: true } });
    const lockedRun = { ...run, lockedById: userId };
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
    const finance = await postRunToFinance(tx, lockedRun, period);
    return { status: 'LOCKED', finance };
  }, { timeout: 60000 });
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
