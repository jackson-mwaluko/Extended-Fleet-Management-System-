import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { payrollScopeWhere, canAccessPayrollCompany } from '../../utils/payrollAccess.js';
import { compareNames } from '../../services/payroll/nameMatch.js';
import { buildListWorkbook, sendWorkbook, firstCompanyName } from '../../utils/exporter.js';

const num = (v) => (v == null ? 0 : Number(v));
const actingCompany = (req) => req.actingCompanyId || req.body.companyId || req.query.companyId;

// ── Employee payroll profiles ────────────────────────────────────────────────
export const listProfiles = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.query.category) where.category = req.query.category;
  const data = await prisma.employeePayrollProfile.findMany({ where, include: { employee: { select: { employeeNo: true, firstName: true, lastName: true } } }, take: 500 });
  res.json({ success: true, data });
});

export const upsertProfile = asyncHandler(async (req, res) => {
  const companyId = actingCompany(req);
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const { employeeId, ...rest } = req.body;
  const profile = await prisma.employeePayrollProfile.upsert({
    where: { employeeId },
    update: { ...rest, updatedById: req.user.id },
    create: { companyId, employeeId, ...rest, createdById: req.user.id },
  });
  await logActivity({ userId: req.user.id, action: 'UPSERT', entity: 'EmployeePayrollProfile', entityId: profile.id });
  res.json({ success: true, data: profile });
});

// ── Salary structures (confidential) ─────────────────────────────────────────
export const listSalaryStructures = asyncHandler(async (req, res) => {
  const where = { employeeId: req.query.employeeId };
  if (!req.query.employeeId) { const scope = await payrollScopeWhere(req.user, req.actingCompanyId); Object.assign(where, scope); delete where.employeeId; }
  const data = await prisma.employeeSalaryStructure.findMany({ where, include: { components: true, employee: { select: { employeeNo: true, firstName: true, lastName: true } } }, orderBy: { effectiveFrom: 'desc' }, take: 300 });
  res.json({ success: true, data });
});

