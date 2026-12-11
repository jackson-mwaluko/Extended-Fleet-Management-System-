/*
 * Driver self-service pay, leave, loans and advances, from the in-app HR
 * module (it used to call the external Django HR system). The shape of
 * GET /self/payroll is what the web driver workspace and the mobile
 * "My Salary & Loans" screen read.
 */
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { renderPayslipPdf } from '../services/payroll/payslipPdf.service.js';
import { resolvePolicy as resolveAdvancePolicy } from '../services/advance/advance.service.js';
import { termOptions, termLabel } from '../services/advance/terms.js';

const num = (v) => (v == null ? 0 : Number(v));
const DEAD_RUN = ['CANCELLED', 'REVERSED'];

/** The signed-in user's employee record in the acting company, or null. */
export async function selfEmployee(req) {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) return null;
  return prisma.employee.findFirst({ where: { userId: req.user.id, companyId, deletedAt: null }, select: { id: true, companyId: true, employeeNo: true, firstName: true, lastName: true, position: { select: { title: true } } } });
}

/** Payslips of runs that still stand (a reversed run's payslips are not shown). */
async function livePayslips(employeeId, take = 12) {
  const slips = await prisma.payslip.findMany({ where: { employeeId }, orderBy: { generatedAt: 'desc' }, take: take * 2 });
  if (!slips.length) return [];
  const runs = await prisma.payrollRun.findMany({ where: { id: { in: [...new Set(slips.map((s) => s.payrollRunId))] } }, select: { id: true, status: true, periodId: true } });
  const runOf = new Map(runs.map((r) => [r.id, r]));
  const periods = await prisma.payrollPeriod.findMany({ where: { id: { in: [...new Set(runs.map((r) => r.periodId))] } }, select: { id: true, name: true, periodCode: true, payDate: true } });
  const periodOf = new Map(periods.map((p) => [p.id, p]));
  return slips
    .filter((s) => runOf.get(s.payrollRunId) && !DEAD_RUN.includes(runOf.get(s.payrollRunId).status))
    .slice(0, take)
    .map((s) => {
      const d = s.data || {};
      const period = periodOf.get(runOf.get(s.payrollRunId).periodId) || { name: d.period, periodCode: d.periodCode, payDate: null };
      const deductions = (d.deductions || []).reduce((a, x) => a + num(x.amount), 0);
      return { id: s.id, number: s.number, netPay: num(s.netPay), grossPay: num(d.gross), totalDeductions: Math.round(deductions * 100) / 100, currency: d.currency || 'TZS', period };
    });
}

