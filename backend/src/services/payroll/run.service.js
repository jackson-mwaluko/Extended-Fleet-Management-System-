import prisma from '../../config/prisma.js';
import { calculateEmployee, prorationFactor, D, round2 } from './calcEngine.js';
import { resolveStatutorySet, resolveStatutoryRule } from './statutory.service.js';
import { buildExceptions } from './exceptions.service.js';
import { insufficientNetSeverity } from '../advance/eligibility.service.js';
import ApiError from '../../utils/ApiError.js';

const num = (v) => (v == null ? 0 : Number(v));
const STATUTORY_CODES = new Set(['NSSF', 'PAYE', 'HESLB']);
const LIVE_LOAN = ['ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID', 'RESCHEDULED'];
const DEAD_RUN = ['CANCELLED', 'REVERSED'];
const RECALCULABLE = ['DRAFT', 'CALCULATED', 'REVIEW_REQUIRED'];

export const DEFAULT_CONFIG = { prorationMethod: 'CALENDAR_DAYS', fixedMonthDays: 30, sdlEmployeeThreshold: 10, sdlExempt: false, wcfExempt: false, insufficientNetRule: 'DEDUCT_PARTIAL', maxDeductionPercent: null, roundingMode: 'ROUND_2', jurisdiction: 'TZ-MAINLAND' };

function periodDates(period) {
  return { start: new Date(period.startDate), end: new Date(period.endDate) };
}

/** Approved unpaid leave days inside the period, from the leave module's day rows. */
async function unpaidLeaveDays(employeeId, start, end) {
  const days = await prisma.leaveRequestDay.findMany({
    where: {
      date: { gte: start, lte: end }, counted: true,
      leaveRequest: { employeeId, status: { in: ['APPROVED', 'COMPLETED'] }, leaveType: { isPaid: false } },
    },
    select: { dayValue: true },
  });
  return days.reduce((s, d) => s + num(d.dayValue), 0);
}

/** Per-run memo of statutory lookups, so 200 employees do not mean 1,400 queries. */
function statutoryCache(companyId, date, jurisdiction) {
  const sets = new Map();
  const health = new Map();
  return {
    set: (category) => { if (!sets.has(category)) sets.set(category, resolveStatutorySet(companyId, date, category, jurisdiction)); return sets.get(category); },
    health: (category, scheme) => { const k = `${category}|${scheme}`; if (!health.has(k)) health.set(k, resolveStatutoryRule(companyId, 'NHIF', date, category, scheme)); return health.get(k); },
  };
}

/**
 * Fuel loss cases being recovered from this employee (by employee or by their
 * driver profile) whose plan has started: the monthly instalment, less what
 * was already recovered this month by cash or by hand, never past the balance.
 */
export async function fuelLossDue(companyId, employeeId, periodCode) {
  const driver = await prisma.driverProfile.findFirst({ where: { employeeId }, select: { id: true } }).catch(() => null);
  const who = [{ employeeId }, ...(driver ? [{ driverId: driver.id }] : [])];
  const cases = await prisma.fuelLossCase.findMany({
    where: { companyId, status: 'RECOVERING', startPeriod: { lte: periodCode }, balance: { gt: 0 }, OR: who },
    orderBy: { createdAt: 'asc' },
    include: { recoveries: { where: { period: periodCode, NOT: { source: 'PAYROLL' } }, select: { amount: true } } },
  });
  return cases.map((c) => {
    const already = c.recoveries.reduce((s, r) => s + num(r.amount), 0);
    const due = Math.max(0, Math.min(num(c.monthlyAmount), num(c.balance) + already) - already);
    return { id: c.id, code: 'FUEL_LOSS', name: `Fuel loss ${c.number}`, sourceType: 'FUEL_LOSS', due: Math.round(due * 100) / 100 };
  }).filter((c) => c.due > 0);
}

function ruleIssue(code, message) { return { code, severity: 'BLOCKING', message }; }

