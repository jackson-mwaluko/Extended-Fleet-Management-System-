import prisma from '../../config/prisma.js';
import { calculateEmployee, prorationFactor, D, round2 } from './calcEngine.js';
import { resolveStatutorySet } from './statutory.service.js';
import { buildExceptions } from './exceptions.service.js';
import { insufficientNetSeverity } from '../advance/eligibility.service.js';

const num = (v) => (v == null ? 0 : Number(v));

function periodDates(period) {
  return { start: new Date(period.startDate), end: new Date(period.endDate) };
}

async function loadEmployeeContext(companyId, employeeId, period, config, headcount) {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: { payrollProfile: true, payrollIdentity: true, bankAccounts: { where: { isPrimary: true }, take: 1 } },
  });
  if (!employee) return null;
  const profile = employee.payrollProfile;
  const category = profile?.category || 'NORMAL_STAFF';
  const { start, end } = periodDates(period);

  // Active salary structure (effective at period end)
  const structure = await prisma.employeeSalaryStructure.findFirst({
    where: { employeeId, isActive: true, effectiveFrom: { lte: end }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }] },
    include: { components: true },
    orderBy: { effectiveFrom: 'desc' },
  });

  // Statutory set (effective-dated)
  const statutory = await resolveStatutorySet(companyId, end, category);

  // Approved, unconsumed driver trips for the period
  const trips = await prisma.driverTripPayrollInput.findMany({ where: { companyId, employeeId, period: period.periodCode, approved: true, consumed: false } });
  // Approved overtime
  const overtime = await prisma.payrollOvertimeInput.findMany({ where: { companyId, employeeId, period: period.periodCode, approved: true } });
  // Attendance (unpaid leave / worked days)
  const attendance = await prisma.payrollAttendanceInput.findFirst({ where: { companyId, employeeId, period: period.periodCode } });
  // Active loans & recovering advances (Module 18 authoritative models)
  const loans = await prisma.employeeLoan.findMany({ where: { companyId, employeeId, status: { in: ['ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID', 'RESCHEDULED'] }, outstanding: { gt: 0 } }, orderBy: { priority: 'asc' } });
  const advances = await prisma.salaryAdvanceRequest.findMany({ where: { companyId, employeeId, status: { in: ['DISBURSED', 'PARTIALLY_RECOVERED'] }, outstanding: { gt: 0 }, firstRecoveryPeriod: { lte: period.periodCode } } });

  // Proration inputs from employment dates within the period
  const joinDate = employee.employmentStartDate && new Date(employee.employmentStartDate) > start ? employee.employmentStartDate : null;
  const exitDate = employee.terminationDate && new Date(employee.terminationDate) < end ? employee.terminationDate : null;
  const factor = prorationFactor({
    method: config.prorationMethod, periodStart: start, periodEnd: end, joinDate, exitDate,
    scheduledDays: attendance?.scheduledDays, workedDays: attendance ? num(attendance.workedDays) : undefined,
    unpaidLeaveDays: attendance ? num(attendance.unpaidLeaveDays) : 0, fixedMonthDays: config.fixedMonthDays,
  });

  const engineInput = {
    basicSalary: structure ? num(structure.basicSalary) : 0,
    components: (structure?.components || []).map((c) => ({ code: c.name.toUpperCase().slice(0, 12), name: c.name, type: c.type, calcBasis: c.calcBasis, amount: num(c.amount), percentage: num(c.percentage), isTaxable: c.isTaxable, isPensionable: c.isPensionable })),
    tripEarnings: trips.map((t) => ({ code: t.rateType, name: `Trip ${t.tripNumber}`, amount: num(t.grossAmount), isTaxable: t.isTaxable })),
    overtimeEarnings: overtime.map((o) => ({ code: o.kind, name: `${o.kind} pay`, amount: num(o.amount), isTaxable: true })),
    taxBands: statutory.tax?.bands || [],
    nssfRule: statutory.nssf ? { employeeRate: num(statutory.nssf.employeeRate), employerRate: num(statutory.nssf.employerRate), maxAmount: statutory.nssf.maxAmount ? num(statutory.nssf.maxAmount) : null } : { employeeRate: 10, employerRate: 10 },
    nssfArrangement: profile?.nssfArrangement,
    sdl: { rate: statutory.sdl ? num(statutory.sdl.employerRate) : 3.5, headcount, threshold: config.sdlEmployeeThreshold, exempt: config.sdlExempt || (statutory.sdl ? !statutory.sdl.isActive : false) },
    wcf: { rate: statutory.wcf ? num(statutory.wcf.employerRate) : 0.5, exempt: statutory.wcf ? !statutory.wcf.isActive : false },
    heslb: { applicable: !!profile?.heslbApplicable, amount: statutory.heslb ? num(statutory.heslb.fixedEmployee) : 0 },
    otherStatutory: [],
    loans: loans.map((l) => ({ code: l.reference, name: `Loan ${l.reference}`, installment: num(l.installment), outstanding: num(l.outstanding), _id: l.id })),
    advances: advances.map((a) => ({ code: a.reference, name: `Advance ${a.reference}`, installment: num(a.installment), outstanding: num(a.outstanding), _id: a.id })),
    proration: factor,
    payeExempt: !!profile?.payeExempt,
  };

  return {
    employee, profile, category, structure, statutory, trips, engineInput,
    bankAccount: employee.bankAccounts?.[0] || null,
    identity: employee.payrollIdentity || null,
    hasTrips: trips.length > 0,
    terminated: employee.status === 'TERMINATED',
    suspended: employee.status === 'SUSPENDED',
    salaryStructureMissing: !structure,
  };
}