export const createSalaryStructure = asyncHandler(async (req, res) => {
  const companyId = actingCompany(req);
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const { employeeId, basicSalary, currency = 'TZS', effectiveFrom, components = [] } = req.body;
  // Close the previously-active structure.
  await prisma.employeeSalaryStructure.updateMany({ where: { employeeId, isActive: true }, data: { isActive: false, effectiveTo: new Date(effectiveFrom) } });
  const structure = await prisma.employeeSalaryStructure.create({
    data: {
      companyId, employeeId, basicSalary: num(basicSalary).toFixed(2), currency, effectiveFrom: new Date(effectiveFrom), createdById: req.user.id,
      components: { create: components.map((c) => ({ componentId: c.componentId || null, name: c.name, type: c.type || 'EARNING', calcBasis: c.calcBasis || 'FIXED', amount: num(c.amount).toFixed(2), percentage: num(c.percentage).toFixed(4), isTaxable: c.isTaxable !== false, isPensionable: c.isPensionable !== false })) },
    },
    include: { components: true },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeSalaryStructure', entityId: structure.id });
  res.status(201).json({ success: true, data: structure });
});

// ── Identity & name variations ───────────────────────────────────────────────
export const getIdentity = asyncHandler(async (req, res) => {
  const identity = await prisma.employeeIdentityRecord.findUnique({ where: { employeeId: req.params.employeeId }, include: { nameVariations: true } });
  if (identity && !(await canAccessPayrollCompany(req.user, identity.companyId))) throw ApiError.forbidden('Not accessible');
  res.json({ success: true, data: identity });
});

export const upsertIdentity = asyncHandler(async (req, res) => {
  const companyId = actingCompany(req);
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const { employeeId, ...rest } = req.body;
  const identity = await prisma.employeeIdentityRecord.upsert({ where: { employeeId }, update: rest, create: { companyId, employeeId, ...rest, createdById: req.user.id } });
  // Auto-score bank/nida variations against payroll name.
  const variations = [];
  const compare = (context, source) => { if (source && identity.payrollName) { const { score, status } = compareNames(source, identity.payrollName); variations.push({ context, sourceName: source, comparedName: identity.payrollName, matchScore: score.toFixed(2), status }); } };
  compare('BANK', identity.bankAccountName); compare('NIDA', identity.nidaName); compare('LICENCE', identity.licenceName); compare('NSSF', identity.nssfRegisteredName);
  if (variations.length) { await prisma.employeeNameVariation.deleteMany({ where: { identityRecordId: identity.id } }); await prisma.employeeNameVariation.createMany({ data: variations.map((v) => ({ identityRecordId: identity.id, ...v })) }); }
  const full = await prisma.employeeIdentityRecord.findUnique({ where: { id: identity.id }, include: { nameVariations: true } });
  res.json({ success: true, data: full });
});

export const verifyNameVariation = asyncHandler(async (req, res) => {
  const v = await prisma.employeeNameVariation.findUnique({ where: { id: req.params.variationId }, include: { identityRecord: true } });
  if (!v || !(await canAccessPayrollCompany(req.user, v.identityRecord.companyId))) throw ApiError.notFound('Variation not found');
  const updated = await prisma.employeeNameVariation.update({ where: { id: v.id }, data: { approved: true, approvedById: req.user.id, approvedAt: new Date(), reason: req.body.reason, status: 'VERIFIED_VARIATION' } });
  res.json({ success: true, data: updated });
});

// ── Bank account verification ────────────────────────────────────────────────
export const listBankAccounts = asyncHandler(async (req, res) => {
  const employeeId = req.query.employeeId;
  const data = await prisma.employeeBankAccount.findMany({ where: employeeId ? { employeeId } : (await payrollScopeWhere(req.user, req.actingCompanyId)), take: 300 });
  res.json({ success: true, data });
});

export const verifyBankAccount = asyncHandler(async (req, res) => {
  const acct = await prisma.employeeBankAccount.findUnique({ where: { id: req.params.accountId } });
  if (!acct) throw ApiError.notFound('Bank account not found');
  if (acct.companyId && !(await canAccessPayrollCompany(req.user, acct.companyId))) throw ApiError.forbidden('Not accessible');
  const approve = req.body.decision !== 'REJECT';
  const updated = await prisma.employeeBankAccount.update({
    where: { id: acct.id },
    data: { verificationStatus: approve ? 'VERIFIED' : 'REJECTED', verifiedById: req.user.id, verifiedAt: new Date(), rejectionReason: approve ? null : req.body.reason, changedNearPayroll: false },
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'EmployeeBankAccount', entityId: acct.id, metadata: { verification: updated.verificationStatus } });
  res.json({ success: true, data: updated });
});

// ── Loans & advances ─────────────────────────────────────────────────────────
export const listLoans = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const where = req.query.employeeId ? { employeeId: req.query.employeeId } : scope;
  res.json({ success: true, data: await prisma.employeeLoan.findMany({ where, include: { employee: { select: { employeeNo: true, firstName: true, lastName: true } } }, orderBy: { createdAt: 'desc' }, take: 300 }) });
});

export const createLoan = asyncHandler(async (req, res) => {
  const companyId = actingCompany(req);
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const { employeeId, type = 'INTEREST_FREE', principal, installment, priority = 100, startPeriod } = req.body;
  const loan = await prisma.employeeLoan.create({ data: { companyId, employeeId, reference: `LN-${Date.now().toString().slice(-8)}`, type, principal: num(principal).toFixed(2), installment: num(installment).toFixed(2), outstanding: num(principal).toFixed(2), priority, startPeriod, approvedById: req.user.id, createdById: req.user.id } });
  res.status(201).json({ success: true, data: loan });
});

export const listAdvances = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const where = req.query.employeeId ? { employeeId: req.query.employeeId } : scope;
  res.json({ success: true, data: await prisma.salaryAdvance.findMany({ where, include: { employee: { select: { employeeNo: true, firstName: true, lastName: true } } }, orderBy: { createdAt: 'desc' }, take: 300 }) });
});

export const createAdvance = asyncHandler(async (req, res) => {
  const companyId = actingCompany(req);
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const { employeeId, amount, installment, recoveryStartPeriod } = req.body;
  const adv = await prisma.salaryAdvance.create({ data: { companyId, employeeId, reference: `ADV-${Date.now().toString().slice(-8)}`, amount: num(amount).toFixed(2), installment: num(installment).toFixed(2), outstanding: num(amount).toFixed(2), status: 'APPROVED', recoveryStartPeriod, approvedById: req.user.id, createdById: req.user.id } });
  res.status(201).json({ success: true, data: adv });
});