export async function loadEmployeeContext(companyId, employeeId, period, config, headcount, cache) {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: { payrollProfile: true, payrollIdentity: true, bankAccounts: { where: { isPrimary: true }, take: 1 } },
  });
  if (!employee || employee.companyId !== companyId) return null;
  const profile = employee.payrollProfile;
  const category = profile?.category || 'NORMAL_STAFF';
  const { start, end } = periodDates(period);
  const code = period.periodCode;
  const issues = [];

  // 1. Active salary structure (effective in the period)
  const structure = await prisma.employeeSalaryStructure.findFirst({
    where: { employeeId, isActive: true, effectiveFrom: { lte: end }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }] },
    include: { components: true },
    orderBy: { effectiveFrom: 'desc' },
  });

  const statutory = await cache.set(category);

  const [trips, overtime, attendance, loans, advances, assignments] = await Promise.all([
    prisma.driverTripPayrollInput.findMany({ where: { companyId, employeeId, period: code, approved: true, consumed: false } }),
    prisma.payrollOvertimeInput.findMany({ where: { companyId, employeeId, period: code, approved: true } }),
    prisma.payrollAttendanceInput.findFirst({ where: { companyId, employeeId, period: code, approved: true } }),
    prisma.employeeLoan.findMany({ where: { companyId, employeeId, status: { in: LIVE_LOAN }, outstanding: { gt: 0 }, OR: [{ startPeriod: null }, { startPeriod: { lte: code } }] }, orderBy: { priority: 'asc' } }),
    prisma.salaryAdvanceRequest.findMany({ where: { companyId, employeeId, status: { in: ['DISBURSED', 'PARTIALLY_RECOVERED'] }, outstanding: { gt: 0 }, firstRecoveryPeriod: { lte: code } } }),
    prisma.employeeDeductionAssignment.findMany({ where: { companyId, employeeId, isActive: true, startPeriod: { lte: code }, OR: [{ endPeriod: null }, { endPeriod: { gte: code } }] }, orderBy: { priority: 'asc' } }),
  ]);

  const fuelLosses = await fuelLossDue(companyId, employeeId, code);

  // For attendance-day proration, the worked-day count already excludes unpaid days.
  const usesWorkedDays = config.prorationMethod === 'ATTENDANCE_DAYS' && attendance?.scheduledDays > 0;
  const unpaid = attendance
    ? (usesWorkedDays ? 0 : num(attendance.unpaidLeaveDays) + num(attendance.absentDays))
    : await unpaidLeaveDays(employeeId, start, end);

  const joinDate = employee.employmentStartDate && new Date(employee.employmentStartDate) > start ? employee.employmentStartDate : null;
  const exitDate = employee.terminationDate && new Date(employee.terminationDate) < end ? employee.terminationDate : null;
  const factor = prorationFactor({
    method: config.prorationMethod, periodStart: start, periodEnd: end, joinDate, exitDate,
    scheduledDays: attendance?.scheduledDays, workedDays: attendance ? num(attendance.workedDays) : undefined,
    unpaidLeaveDays: unpaid, fixedMonthDays: config.fixedMonthDays,
  });

  // PAYE: residents in primary employment use the bands; others a flat rate.
  let flatPaye = null;
  if (!profile?.payeExempt) {
    if (profile?.taxResidency === 'NON_RESIDENT' || profile?.employmentType === 'SECONDARY') {
      const rule = profile.taxResidency === 'NON_RESIDENT' ? statutory.payeNonResident : statutory.payeSecondary;
      if (rule) flatPaye = { rate: num(rule.employeeRate), basis: rule.calculationBasis === 'GROSS' ? 'GROSS' : 'TAXABLE', ruleId: rule.id };
      else issues.push(ruleIssue('MISSING_PAYE_RULE', `No ${profile.taxResidency === 'NON_RESIDENT' ? 'non-resident' : 'secondary employment'} PAYE rate in effect.`));
    } else if (!statutory.tax?.bands?.length) issues.push(ruleIssue('MISSING_PAYE_RULE', 'No PAYE tax bands in effect for the period.'));
  }
  if (!statutory.nssf) issues.push(ruleIssue('MISSING_NSSF_RULE', 'No NSSF rule in effect for the period.'));

  let heslb = { applicable: false };
  if (profile?.heslbApplicable) {
    if (!statutory.heslb) issues.push(ruleIssue('MISSING_HESLB_RULE', 'HESLB applies but no HESLB rule is in effect.'));
    else {
      const ruleRate = num(statutory.heslb.employeeRate);
      const rate = profile.heslbRate != null && num(profile.heslbRate) > ruleRate ? num(profile.heslbRate) : ruleRate;
      heslb = { applicable: true, rate, basis: statutory.heslb.calculationBasis === 'GROSS' ? 'GROSS' : 'BASIC', fixed: num(statutory.heslb.fixedEmployee), balance: num(profile.heslbBalance) };
    }
  }

  let health = { applicable: false };
  let healthRule = null;
  if (profile?.healthInsuranceApplicable) {
    const scheme = profile.healthInsuranceScheme || 'NHIF';
    healthRule = await cache.health(category, scheme);
    if (!healthRule) issues.push(ruleIssue('MISSING_HEALTH_RULE', `Health insurance (${scheme}) applies but no rule is in effect.`));
    else {
      health = {
        applicable: true, code: scheme.toUpperCase().slice(0, 12), name: healthRule.ruleName.split(' ')[0] || scheme,
        employeeRate: num(healthRule.employeeRate), employerRate: num(healthRule.employerRate),
        fixedEmployee: num(healthRule.fixedEmployee), fixedEmployer: num(healthRule.fixedEmployer),
        basis: healthRule.calculationBasis === 'GROSS' ? 'GROSS' : 'BASIC', maxAmount: healthRule.maxAmount != null ? num(healthRule.maxAmount) : null,
      };
    }
  }

  const engineInput = {
    basicSalary: structure ? num(structure.basicSalary) : 0,
    components: (structure?.components || []).map((c) => ({ code: c.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 16), name: c.name, type: c.type, calcBasis: c.calcBasis, amount: num(c.amount), percentage: num(c.percentage), isTaxable: c.isTaxable, isPensionable: c.isPensionable })),
    tripEarnings: trips.map((t) => ({ code: t.rateType, name: `Trip ${t.tripNumber}`, amount: num(t.grossAmount), isTaxable: t.isTaxable })),
    overtimeEarnings: overtime.map((o) => ({ code: o.kind, name: `${o.kind} pay`, amount: num(o.amount), isTaxable: true })),
    taxBands: statutory.tax?.bands || [],
    flatPaye,
    payeExempt: !!profile?.payeExempt,
    nssfRule: statutory.nssf ? { employeeRate: num(statutory.nssf.employeeRate), employerRate: num(statutory.nssf.employerRate), maxAmount: statutory.nssf.maxAmount != null ? num(statutory.nssf.maxAmount) : null } : null,
    nssfArrangement: profile?.nssfArrangement,
    sdl: { rate: statutory.sdl ? num(statutory.sdl.employerRate) : null, headcount, threshold: statutory.sdl?.threshold != null ? num(statutory.sdl.threshold) : config.sdlEmployeeThreshold, exempt: !!config.sdlExempt },
    wcf: { rate: statutory.wcf ? num(statutory.wcf.employerRate) : null, exempt: !!config.wcfExempt },
    heslb,
    health,
    loans: loans.map((l) => ({ id: l.id, code: l.reference, name: `Loan ${l.reference}`, installment: num(l.installment), outstanding: num(l.outstanding) })),
    advances: advances.map((a) => ({ id: a.id, code: a.reference, name: `Advance ${a.reference}`, installment: num(a.installment), outstanding: num(a.outstanding) })),
    assignments: assignments.map((a) => ({ id: a.id, code: a.code, name: a.name, method: a.method, amount: num(a.amount), percentage: num(a.percentage), remaining: a.frequency === 'INSTALMENT' && a.totalAmount != null ? num(a.totalAmount) - num(a.recovered) : null })),
    caseRecoveries: fuelLosses,
    maxDeductionPercent: config.maxDeductionPercent != null ? num(config.maxDeductionPercent) : null,
    proration: factor,
    rounding: config.roundingMode,
  };

  return {
    employee, profile, category, structure, statutory, healthRule, trips, engineInput, issues, unpaidDays: unpaid,
    bankAccount: employee.bankAccounts?.[0] || null,
    identity: employee.payrollIdentity || null,
    hasTrips: trips.length > 0,
    terminated: employee.status === 'TERMINATED',
    suspended: employee.status === 'SUSPENDED',
    salaryStructureMissing: !structure,
  };
}