/** Calculate (or recalculate) a payroll run. Replaces prior lines and bumps version. */
export async function calculateRun(runId, userId) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw new Error('Run not found');
  const [config, period] = await Promise.all([
    prisma.payrollConfiguration.findUnique({ where: { companyId: run.companyId } }),
    prisma.payrollPeriod.findUnique({ where: { id: run.periodId } }),
  ]);
  const cfg = config || { prorationMethod: 'CALENDAR_DAYS', fixedMonthDays: 30, sdlEmployeeThreshold: 10, sdlExempt: false, insufficientNetRule: 'DEDUCT_PARTIAL' };

  // Eligible employees: active payroll profiles in the company (optionally category-filtered).
  const profileWhere = { companyId: run.companyId, isActive: true };
  if (run.category) profileWhere.category = run.category;
  const profiles = await prisma.employeePayrollProfile.findMany({ where: profileWhere, select: { employeeId: true } });
  const headcount = await prisma.employeePayrollProfile.count({ where: { companyId: run.companyId, isActive: true } });

  await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'CALCULATING' } });

  // Version bump: capture existing versions, then clear prior lines.
  const priorVersions = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: runId }, select: { version: true } });
  const nextVersion = (priorVersions.reduce((m, r) => Math.max(m, r.version), 0) || 0) + 1;
  await prisma.payrollRunEmployee.deleteMany({ where: { payrollRunId: runId } });
  await prisma.payrollException.deleteMany({ where: { payrollRunId: runId } });

  const contexts = [];
  const netExceptions = []; // insufficient-net-rule findings (Module 18)
  const totals = { gross: D(0), taxable: D(0), paye: D(0), nssfE: D(0), nssfR: D(0), sdl: D(0), wcf: D(0), ded: D(0), net: D(0), empCost: D(0) };

  for (const p of profiles) {
    // eslint-disable-next-line no-await-in-loop
    const ctx = await loadEmployeeContext(run.companyId, p.employeeId, period, cfg, headcount);
    if (!ctx) continue;
    const result = ctx.salaryStructureMissing
      ? { earnings: [], deductions: [], employerContributions: [], totals: zeroTotals() }
      : calculateEmployee(ctx.engineInput);
    const t = result.totals;

    // Insufficient-net rule (Module 18): compare scheduled recovery to what was
    // actually deducted. The engine already caps deductions at available net, so a
    // shortfall means the employee's net could not cover the full installment(s).
    const scheduledRecovery = [...(ctx.engineInput.loans || []), ...(ctx.engineInput.advances || [])]
      .reduce((s, r) => s + Math.min(num(r.installment), num(r.outstanding)), 0);
    const actualRecovery = num(t.loanDeduction) + num(t.advanceDeduction);
    const shortfall = Math.round((scheduledRecovery - actualRecovery) * 100) / 100;
    if (shortfall > 0.005 && cfg.insufficientNetRule !== 'DEDUCT_PARTIAL') {
      const sev = insufficientNetSeverity(cfg.insufficientNetRule) || 'WARNING';
      netExceptions.push({ employeeId: p.employeeId, code: 'INSUFFICIENT_NET', severity: sev, message: `Net pay could not cover scheduled recovery: shortfall ${shortfall.toFixed(2)} (rule ${cfg.insufficientNetRule}).` });
    }

    // Previous net (for change exception)
    // eslint-disable-next-line no-await-in-loop
    const prev = await prisma.payrollRunEmployee.findFirst({
      where: { companyId: run.companyId, employeeId: p.employeeId, payrollRunId: { not: runId }, payrollRun: { status: { in: ['LOCKED', 'PAID', 'COMPLETED', 'APPROVED'] } } },
      orderBy: { createdAt: 'desc' }, select: { netPay: true },
    });

    // eslint-disable-next-line no-await-in-loop
    await prisma.payrollRunEmployee.create({
      data: {
        companyId: run.companyId, payrollRunId: runId, employeeId: p.employeeId, category: ctx.category, version: nextVersion,
        basicSalary: t.basicSalary.toFixed(2), grossPay: t.grossPay.toFixed(2), taxableIncome: t.taxableIncome.toFixed(2), paye: t.paye.toFixed(2),
        nssfEmployee: t.nssfEmployee.toFixed(2), nssfEmployer: t.nssfEmployer.toFixed(2), sdl: t.sdl.toFixed(2), wcf: t.wcf.toFixed(2), heslb: t.heslb.toFixed(2),
        loanDeduction: t.loanDeduction.toFixed(2), advanceDeduction: t.advanceDeduction.toFixed(2), otherDeductions: t.otherDeductions.toFixed(2),
        totalDeductions: t.totalDeductions.toFixed(2), netPay: t.netPay.toFixed(2), employerCost: t.employerCost.toFixed(2), prorationFactor: t.prorationFactor.toFixed(6),
        bankAccountId: ctx.bankAccount?.id || null,
        paymentMethod: ctx.bankAccount?.paymentMethod || 'BANK_TRANSFER',
        inputSnapshot: { basicSalary: ctx.engineInput.basicSalary, trips: ctx.trips.length, nssfArrangement: ctx.engineInput.nssfArrangement },
        ruleVersions: { taxRuleId: ctx.statutory.tax?.id, nssfRuleId: ctx.statutory.nssf?.id, sdlRuleId: ctx.statutory.sdl?.id, wcfRuleId: ctx.statutory.wcf?.id },
        earnings: { create: result.earnings.map((e) => ({ code: e.code, name: e.name, amount: e.amount.toFixed(2), isTaxable: e.isTaxable, isPensionable: e.isPensionable, source: e.source })) },
        deductions: { create: result.deductions.map((dd) => ({ code: dd.code, name: dd.name, amount: dd.amount.toFixed(2), statutory: !!dd.statutory, requiresApproval: !!dd.requiresApproval, approved: dd.approved !== false })) },
        employerContributions: { create: result.employerContributions.map((c) => ({ code: c.code, name: c.name, amount: c.amount.toFixed(2) })) },
      },
    });

    totals.gross = totals.gross.plus(t.grossPay); totals.taxable = totals.taxable.plus(t.taxableIncome); totals.paye = totals.paye.plus(t.paye);
    totals.nssfE = totals.nssfE.plus(t.nssfEmployee); totals.nssfR = totals.nssfR.plus(t.nssfEmployer); totals.sdl = totals.sdl.plus(t.sdl); totals.wcf = totals.wcf.plus(t.wcf);
    totals.ded = totals.ded.plus(t.totalDeductions); totals.net = totals.net.plus(t.netPay); totals.empCost = totals.empCost.plus(t.employerCost);

    contexts.push({ employeeId: p.employeeId, employee: ctx.employee, identity: ctx.identity, bankAccount: ctx.bankAccount, category: ctx.category, totals: t, previousNet: prev ? num(prev.netPay) : null, salaryStructureMissing: ctx.salaryStructureMissing, terminated: ctx.terminated, suspended: ctx.suspended, hasTrips: ctx.hasTrips });
  }

  // Exceptions
  const exceptions = [...buildExceptions(contexts), ...netExceptions];
  if (exceptions.length) {
    await prisma.payrollException.createMany({ data: exceptions.map((e) => ({ companyId: run.companyId, payrollRunId: runId, employeeId: e.employeeId, code: e.code, severity: e.severity, message: e.message })) });
  }

  const hasReviewable = exceptions.some((e) => ['HIGH_RISK', 'CRITICAL', 'BLOCKING'].includes(e.severity));
  await prisma.payrollRun.update({
    where: { id: runId },
    data: {
      status: hasReviewable ? 'REVIEW_REQUIRED' : 'CALCULATED', calculatedAt: new Date(),
      employeeCount: contexts.length, taxRuleId: contexts[0] ? undefined : undefined,
      totalGross: totals.gross.toFixed(2), totalTaxable: totals.taxable.toFixed(2), totalPaye: totals.paye.toFixed(2),
      totalNssfEmployee: totals.nssfE.toFixed(2), totalNssfEmployer: totals.nssfR.toFixed(2), totalSdl: totals.sdl.toFixed(2), totalWcf: totals.wcf.toFixed(2),
      totalDeductions: totals.ded.toFixed(2), totalNet: totals.net.toFixed(2), totalEmployerCost: totals.empCost.toFixed(2),
    },
  });

  return { employeeCount: contexts.length, exceptions: exceptions.length };
}

function zeroTotals() {
  const z = round2(0);
  return { basicSalary: z, grossPay: z, taxableIncome: z, paye: z, nssfEmployee: z, nssfEmployer: z, sdl: z, wcf: z, heslb: z, loanDeduction: z, advanceDeduction: z, otherDeductions: z, totalDeductions: z, netPay: z, employerCost: z, prorationFactor: round2(1) };
}

export default { calculateRun };
