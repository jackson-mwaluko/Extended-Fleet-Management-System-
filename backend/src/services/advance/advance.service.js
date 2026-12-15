import prisma from '../../config/prisma.js';
import { calculateEmployee } from '../payroll/calcEngine.js';
import { resolveStatutorySet } from '../payroll/statutory.service.js';
import { assessAdvance, buildAdvanceStages, limitPercent, D, round2 } from './eligibility.service.js';
import { employeeLimit as findEmployeeLimit } from './salaryPrivacy.service.js';

const num = (v) => (v == null ? 0 : Number(v));
const monthsBetween = (a, b) => (a ? Math.max(0, Math.round((b - new Date(a)) / (30.4375 * 86400000))) : null);
const currentPeriod = () => { const d = new Date(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const nextPeriod = () => { const d = new Date(); const t = d.getUTCFullYear() * 12 + d.getUTCMonth() + 1; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };

/** Resolve the active advance policy for a company (company override → global). */
export async function resolvePolicy(companyId, date = new Date()) {
  const policies = await prisma.salaryAdvancePolicy.findMany({
    where: { isActive: true, OR: [{ companyId }, { companyId: null }], effectiveFrom: { lte: date } },
    orderBy: { effectiveFrom: 'desc' },
  }).catch(() => []);
  const active = policies.filter((p) => !p.effectiveTo || new Date(p.effectiveTo) >= date);
  return active.find((p) => p.companyId === companyId) || active.find((p) => p.companyId == null) || null;
}

/** Estimate an employee's net pay from their current structure + statutory + existing recoveries. */
// Payroll runs whose lines are final enough to show what someone really earns.
const SETTLED_RUNS = ['APPROVED', 'LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PARTIALLY_PAID', 'PAID', 'STATUTORY_REMITTANCE_PENDING', 'COMPLETED'];

/**
 * Pay from the last three settled payslips: drivers paid by trip often have
 * no salary structure (or a basic of 0), and without this their advance limit
 * would be 0. Net is taken before past loan/advance recoveries, then today's
 * instalments come off it, the same as the structure-based estimate.
 */
export async function payFromPayslips(employeeId, monthlyRecoveries = 0) {
  const lines = await prisma.payrollRunEmployee.findMany({
    where: { employeeId, payrollRun: { status: { in: SETTLED_RUNS } } },
    orderBy: { createdAt: 'desc' }, take: 3,
    select: { grossPay: true, netPay: true, loanDeduction: true, advanceDeduction: true },
  }).catch(() => []);
  if (!lines.length) return null;
  const avg = (f) => lines.reduce((s, l) => s + f(l), 0) / lines.length;
  const gross = avg((l) => num(l.grossPay));
  const netBefore = avg((l) => num(l.netPay) + num(l.loanDeduction) + num(l.advanceDeduction));
  return { basicSalary: Math.round(gross * 100) / 100, grossPay: Math.round(gross * 100) / 100, net: Math.max(0, Math.round((netBefore - monthlyRecoveries) * 100) / 100), months: lines.length };
}

export async function estimateNet(companyId, employeeId, { includeAdvanceId = null } = {}) {
  const structure = await prisma.employeeSalaryStructure.findFirst({ where: { employeeId, isActive: true }, include: { components: true }, orderBy: { effectiveFrom: 'desc' } });
  const loans = await prisma.employeeLoan.findMany({ where: { companyId, employeeId, status: { in: ['ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID'] }, outstanding: { gt: 0 } } });
  const advances = await prisma.salaryAdvanceRequest.findMany({ where: { companyId, employeeId, status: { in: ['DISBURSED', 'PARTIALLY_RECOVERED'] }, outstanding: { gt: 0 }, ...(includeAdvanceId ? {} : {}) } });
  if (!structure || !(num(structure.basicSalary) > 0)) {
    const recoveries = [...loans, ...advances].reduce((s, x) => s + Math.min(num(x.installment), num(x.outstanding)), 0);
    const fromPayslips = await payFromPayslips(employeeId, recoveries);
    if (fromPayslips) return { ...fromPayslips, hasStructure: !!structure, basis: 'PAYSLIPS' };
    if (!structure) return { basicSalary: 0, grossPay: 0, net: 0, hasStructure: false };
  }
  const profile = await prisma.employeePayrollProfile.findUnique({ where: { employeeId } });
  const statutory = await resolveStatutorySet(companyId, new Date(), profile?.category);
  const result = calculateEmployee({
    basicSalary: num(structure.basicSalary),
    components: (structure.components || []).map((c) => ({ code: c.name.toUpperCase().slice(0, 12), name: c.name, type: c.type, calcBasis: c.calcBasis, amount: num(c.amount), percentage: num(c.percentage), isTaxable: c.isTaxable, isPensionable: c.isPensionable })),
    taxBands: statutory.tax?.bands || [],
    nssfRule: statutory.nssf ? { employeeRate: num(statutory.nssf.employeeRate), employerRate: num(statutory.nssf.employerRate) } : { employeeRate: 10, employerRate: 10 },
    nssfArrangement: profile?.nssfArrangement,
    sdl: { rate: statutory.sdl ? num(statutory.sdl.employerRate) : 3.5 }, wcf: { rate: statutory.wcf ? num(statutory.wcf.employerRate) : 0.5 },
    loans: loans.map((l) => ({ code: l.reference, installment: num(l.installment), outstanding: num(l.outstanding) })),
    advances: advances.map((a) => ({ code: a.reference, installment: num(a.installment), outstanding: num(a.outstanding) })),
    payeExempt: !!profile?.payeExempt,
  });
  return { basicSalary: num(structure.basicSalary), grossPay: result.totals.grossPay.toNumber(), net: result.totals.netPay.toNumber(), hasStructure: true };
}

/** Build the decision-support context for an employee's advance request. */
export async function buildAdvanceContext(companyId, employeeId) {
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } });
  const policy = await resolvePolicy(companyId);
  const { basicSalary, net } = await estimateNet(companyId, employeeId);

  const outstandingAdvances = await prisma.salaryAdvanceRequest.aggregate({ where: { companyId, employeeId, status: { in: ['DISBURSED', 'PARTIALLY_RECOVERED'] } }, _sum: { outstanding: true } });
  const outstandingLoans = await prisma.employeeLoan.aggregate({ where: { companyId, employeeId, status: { in: ['ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID'] } }, _sum: { outstanding: true } });
  const yearStart = new Date(new Date().getUTCFullYear(), 0, 1);
  const advancesThisYear = await prisma.salaryAdvanceRequest.count({ where: { companyId, employeeId, createdAt: { gte: yearStart }, status: { notIn: ['DRAFT', 'REJECTED', 'CANCELLED'] } } });
  const lastDisbursed = await prisma.salaryAdvanceRequest.findFirst({ where: { companyId, employeeId, disbursedAt: { not: null } }, orderBy: { disbursedAt: 'desc' }, select: { disbursedAt: true } });
  const employeeLimit = await findEmployeeLimit(employeeId);

  return {
    employee, policy, basicSalary, estimatedNet: net,
    employeeLimit, limitPercent: limitPercent(policy, employeeLimit),
    existingOutstanding: num(outstandingAdvances._sum.outstanding),
    outstandingLoans: num(outstandingLoans._sum.outstanding),
    serviceMonths: monthsBetween(employee?.employmentStartDate, new Date()),
    onProbation: employee?.status === 'PROBATION' || (employee?.probationEndDate && new Date(employee.probationEndDate) > new Date()),
    inNoticePeriod: ['RESIGNED', 'TERMINATED'].includes(employee?.status) || (employee?.terminationDate && new Date(employee.terminationDate) > new Date()),
    advancesThisYear,
    daysSinceLastAdvance: lastDisbursed?.disbursedAt ? Math.round((Date.now() - new Date(lastDisbursed.disbursedAt)) / 86400000) : null,
  };
}