async function companyConfig(companyId) {
  const config = await prisma.payrollConfiguration.findUnique({ where: { companyId } });
  return { ...DEFAULT_CONFIG, ...(config || {}) };
}

const activeHeadcount = (companyId) => prisma.employeePayrollProfile.count({ where: { companyId, isActive: true } });

/** Dry run for one employee in a period: nothing is saved. */
export async function previewEmployee(companyId, employeeId, periodId) {
  const period = await prisma.payrollPeriod.findFirst({ where: { id: periodId, companyId } });
  if (!period) throw Object.assign(new Error('Payroll period not found'), { status: 404 });
  const cfg = await companyConfig(companyId);
  const headcount = await activeHeadcount(companyId);
  const cache = statutoryCache(companyId, new Date(period.endDate), cfg.jurisdiction);
  const ctx = await loadEmployeeContext(companyId, employeeId, period, cfg, headcount, cache);
  if (!ctx) throw Object.assign(new Error('Employee not found'), { status: 404 });
  const result = ctx.salaryStructureMissing ? null : calculateEmployee(ctx.engineInput);
  return { period, unpaidDays: ctx.unpaidDays, issues: ctx.issues, salaryStructureMissing: ctx.salaryStructureMissing, result };
}

/** Which employees a run covers: its category, department or named employees. */
export function runProfileWhere(run) {
  const where = { companyId: run.companyId, isActive: true };
  if (run.category) where.category = run.category;
  if (run.departmentId) where.employee = { departmentId: run.departmentId };
  if (run.employeeIds?.length) where.employeeId = { in: run.employeeIds };
  return where;
}