// ── Driver rates & trip inputs ───────────────────────────────────────────────
export const listTripInputs = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.query.period) where.period = req.query.period;
  if (req.query.employeeId) where.employeeId = req.query.employeeId;
  res.json({ success: true, data: await prisma.driverTripPayrollInput.findMany({ where, include: { employee: { select: { employeeNo: true, firstName: true, lastName: true } } }, orderBy: { createdAt: 'desc' }, take: 500 }) });
});

export const createTripInput = asyncHandler(async (req, res) => {
  const companyId = actingCompany(req);
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const b = req.body;
  const gross = b.grossAmount != null ? num(b.grossAmount) : num(b.rate) * num(b.quantity || 1);
  const trip = await prisma.driverTripPayrollInput.create({ data: { companyId, employeeId: b.employeeId, period: b.period, tripNumber: b.tripNumber, vehicle: b.vehicle, route: b.route, origin: b.origin, destination: b.destination, payableDays: b.payableDays || 0, nights: b.nights || 0, distanceKm: num(b.distanceKm).toFixed(2), rateType: b.rateType || 'TRIP', rate: num(b.rate).toFixed(2), quantity: num(b.quantity || 1).toFixed(2), grossAmount: gross.toFixed(2), isTaxable: b.isTaxable !== false, createdById: req.user.id } });
  res.status(201).json({ success: true, data: trip });
});

export const approveTripInput = asyncHandler(async (req, res) => {
  const trip = await prisma.driverTripPayrollInput.findUnique({ where: { id: req.params.tripId } });
  if (!trip || !(await canAccessPayrollCompany(req.user, trip.companyId))) throw ApiError.notFound('Trip input not found');
  if (trip.consumed) throw ApiError.badRequest('Trip already paid');
  const updated = await prisma.driverTripPayrollInput.update({ where: { id: trip.id }, data: { approved: req.body.decision !== 'REJECT', approvedById: req.user.id } });
  res.json({ success: true, data: updated });
});

// ── Payslips ─────────────────────────────────────────────────────────────────
// Employees may always fetch their OWN payslips (ownership-based, not grant-based).
export const myPayslips = asyncHandler(async (req, res) => {
  const employee = await prisma.employee.findFirst({ where: { userId: req.user.id }, select: { id: true } });
  if (!employee) return res.json({ success: true, data: [] });
  const payslips = await prisma.payslip.findMany({ where: { employeeId: employee.id }, orderBy: { generatedAt: 'desc' }, take: 60 });
  res.json({ success: true, data: payslips });
});

export const listPayslips = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.query.payrollRunId) where.payrollRunId = req.query.payrollRunId;
  if (req.query.employeeId) where.employeeId = req.query.employeeId;
  res.json({ success: true, data: await prisma.payslip.findMany({ where, orderBy: { generatedAt: 'desc' }, take: 500 }) });
});

export const getPayslip = asyncHandler(async (req, res) => {
  const payslip = await prisma.payslip.findUnique({ where: { id: req.params.payslipId } });
  if (!payslip) throw ApiError.notFound('Payslip not found');
  // Owner may view own; otherwise require company access (grant-checked at route).
  const employee = await prisma.employee.findFirst({ where: { userId: req.user.id }, select: { id: true } });
  const isOwner = employee && employee.id === payslip.employeeId;
  if (!isOwner && !(await canAccessPayrollCompany(req.user, payslip.companyId))) throw ApiError.forbidden('Not accessible');
  res.json({ success: true, data: payslip });
});