/** GET /self/payroll: salary, payslips, loans, advances and leave for the signed-in employee. */
export const myPayroll = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  if (!emp) return res.json({ success: true, data: null });
  const year = new Date().getFullYear();
  const now = new Date();
  const [structure, config, payrollHistory, loans, advances, balances, leaveRequests, leaveTypes, loanTypes, advancePolicy] = await Promise.all([
    prisma.employeeSalaryStructure.findFirst({
      where: { employeeId: emp.id, isActive: true, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
      include: { components: true }, orderBy: { effectiveFrom: 'desc' },
    }),
    prisma.payrollConfiguration.findUnique({ where: { companyId: emp.companyId }, select: { baseCurrency: true } }),
    livePayslips(emp.id),
    prisma.employeeLoan.findMany({ where: { employeeId: emp.id, status: { notIn: ['CANCELLED', 'REJECTED'] } }, include: { loanType: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.salaryAdvanceRequest.findMany({ where: { employeeId: emp.id, status: { notIn: ['CANCELLED'] } }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.leaveBalance.findMany({ where: { employeeId: emp.id, year }, include: { leaveType: { select: { id: true, name: true } } } }),
    prisma.leaveRequest.findMany({ where: { employeeId: emp.id }, include: { leaveType: { select: { id: true, name: true } } }, orderBy: { createdAt: 'desc' }, take: 10 }),
    prisma.leaveType.findMany({ where: { deletedAt: null, isActive: true, OR: [{ companyId: emp.companyId }, { companyId: null }] }, select: { id: true, name: true }, orderBy: { name: 'asc' } }).catch(() => []),
    prisma.employeeLoanType.findMany({ where: { isActive: true, OR: [{ companyId: emp.companyId }, { companyId: null }] }, select: { id: true, name: true, maxPrincipal: true, maxInstallments: true, requiresGuarantor: true }, orderBy: { name: 'asc' } }).catch(() => []),
    Promise.resolve().then(() => resolveAdvancePolicy(emp.companyId)).catch(() => null),
  ]);
  const currency = config?.baseCurrency || 'TZS';
  res.json({
    success: true,
    data: {
      employee: { id: emp.id, employeeNo: emp.employeeNo, firstName: emp.firstName, name: `${emp.firstName} ${emp.lastName}`, jobTitle: emp.position?.title || null },
      salary: structure ? {
        basicSalary: num(structure.basicSalary), currency, effectiveFrom: structure.effectiveFrom,
        components: structure.components.map((c) => ({ name: c.name, type: c.type, calcBasis: c.calcBasis, amount: num(c.amount), percentage: num(c.percentage) })),
      } : null,
      payrollHistory,
      loans: loans.map((l) => ({ id: l.id, reference: l.reference, loanType: l.loanType ? { name: l.loanType.name } : null, principal: num(l.principal), installment: num(l.installment), outstanding: num(l.outstanding), numberOfInstallments: l.numberOfInstallments, term: termLabel(l.numberOfInstallments), status: l.status })),
      advanceRequests: advances.map((a) => ({ id: a.id, reference: a.reference, requestedAmount: num(a.requestedAmount), approvedAmount: a.approvedAmount != null ? num(a.approvedAmount) : null, outstanding: num(a.outstanding), installment: num(a.installment), numberOfInstallments: a.numberOfInstallments, term: termLabel(a.numberOfInstallments), firstRecoveryPeriod: a.firstRecoveryPeriod, status: a.status })),
      advances: [],
      // Repayment choices: next payroll, 3, 6, 9 months … each cut from payroll.
      advanceTerms: termOptions(advancePolicy?.maxRecoveryPeriods || 6),
      leaveBalances: balances.map((b) => ({ leaveType: { id: b.leaveType?.id, name: b.leaveType?.name }, available: num(b.available), takenDays: num(b.takenDays), year: b.year })),
      leaveTypes,
      loanTypes: loanTypes.map((t) => ({ id: t.id, name: t.name, maxPrincipal: t.maxPrincipal != null ? num(t.maxPrincipal) : null, maxInstallments: t.maxInstallments, requiresGuarantor: t.requiresGuarantor, terms: termOptions(t.maxInstallments) })),
      loanTerms: termOptions(),
      leaveRequests: leaveRequests.map((r) => ({ id: r.id, leaveType: { name: r.leaveType?.name }, startDate: r.startDate, endDate: r.endDate, totalDays: num(r.totalDays), status: r.status })),
    },
  });
});

/** GET /self/payslips/:id/download: the employee's own payslip PDF. */
export const downloadMyPayslip = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const slip = emp ? await prisma.payslip.findFirst({ where: { id: req.params.id, employeeId: emp.id } }) : null;
  if (!slip) throw ApiError.notFound('Payslip not found');
  const run = await prisma.payrollRun.findUnique({ where: { id: slip.payrollRunId }, select: { status: true } });
  if (!run || DEAD_RUN.includes(run.status)) throw ApiError.notFound('Payslip not found');
  const pdf = await renderPayslipPdf(slip);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${slip.number}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(pdf);
});

/**
 * GET /self/truck-history
 * Returns the signed-in driver's full truck assignment timeline.
 */
export const myTruckHistory = asyncHandler(async (req, res) => {
  // DriverProfile has employeeId but no Prisma relation to Employee.
  const emp = await selfEmployee(req);
  const profile = emp ? await prisma.driverProfile.findFirst({ where: { employeeId: emp.id, deletedAt: null }, select: { id: true } }) : null;
  if (!profile) return res.json({ success: true, data: [] });

  const assignments = await prisma.vehicleDriverAssignment.findMany({
    where: { driverId: profile.id },
    include: { vehicle: { select: { registrationNumber: true, make: true, model: true } } },
    orderBy: { assignedAt: 'desc' },
  });

  // Batch-fetch names for assignedBy user IDs
  const actorIds = [...new Set(assignments.map((a) => a.assignedById).filter(Boolean))];
  const actors = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, firstName: true, lastName: true },
      })
    : [];
  const actorMap = Object.fromEntries(actors.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));

  const now = new Date();
  const data = assignments.map((a) => {
    const end = a.unassignedAt || now;
    const msPerDay = 86400000;
    const days = Math.max(1, Math.round((end - a.assignedAt) / msPerDay) + 1);
    return {
      id: a.id,
      vehicle: a.vehicle
        ? { registrationNumber: a.vehicle.registrationNumber, make: a.vehicle.make, model: a.vehicle.model }
        : null,
      assignedAt: a.assignedAt,
      unassignedAt: a.unassignedAt,
      days,
      isCurrent: !a.unassignedAt,
      reason: a.reason,
      assignedBy: a.assignedById ? actorMap[a.assignedById] || null : null,
    };
  });

  res.json({ success: true, data });
});