/** Calculate (or recalculate) a payroll run. Replaces prior lines and bumps version. */
export async function calculateRun(runId, userId) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw ApiError.notFound('Run not found');
  if (!RECALCULABLE.includes(run.status)) throw ApiError.badRequest(`A run that is ${run.status.replaceAll('_', ' ').toLowerCase()} cannot be recalculated. Return it from approval first.`);
  const [cfg, period] = await Promise.all([
    companyConfig(run.companyId),
    prisma.payrollPeriod.findUnique({ where: { id: run.periodId } }),
  ]);

  const profiles = await prisma.employeePayrollProfile.findMany({ where: runProfileWhere(run), select: { employeeId: true } });
  const headcount = await activeHeadcount(run.companyId);

  // An employee already in another live run for this period is never paid twice.
  const taken = await prisma.payrollRunEmployee.findMany({
    where: { employeeId: { in: profiles.map((p) => p.employeeId) }, payrollRunId: { not: runId }, payrollRun: { periodId: run.periodId, status: { notIn: DEAD_RUN } } },
    select: { employeeId: true, payrollRun: { select: { reference: true } } },
  });
  const takenBy = new Map(taken.map((t) => [t.employeeId, t.payrollRun.reference]));

  try {
    await prisma.payrollRun.update({ where: { id: runId, status: run.status }, data: { status: 'CALCULATING' } });
  } catch (err) {
    if (err.code === 'P2025') throw ApiError.conflict('The payroll run changed before calculation could start. Refresh the run and try again.');
    throw err;
  }

  const priorVersions = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: runId }, select: { version: true } });
  const nextVersion = (priorVersions.reduce((m, r) => Math.max(m, r.version), 0) || 0) + 1;
  await prisma.payrollRunEmployee.deleteMany({ where: { payrollRunId: runId } });
  await prisma.payrollException.deleteMany({ where: { payrollRunId: runId } });

  const cache = statutoryCache(run.companyId, new Date(period.endDate), cfg.jurisdiction);
  const contexts = [];
  const extra = []; // rule, shortfall and duplicate findings
  const totals = { gross: D(0), taxable: D(0), paye: D(0), nssfE: D(0), nssfR: D(0), sdl: D(0), wcf: D(0), ded: D(0), net: D(0), empCost: D(0) };
  let sdlRuleMissing = false; let wcfRuleMissing = false;

  for (const p of profiles) {
    if (takenBy.has(p.employeeId)) {
      extra.push({ employeeId: p.employeeId, code: 'ALREADY_IN_RUN', severity: 'INFORMATION', message: `Left out: already in payroll ${takenBy.get(p.employeeId)} for this period.` });
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const ctx = await loadEmployeeContext(run.companyId, p.employeeId, period, cfg, headcount, cache);
    if (!ctx) continue;
    const result = ctx.salaryStructureMissing
      ? { earnings: [], deductions: [], employerContributions: [], shortfalls: [], flags: {}, totals: zeroTotals() }
      : calculateEmployee(ctx.engineInput);
    const t = result.totals;

    for (const i of ctx.issues) extra.push({ employeeId: p.employeeId, ...i });
    if (!ctx.statutory.sdl && !cfg.sdlExempt) sdlRuleMissing = true;
    if (!ctx.statutory.wcf && !cfg.wcfExempt) wcfRuleMissing = true;
    if (result.flags.heslbStopped) extra.push({ employeeId: p.employeeId, code: 'HESLB_BALANCE_ZERO', severity: 'INFORMATION', message: 'HESLB applies but the balance owed is zero, so nothing was deducted. Update the balance if the loan is not cleared.' });

    // Statutory deductions that did not fit are a blocking problem; voluntary
    // ones follow the company's insufficient-net rule.
    for (const s of result.shortfalls) {
      const gap = D(s.scheduled).minus(s.deducted).toFixed(2);
      if (STATUTORY_CODES.has(s.code) || s.code === ctx.engineInput.health?.code) {
        extra.push({ employeeId: p.employeeId, code: 'STATUTORY_SHORTFALL', severity: 'BLOCKING', message: `${s.name}: pay too low to deduct ${D(s.scheduled).toFixed(2)} (short ${gap}).` });
      } else if (s.capped) {
        extra.push({ employeeId: p.employeeId, code: 'DEDUCTION_CAP', severity: 'WARNING', message: `${s.name}: cut by ${gap} to stay within the ${cfg.maxDeductionPercent}% deduction cap.` });
      } else if (cfg.insufficientNetRule !== 'DEDUCT_PARTIAL') {
        const sev = insufficientNetSeverity(cfg.insufficientNetRule) || 'WARNING';
        extra.push({ employeeId: p.employeeId, code: 'INSUFFICIENT_NET', severity: sev, message: `${s.name}: net pay could not cover it, short ${gap} (rule ${cfg.insufficientNetRule}).` });
      }
    }

    // eslint-disable-next-line no-await-in-loop
    const prev = await prisma.payrollRunEmployee.findFirst({
      where: { companyId: run.companyId, employeeId: p.employeeId, payrollRunId: { not: runId }, payrollRun: { status: { in: ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAID', 'COMPLETED', 'APPROVED'] } } },
      orderBy: { createdAt: 'desc' }, select: { netPay: true },
    });

    // eslint-disable-next-line no-await-in-loop
    await prisma.payrollRunEmployee.create({
      data: {
        companyId: run.companyId, payrollRunId: runId, employeeId: p.employeeId, category: ctx.category, version: nextVersion,
        basicSalary: t.basicSalary.toFixed(2), grossPay: t.grossPay.toFixed(2), taxableIncome: t.taxableIncome.toFixed(2), paye: t.paye.toFixed(2),
        nssfEmployee: t.nssfEmployee.toFixed(2), nssfEmployer: t.nssfEmployer.toFixed(2), sdl: t.sdl.toFixed(2), wcf: t.wcf.toFixed(2), heslb: t.heslb.toFixed(2),
        loanDeduction: t.loanDeduction.toFixed(2), advanceDeduction: t.advanceDeduction.toFixed(2), otherDeductions: t.otherDeductions.toFixed(2),
        totalDeductions: t.totalDeductions.toFixed(2), netPay: t.netPay.toFixed(2), employerCost: t.employerCost.toFixed(2), prorationFactor: D(t.prorationFactor).toFixed(6),
        bankAccountId: ctx.bankAccount?.id || null,
        paymentMethod: ctx.bankAccount?.paymentMethod || 'BANK_TRANSFER',
        inputSnapshot: {
          basicSalary: ctx.engineInput.basicSalary, trips: ctx.trips.length, unpaidDays: ctx.unpaidDays, nssfArrangement: ctx.engineInput.nssfArrangement,
          taxResidency: ctx.profile?.taxResidency || 'RESIDENT', employmentType: ctx.profile?.employmentType || 'PRIMARY',
          healthEmployee: t.healthEmployee?.toFixed?.(2) || '0.00', healthEmployer: t.healthEmployer?.toFixed?.(2) || '0.00',
        },
        ruleVersions: {
          taxRuleId: ctx.statutory.tax?.id || null, flatPayeRuleId: ctx.engineInput.flatPaye?.ruleId || null, nssfRuleId: ctx.statutory.nssf?.id || null,
          sdlRuleId: ctx.statutory.sdl?.id || null, wcfRuleId: ctx.statutory.wcf?.id || null, heslbRuleId: ctx.statutory.heslb?.id || null, healthRuleId: ctx.healthRule?.id || null,
        },
        earnings: { create: result.earnings.map((e) => ({ code: e.code, name: e.name, amount: e.amount.toFixed(2), isTaxable: e.isTaxable, isPensionable: e.isPensionable, source: e.source })) },
        deductions: { create: result.deductions.map((dd) => ({ code: dd.code, name: dd.name, amount: dd.amount.toFixed(2), statutory: !!dd.statutory, requiresApproval: !!dd.requiresApproval, approved: dd.approved !== false, sourceType: dd.sourceType || null, sourceId: dd.sourceId || null })) },
        employerContributions: { create: result.employerContributions.map((c) => ({ code: c.code, name: c.name, amount: c.amount.toFixed(2) })) },
      },
    });

    totals.gross = totals.gross.plus(t.grossPay); totals.taxable = totals.taxable.plus(t.taxableIncome); totals.paye = totals.paye.plus(t.paye);
    totals.nssfE = totals.nssfE.plus(t.nssfEmployee); totals.nssfR = totals.nssfR.plus(t.nssfEmployer); totals.sdl = totals.sdl.plus(t.sdl); totals.wcf = totals.wcf.plus(t.wcf);
    totals.ded = totals.ded.plus(t.totalDeductions); totals.net = totals.net.plus(t.netPay); totals.empCost = totals.empCost.plus(t.employerCost);

    contexts.push({ employeeId: p.employeeId, employee: ctx.employee, identity: ctx.identity, bankAccount: ctx.bankAccount, category: ctx.category, totals: t, previousNet: prev ? num(prev.netPay) : null, salaryStructureMissing: ctx.salaryStructureMissing, terminated: ctx.terminated, suspended: ctx.suspended, hasTrips: ctx.hasTrips });
  }

  if (contexts.length && sdlRuleMissing) extra.push({ employeeId: null, code: 'MISSING_SDL_RULE', severity: 'BLOCKING', message: 'No SDL rule in effect for the period. Add one or mark the company SDL-exempt.' });
  if (contexts.length && wcfRuleMissing) extra.push({ employeeId: null, code: 'MISSING_WCF_RULE', severity: 'BLOCKING', message: 'No WCF rule in effect for the period. Add one or mark the company WCF-exempt.' });

  const exceptions = [...buildExceptions(contexts), ...extra];
  if (exceptions.length) {
    await prisma.payrollException.createMany({ data: exceptions.map((e) => ({ companyId: run.companyId, payrollRunId: runId, employeeId: e.employeeId, code: e.code, severity: e.severity, message: e.message })) });
  }

  const hasReviewable = exceptions.some((e) => ['HIGH_RISK', 'CRITICAL', 'BLOCKING'].includes(e.severity));
  await prisma.payrollRun.update({
    where: { id: runId },
    data: {
      status: hasReviewable ? 'REVIEW_REQUIRED' : 'CALCULATED', calculatedAt: new Date(),
      employeeCount: contexts.length, taxRuleId: contexts.length ? (await cache.set('NORMAL_STAFF')).tax?.id || null : null,
      totalGross: totals.gross.toFixed(2), totalTaxable: totals.taxable.toFixed(2), totalPaye: totals.paye.toFixed(2),
      totalNssfEmployee: totals.nssfE.toFixed(2), totalNssfEmployer: totals.nssfR.toFixed(2), totalSdl: totals.sdl.toFixed(2), totalWcf: totals.wcf.toFixed(2),
      totalDeductions: totals.ded.toFixed(2), totalNet: totals.net.toFixed(2), totalEmployerCost: totals.empCost.toFixed(2),
    },
  });

  return { employeeCount: contexts.length, exceptions: exceptions.length, skipped: takenBy.size };
}

function zeroTotals() {
  const z = round2(0);
  return { basicSalary: z, grossPay: z, taxableIncome: z, paye: z, nssfEmployee: z, nssfEmployer: z, sdl: z, wcf: z, heslb: z, healthEmployee: z, healthEmployer: z, loanDeduction: z, advanceDeduction: z, otherDeductions: z, totalDeductions: z, netPay: z, employerCost: z, prorationFactor: D(1) };
}

export default { calculateRun, previewEmployee, loadEmployeeContext, runProfileWhere };