/** Preview assessment for the self-service page (no persistence). */
export async function previewAdvance(companyId, employeeId, request) {
  const ctx = await buildAdvanceContext(companyId, employeeId);
  const assessment = assessAdvance(ctx.policy, ctx, { amount: request.amount, recoveryType: request.recoveryType, preferredPeriods: request.preferredPeriods, firstPeriod: request.firstPeriod || nextPeriod() });
  return { context: ctx, assessment };
}


const STAGE_STATUS = { MANAGER: 'PENDING_MANAGER', HR: 'PENDING_HR', FINANCE: 'PENDING_FINANCE', FINAL: 'PENDING_FINAL_APPROVAL' };

export async function createRequest(companyId, employeeId, body, userId) {
  const ref = `SA-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;
  return prisma.salaryAdvanceRequest.create({
    data: {
      companyId, employeeId, reference: ref, requestedAmount: D(body.amount).toFixed(2), reason: body.reason,
      recoveryType: body.recoveryType || 'MULTIPLE', preferredRecoveryPeriods: body.preferredPeriods || 1,
      firstRecoveryPeriod: body.firstPeriod || nextPeriod(), status: 'DRAFT', createdById: userId,
    },
  });
}

export async function submitRequest(requestId, userId) {
  const req = await prisma.salaryAdvanceRequest.findUnique({ where: { id: requestId } });
  if (!req) throw Object.assign(new Error('Request not found'), { status: 404 });
  const { context, assessment } = await previewAdvance(req.companyId, req.employeeId, { amount: num(req.requestedAmount), recoveryType: req.recoveryType, preferredPeriods: req.preferredRecoveryPeriods, firstPeriod: req.firstRecoveryPeriod });
  if (!assessment.eligibility.eligible) throw Object.assign(new Error(`Not eligible: ${assessment.eligibility.reasons.join(' ')}`), { status: 400 });

  const stages = buildAdvanceStages(context.policy, assessment.requiresGceo);
  await prisma.salaryAdvanceApproval.deleteMany({ where: { requestId } });
  await prisma.salaryAdvanceApproval.createMany({ data: stages.map((stage, i) => ({ companyId: req.companyId, requestId, stage, sequence: i })) });

  return prisma.salaryAdvanceRequest.update({
    where: { id: requestId },
    data: {
      status: STAGE_STATUS[stages[0]], submittedAt: new Date(),
      approvedAmount: assessment.cappedAmount.toFixed(2), adminFee: assessment.adminFee.toFixed(2), netDisbursed: assessment.netDisbursed.toFixed(2),
      installment: assessment.installment.toFixed(2), numberOfInstallments: assessment.numberOfInstallments,
      firstRecoveryPeriod: assessment.firstRecoveryPeriod, lastRecoveryPeriod: assessment.lastRecoveryPeriod,
      outstanding: assessment.cappedAmount.toFixed(2), requiresGceo: assessment.requiresGceo,
      currentSalarySnapshot: D(context.basicSalary).toFixed(2), estimatedNetSnapshot: D(context.estimatedNet).toFixed(2),
      maxEligibleSnapshot: assessment.maxEligible.toFixed(2), existingOutstandingSnapshot: D(context.existingOutstanding).toFixed(2),
      remainingNetSnapshot: assessment.remainingNet.toFixed(2),
    },
  });
}

const STAGE_ORDER = ['MANAGER', 'HR', 'FINANCE', 'FINAL'];

export async function decideAdvance(requestId, stage, userId, decision, comment) {
  const req = await prisma.salaryAdvanceRequest.findUnique({ where: { id: requestId }, include: { approvals: { orderBy: { sequence: 'asc' } } } });
  if (!req) throw Object.assign(new Error('Request not found'), { status: 404 });
  const current = req.approvals.find((a) => a.stage === stage);
  if (!current) throw Object.assign(new Error('Stage not in this request'), { status: 400 });
  if (current.decision === 'APPROVED') throw Object.assign(new Error('Stage already approved'), { status: 400 });
  // Steps are decided in order: an earlier step still waiting blocks this one.
  const waiting = req.approvals.find((a) => a.sequence < current.sequence && a.decision !== 'APPROVED');
  if (waiting) throw Object.assign(new Error(`This advance is waiting for the ${waiting.stage.toLowerCase()} step first.`), { status: 409 });
  // Separation of duties: the applicant cannot approve their own request.
  const applicantUser = await prisma.employee.findUnique({ where: { id: req.employeeId }, select: { userId: true } });
  if (applicantUser?.userId === userId) throw Object.assign(new Error('You cannot approve your own advance.'), { status: 403 });

  await prisma.salaryAdvanceApproval.update({ where: { id: current.id }, data: { decision, decidedById: userId, decidedAt: new Date(), comment } });
  if (decision === 'REJECTED') { await prisma.salaryAdvanceRequest.update({ where: { id: requestId }, data: { status: 'REJECTED', decidedAt: new Date() } }); return { status: 'REJECTED' }; }
  if (decision === 'RETURNED') { await prisma.salaryAdvanceRequest.update({ where: { id: requestId }, data: { status: 'RETURNED' } }); return { status: 'RETURNED' }; }

  const next = req.approvals.filter((a) => a.sequence > current.sequence)[0];
  if (next) { await prisma.salaryAdvanceRequest.update({ where: { id: requestId }, data: { status: STAGE_STATUS[next.stage] } }); return { status: STAGE_STATUS[next.stage] }; }
  await prisma.salaryAdvanceRequest.update({ where: { id: requestId }, data: { status: 'APPROVED', decidedAt: new Date() } });
  return { status: 'APPROVED' };
}

export async function disburseAdvance(requestId, userId, body) {
  const req = await prisma.salaryAdvanceRequest.findUnique({ where: { id: requestId } });
  if (!req) throw Object.assign(new Error('Request not found'), { status: 404 });
  if (req.status !== 'APPROVED') throw Object.assign(new Error('Only approved advances can be disbursed'), { status: 400 });
  await prisma.$transaction([
    prisma.salaryAdvanceDisbursement.create({ data: { companyId: req.companyId, requestId, method: body?.method || 'BANK_TRANSFER', reference: body?.reference, amount: req.netDisbursed, bankAccountId: body?.bankAccountId, disbursedById: userId, notes: body?.notes } }),
    prisma.salaryAdvanceRequest.update({ where: { id: requestId }, data: { status: 'DISBURSED', disbursedAt: new Date() } }),
  ]);
  return { status: 'DISBURSED' };
}

/** Record a manual (outside-payroll) advance repayment. */
export async function recordAdvanceRepayment(requestId, userId, amount) {
  const req = await prisma.salaryAdvanceRequest.findUnique({ where: { id: requestId } });
  if (!req) throw Object.assign(new Error('Request not found'), { status: 404 });
  const amt = Math.min(num(amount), num(req.outstanding));
  const balance = num(req.outstanding) - amt;
  await prisma.$transaction([
    prisma.salaryAdvanceRecovery.create({ data: { companyId: req.companyId, requestId, period: currentPeriod(), amount: amt.toFixed(2), balanceAfter: balance.toFixed(2), source: 'MANUAL', recordedById: userId } }),
    prisma.salaryAdvanceRequest.update({ where: { id: requestId }, data: { outstanding: balance.toFixed(2), recovered: (num(req.recovered) + amt).toFixed(2), status: balance <= 0 ? 'FULLY_RECOVERED' : 'PARTIALLY_RECOVERED' } }),
  ]);
  return { status: balance <= 0 ? 'FULLY_RECOVERED' : 'PARTIALLY_RECOVERED', balanceAfter: balance };
}

export { currentPeriod, nextPeriod };
