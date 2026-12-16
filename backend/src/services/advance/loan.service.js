import prisma from '../../config/prisma.js';
import { generateSchedule } from './amortization.service.js';
import { MAX_TERM, termLabel } from './terms.js';
import { buildLoanStages, loanSteps } from '../approvals/hrChains.service.js';

const num = (v) => (v == null ? 0 : Number(v));
const LOAN_STAGES = ['MANAGER', 'FINANCE', 'FINAL'];
const nextPeriod = () => { const d = new Date(); const t = d.getUTCFullYear() * 12 + d.getUTCMonth() + 1; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const currentPeriod = () => { const d = new Date(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };

/** Compute schedule + totals for a set of loan terms (used for preview and create). */
export function quoteLoan({ principal, interestMethod, interestRate, numberOfInstallments, processingFee, startPeriod }) {
  return generateSchedule({ principal, interestMethod, interestRate, numberOfInstallments, processingFee, startPeriod: startPeriod || nextPeriod() });
}

export async function createLoan(companyId, employeeId, body, userId) {
  let loanType = null;
  if (body.loanTypeId) loanType = await prisma.employeeLoanType.findUnique({ where: { id: body.loanTypeId } });
  const installments = parseInt(body.numberOfInstallments, 10) || 1;
  const maxInstallments = Math.min(loanType?.maxInstallments || MAX_TERM, MAX_TERM);
  if (installments < 1 || installments > maxInstallments) {
    throw Object.assign(new Error(`Repayment can run for at most ${termLabel(maxInstallments)} (${maxInstallments} payrolls).`), { status: 400 });
  }
  const interestMethod = body.interestMethod || loanType?.interestMethod || 'INTEREST_FREE';
  const interestRate = body.interestRate != null ? num(body.interestRate) : num(loanType?.defaultInterestRate);
  const processingFee = body.processingFee != null ? num(body.processingFee)
    : (loanType ? num(loanType.processingFeeFixed) + (num(body.principal) * num(loanType.processingFeePercent) / 100) : 0);
  const quote = quoteLoan({ principal: body.principal, interestMethod, interestRate, numberOfInstallments: body.numberOfInstallments, processingFee, startPeriod: body.startPeriod });
  const ref = `LN-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;

  return prisma.employeeLoan.create({
    data: {
      companyId, employeeId, loanTypeId: body.loanTypeId || null, reference: ref, type: interestMethod,
      principal: num(body.principal).toFixed(2), interestRate: interestRate.toFixed(4), processingFee: processingFee.toFixed(2),
      numberOfInstallments: body.numberOfInstallments || quote.rows.length, totalInterest: quote.totalInterest.toFixed(2), totalPayable: quote.totalPayable.toFixed(2),
      installment: quote.installment.toFixed(2), outstanding: quote.totalPayable.toFixed(2), reason: body.reason,
      startPeriod: body.startPeriod || nextPeriod(), status: 'DRAFT', priority: body.priority || 100, createdById: userId,
      guarantors: body.guarantors?.length ? { create: body.guarantors.map((g) => ({ type: g.type || 'INTERNAL_EMPLOYEE', employeeId: g.employeeId || null, name: g.name, nationalId: g.nationalId, phone: g.phone, relationship: g.relationship, guaranteedAmount: g.guaranteedAmount != null ? num(g.guaranteedAmount).toFixed(2) : null })) } : undefined,
    },
    include: { guarantors: true },
  });
}

export async function submitLoan(loanId) {
  const loan = await prisma.employeeLoan.findUnique({ where: { id: loanId } });
  if (!loan) throw Object.assign(new Error('Loan not found'), { status: 404 });
  await prisma.loanApproval.deleteMany({ where: { loanId } });
  const stages = buildLoanStages(await loanSteps(loan.companyId));
  await prisma.loanApproval.createMany({ data: stages.map((stage, i) => ({ companyId: loan.companyId, loanId, stage, sequence: i })) });
  return prisma.employeeLoan.update({ where: { id: loanId }, data: { status: 'PENDING_APPROVAL', submittedAt: new Date() } });
}

export async function decideLoan(loanId, stage, userId, decision, comment) {
  const loan = await prisma.employeeLoan.findUnique({ where: { id: loanId }, include: { approvals: { orderBy: { sequence: 'asc' } } } });
  if (!loan) throw Object.assign(new Error('Loan not found'), { status: 404 });
  const current = loan.approvals.find((a) => a.stage === stage);
  if (!current) throw Object.assign(new Error('Stage not in this loan'), { status: 400 });
  if (current.decision === 'APPROVED') throw Object.assign(new Error('Stage already approved'), { status: 400 });
  // Steps are decided in order: an earlier step still waiting blocks this one.
  const waiting = loan.approvals.find((a) => a.sequence < current.sequence && a.decision !== 'APPROVED');
  if (waiting) throw Object.assign(new Error(`This loan is waiting for the ${waiting.stage.toLowerCase()} step first.`), { status: 409 });
  const applicant = await prisma.employee.findUnique({ where: { id: loan.employeeId }, select: { userId: true } });
  if (applicant?.userId === userId) throw Object.assign(new Error('You cannot approve your own loan.'), { status: 403 });

  await prisma.loanApproval.update({ where: { id: current.id }, data: { decision, decidedById: userId, decidedAt: new Date(), comment } });
  if (decision === 'REJECTED') { await prisma.employeeLoan.update({ where: { id: loanId }, data: { status: 'REJECTED' } }); return { status: 'REJECTED' }; }
  if (decision === 'RETURNED') { await prisma.employeeLoan.update({ where: { id: loanId }, data: { status: 'RETURNED' } }); return { status: 'RETURNED' }; }
  const next = loan.approvals.filter((a) => a.sequence > current.sequence)[0];
  if (next) return { status: 'PENDING_APPROVAL' };
  await prisma.employeeLoan.update({ where: { id: loanId }, data: { status: 'APPROVED', approvedAt: new Date(), approvedById: userId } });
  return { status: 'APPROVED' };
}

/**
 * Disburse inside a transaction: the amortization schedule, and the loan
 * active. Only an APPROVED loan, and only once (the status is claimed).
 * Returns the quote (totalPayable, netDisbursed, installment). Also used by
 * Treasury, which records the cash leaving the bank in the same transaction.
 */
export async function disburseLoanTx(tx, loan, userId) {
  const quote = quoteLoan({ principal: num(loan.principal), interestMethod: loan.type, interestRate: num(loan.interestRate), numberOfInstallments: loan.numberOfInstallments, processingFee: num(loan.processingFee), startPeriod: loan.startPeriod });
  const claimed = await tx.employeeLoan.updateMany({ where: { id: loan.id, status: 'APPROVED' }, data: { status: 'ACTIVE', disbursedAt: new Date(), disbursedById: userId, outstanding: quote.totalPayable.toFixed(2), installment: quote.installment.toFixed(2) } });
  if (claimed.count !== 1) throw Object.assign(new Error('Only approved loans can be disbursed'), { status: 400 });
  await tx.employeeLoanSchedule.deleteMany({ where: { loanId: loan.id } });
  await tx.employeeLoanSchedule.createMany({ data: quote.rows.map((r) => ({ loanId: loan.id, sequence: r.sequence, period: r.period, openingBalance: r.openingBalance, principalDue: r.principalDue, interestDue: r.interestDue, feeDue: r.feeDue, totalDue: r.totalDue, closingBalance: r.closingBalance })) });
  return quote;
}

/** Disburse: persist the amortization schedule and activate the loan. */
export async function disburseLoan(loanId, userId, body) {
  const loan = await prisma.employeeLoan.findUnique({ where: { id: loanId } });
  if (!loan) throw Object.assign(new Error('Loan not found'), { status: 404 });
  if (loan.status !== 'APPROVED') throw Object.assign(new Error('Only approved loans can be disbursed'), { status: 400 });
  const quote = await prisma.$transaction((tx) => disburseLoanTx(tx, loan, userId));
  return { status: 'ACTIVE', installment: quote.installment.toNumber() };
}

/** Record a manual (outside-payroll) repayment or additional/early repayment. */
export async function recordLoanRepayment(loanId, userId, amount, method = 'MANUAL') {
  const loan = await prisma.employeeLoan.findUnique({ where: { id: loanId } });
  if (!loan) throw Object.assign(new Error('Loan not found'), { status: 404 });
  const amt = Math.min(num(amount), num(loan.outstanding));
  const balance = num(loan.outstanding) - amt;
  await prisma.$transaction([
    prisma.loanRepayment.create({ data: { loanId, period: currentPeriod(), amount: amt.toFixed(2), principalPortion: amt.toFixed(2), balanceAfter: balance.toFixed(2), source: 'MANUAL', method, recordedById: userId } }),
    prisma.employeeLoan.update({ where: { id: loanId }, data: { outstanding: balance.toFixed(2), status: balance <= 0 ? 'SETTLED' : 'PARTIALLY_REPAID', settledAt: balance <= 0 ? new Date() : undefined } }),
  ]);
  return { status: balance <= 0 ? 'SETTLED' : 'PARTIALLY_REPAID', balanceAfter: balance };
}

export async function rescheduleLoan(loanId, userId, body) {
  const loan = await prisma.employeeLoan.findUnique({ where: { id: loanId } });
  if (!loan) throw Object.assign(new Error('Loan not found'), { status: 404 });
  const outstanding = num(loan.outstanding);
  const quote = quoteLoan({ principal: outstanding, interestMethod: body.interestMethod || loan.type, interestRate: body.interestRate != null ? num(body.interestRate) : num(loan.interestRate), numberOfInstallments: body.numberOfInstallments, processingFee: 0, startPeriod: body.startPeriod || nextPeriod() });
  await prisma.$transaction(async (tx) => {
    await tx.employeeLoanSchedule.deleteMany({ where: { loanId } });
    await tx.employeeLoanSchedule.createMany({ data: quote.rows.map((r) => ({ loanId, sequence: r.sequence, period: r.period, openingBalance: r.openingBalance, principalDue: r.principalDue, interestDue: r.interestDue, feeDue: r.feeDue, totalDue: r.totalDue, closingBalance: r.closingBalance })) });
    await tx.employeeLoan.update({ where: { id: loanId }, data: { status: 'RESCHEDULED', numberOfInstallments: quote.rows.length, installment: quote.installment.toFixed(2), outstanding: quote.totalPayable.toFixed(2), totalPayable: quote.totalPayable.toFixed(2), totalInterest: quote.totalInterest.toFixed(2) } });
  });
  return { status: 'RESCHEDULED' };
}

export async function settleLoan(loanId, userId) {
  return prisma.employeeLoan.update({ where: { id: loanId }, data: { status: 'SETTLED', outstanding: '0.00', settledAt: new Date() } });
}
export async function writeOffLoan(loanId, userId, reason) {
  return prisma.employeeLoan.update({ where: { id: loanId }, data: { status: 'WRITTEN_OFF', writtenOffAt: new Date(), reason: reason || undefined } });
}

export { LOAN_STAGES, currentPeriod, nextPeriod };