// ── Reports ──────────────────────────────────────────────────────────────────
const REPORTS = {
  summary: async (runId) => {
    const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
    return { columns: [{ header: 'Metric', key: 'metric', width: 30 }, { header: 'Amount', key: 'amount', width: 18 }], rows: [
      { metric: 'Employees', amount: run.employeeCount }, { metric: 'Gross', amount: num(run.totalGross) }, { metric: 'PAYE', amount: num(run.totalPaye) },
      { metric: 'NSSF (EE)', amount: num(run.totalNssfEmployee) }, { metric: 'NSSF (ER)', amount: num(run.totalNssfEmployer) }, { metric: 'SDL', amount: num(run.totalSdl) },
      { metric: 'WCF', amount: num(run.totalWcf) }, { metric: 'Deductions', amount: num(run.totalDeductions) }, { metric: 'Net', amount: num(run.totalNet) }, { metric: 'Employer cost', amount: num(run.totalEmployerCost) },
    ] };
  },
  register: async (runId) => {
    const lines = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: runId }, include: { employee: { select: { employeeNo: true, firstName: true, lastName: true } } }, orderBy: { netPay: 'desc' } });
    return { columns: [{ header: 'Emp No', key: 'employeeNo', width: 12 }, { header: 'Name', key: 'name', width: 26 }, { header: 'Category', key: 'category', width: 16 }, { header: 'Gross', key: 'gross', width: 14 }, { header: 'PAYE', key: 'paye', width: 12 }, { header: 'NSSF', key: 'nssf', width: 12 }, { header: 'Deductions', key: 'deductions', width: 14 }, { header: 'Net', key: 'net', width: 14 }],
      rows: lines.map((l) => ({ employeeNo: l.employee.employeeNo, name: `${l.employee.firstName} ${l.employee.lastName}`, category: l.category, gross: num(l.grossPay), paye: num(l.paye), nssf: num(l.nssfEmployee), deductions: num(l.totalDeductions), net: num(l.netPay) })) };
  },
  driverRegister: async (runId) => {
    const lines = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: runId, category: 'DRIVER' }, include: { employee: { select: { employeeNo: true, firstName: true, lastName: true } }, earnings: true } });
    return { columns: [{ header: 'Emp No', key: 'employeeNo', width: 12 }, { header: 'Name', key: 'name', width: 26 }, { header: 'Trips value', key: 'trips', width: 16 }, { header: 'Gross', key: 'gross', width: 14 }, { header: 'Net', key: 'net', width: 14 }],
      rows: lines.map((l) => ({ employeeNo: l.employee.employeeNo, name: `${l.employee.firstName} ${l.employee.lastName}`, trips: l.earnings.filter((e) => e.source === 'TRIP').reduce((a, e) => a + num(e.amount), 0), gross: num(l.grossPay), net: num(l.netPay) })) };
  },
  statutory: async (runId) => {
    const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
    return { columns: [{ header: 'Statutory', key: 'type', width: 20 }, { header: 'Amount', key: 'amount', width: 18 }], rows: [
      { type: 'PAYE', amount: num(run.totalPaye) }, { type: 'NSSF (EE+ER)', amount: num(run.totalNssfEmployee) + num(run.totalNssfEmployer) }, { type: 'SDL', amount: num(run.totalSdl) }, { type: 'WCF', amount: num(run.totalWcf) },
    ] };
  },
  bankVerification: async (runId) => {
    const lines = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: runId }, include: { employee: { select: { employeeNo: true, firstName: true, lastName: true, bankAccounts: { where: { isPrimary: true }, take: 1 } } } } });
    return { columns: [{ header: 'Emp No', key: 'employeeNo', width: 12 }, { header: 'Name', key: 'name', width: 26 }, { header: 'Bank', key: 'bank', width: 18 }, { header: 'Status', key: 'status', width: 14 }],
      rows: lines.map((l) => { const b = l.employee.bankAccounts?.[0]; return { employeeNo: l.employee.employeeNo, name: `${l.employee.firstName} ${l.employee.lastName}`, bank: b?.bankName || '—', status: b?.verificationStatus || 'MISSING' }; }) };
  },
};

export const report = asyncHandler(async (req, res) => {
  const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id } });
  if (!run || !(await canAccessPayrollCompany(req.user, run.companyId))) throw ApiError.notFound('Run not found');
  const kind = req.params.kind;
  const builder = REPORTS[kind];
  if (!builder) throw ApiError.badRequest(`Unknown report '${kind}'. Available: ${Object.keys(REPORTS).join(', ')}`);
  const { columns, rows } = await builder(run.id);
  if (req.query.export === 'xlsx') {
    const wb = await buildListWorkbook({ title: `Payroll ${kind}`, columns, rows, companyName: await firstCompanyName() });
    return sendWorkbook(res, wb, `payroll-${kind}-${run.reference}.xlsx`);
  }
  res.json({ success: true, data: { columns, rows } });
});
