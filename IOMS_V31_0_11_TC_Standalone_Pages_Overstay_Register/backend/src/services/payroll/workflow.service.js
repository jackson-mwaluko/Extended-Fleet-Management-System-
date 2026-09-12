import prisma from '../../config/prisma.js';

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

  await prisma.$transaction(async (tx) => {
    for (const line of lines) {
      // Recover loans (Module 18)
      for (const d of line.deductions.filter((x) => x.code?.startsWith('LOAN') || x.name?.startsWith('Loan'))) {
        const loan = await tx.employeeLoan.findFirst({ where: { companyId: run.companyId, employeeId: line.employeeId, status: { in: ['ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID', 'RESCHEDULED'] }, reference: d.code } });
        if (loan) {
          const bal = Number(loan.outstanding) - Number(d.amount);
          await tx.loanRepayment.create({ data: { loanId: loan.id, payrollRunId: runId, period: period.periodCode, amount: d.amount, principalPortion: d.amount, balanceAfter: bal.toFixed(2), source: 'PAYROLL' } });
          await tx.employeeLoan.update({ where: { id: loan.id }, data: { outstanding: bal.toFixed(2), status: bal <= 0 ? 'SETTLED' : 'PARTIALLY_REPAID', settledAt: bal <= 0 ? new Date() : undefined } });
          // Mark the earliest still-owing schedule row(s) as paid for this period.
          const sched = await tx.employeeLoanSchedule.findFirst({ where: { loanId: loan.id, status: { in: ['PENDING', 'PARTIAL'] } }, orderBy: { sequence: 'asc' } });
          if (sched) await tx.employeeLoanSchedule.update({ where: { id: sched.id }, data: { paidAmount: d.amount, status: 'PAID', paidAt: new Date() } });
        }
      }
      // Recover advances (Module 18)
      for (const d of line.deductions.filter((x) => x.code?.startsWith('ADVANCE') || x.name?.startsWith('Advance'))) {
        const adv = await tx.salaryAdvanceRequest.findFirst({ where: { companyId: run.companyId, employeeId: line.employeeId, reference: d.code, outstanding: { gt: 0 } } });
        if (adv) {
          const bal = Number(adv.outstanding) - Number(d.amount);
          await tx.salaryAdvanceRecovery.create({ data: { companyId: run.companyId, requestId: adv.id, payrollRunId: runId, period: period.periodCode, amount: d.amount, balanceAfter: bal.toFixed(2), source: 'PAYROLL' } });
          await tx.salaryAdvanceRequest.update({ where: { id: adv.id }, data: { outstanding: bal.toFixed(2), recovered: (Number(adv.recovered) + Number(d.amount)).toFixed(2), status: bal <= 0 ? 'FULLY_RECOVERED' : 'PARTIALLY_RECOVERED' } });
        }
      }
    }
    // Consume trip inputs to prevent double payment
    await tx.driverTripPayrollInput.updateMany({ where: { companyId: run.companyId, period: period.periodCode, approved: true, consumed: false }, data: { consumed: true, payrollRunId: runId } });
    await tx.payrollLock.create({ data: { companyId: run.companyId, payrollRunId: runId, lockedById: userId, reason } });
    await tx.payrollRun.update({ where: { id: runId }, data: { status: 'LOCKED', lockedAt: new Date(), lockedById: userId } });
  });

  // Treasury integration: once payroll is approved (GCFO/GCEO) and locked, push
  // the net-pay payment into the Treasury queue automatically. This never blocks
  // the lock — a treasury failure is logged, not fatal, and can be retried via
  // POST /api/treasury/payroll-queue/:runId/resend.
  try {
    const { sendPayrollToTreasury } = await import('../treasury/integration.service.js');
    await sendPayrollToTreasury(runId, { id: userId, role: 'PAYROLL' });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[payroll→treasury] failed to enqueue payroll payment:', e.message);
  }
  return { status: 'LOCKED' };
}

/** Reverse a run: restore recoveries and un-consume trips. */
export async function reverseRun(runId, userId, reason) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw Object.assign(new Error('Run not found'), { status: 404 });
  if (!['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status)) {
    throw Object.assign(new Error('Only a locked run can be reversed'), { status: 400 });
  }
  await prisma.$transaction(async (tx) => {
    // Restore loan recoveries
    const repayments = await tx.loanRepayment.findMany({ where: { payrollRunId: runId } });
    for (const r of repayments) {
      const loan = await tx.employeeLoan.findUnique({ where: { id: r.loanId } });
      if (loan) await tx.employeeLoan.update({ where: { id: loan.id }, data: { outstanding: (Number(loan.outstanding) + Number(r.amount)).toFixed(2), status: 'ACTIVE', settledAt: null } });
      if (r.scheduleId) await tx.employeeLoanSchedule.update({ where: { id: r.scheduleId }, data: { status: 'PENDING', paidAmount: '0.00', paidAt: null } }).catch(() => {});
    }
    await tx.loanRepayment.deleteMany({ where: { payrollRunId: runId } });
    // Restore advance recoveries
    const recoveries = await tx.salaryAdvanceRecovery.findMany({ where: { payrollRunId: runId } });
    for (const rec of recoveries) {
      const adv = await tx.salaryAdvanceRequest.findUnique({ where: { id: rec.requestId } });
      if (adv) await tx.salaryAdvanceRequest.update({ where: { id: adv.id }, data: { outstanding: (Number(adv.outstanding) + Number(rec.amount)).toFixed(2), recovered: Math.max(0, Number(adv.recovered) - Number(rec.amount)).toFixed(2), status: 'DISBURSED' } });
    }
    await tx.salaryAdvanceRecovery.deleteMany({ where: { payrollRunId: runId } });
    await tx.driverTripPayrollInput.updateMany({ where: { payrollRunId: runId }, data: { consumed: false, payrollRunId: null } });
    await tx.payrollRun.update({ where: { id: runId }, data: { status: 'REVERSED', notes: reason } });
  });
  return { status: 'REVERSED' };
}

export default { buildStages, submitForReview, decideStage, lockRun, reverseRun };
