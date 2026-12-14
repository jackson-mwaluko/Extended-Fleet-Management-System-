/*
 * Non-statutory deductions assigned to an employee: union dues, welfare,
 * insurance top-ups, a one-off recovery, or an instalment plan with a total.
 * The payroll run applies them after PAYE, within the company's deduction cap;
 * locking a run books what was taken against the instalment total.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { payrollScopeWhere, canAccessPayrollCompany } from '../../utils/payrollAccess.js';

const METHODS = ['FIXED', 'PERCENT_BASIC', 'PERCENT_GROSS'];
const FREQUENCIES = ['RECURRING', 'ONE_TIME', 'INSTALMENT'];
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const num = (v) => (v == null || v === '' ? 0 : Number(v));
const EMP = { select: { id: true, employeeNo: true, firstName: true, lastName: true } };

/** Check and normalise an assignment body. Returns the data to save. */
export function assignmentData(body, existing = {}) {
  const merged = { ...existing, ...body };
  const method = merged.method || 'FIXED';
  const frequency = merged.frequency || 'RECURRING';
  if (!METHODS.includes(method)) throw ApiError.badRequest(`method must be one of ${METHODS.join(', ')}`);
  if (!FREQUENCIES.includes(frequency)) throw ApiError.badRequest(`frequency must be one of ${FREQUENCIES.join(', ')}`);
  const code = String(merged.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').slice(0, 16);
  const name = String(merged.name || '').trim();
  if (!code || !name) throw ApiError.badRequest('A code and a name are required');
  if (['PAYE', 'NSSF', 'HESLB', 'SDL', 'WCF', 'BASIC'].includes(code)) throw ApiError.badRequest(`${code} is a statutory code; pick another`);
  const amount = num(merged.amount);
  const percentage = num(merged.percentage);
  if (method === 'FIXED' && !(amount > 0)) throw ApiError.badRequest('Enter an amount above zero');
  if (method !== 'FIXED' && !(percentage > 0 && percentage <= 100)) throw ApiError.badRequest('Enter a percentage between 0 and 100');
  const totalAmount = merged.totalAmount == null || merged.totalAmount === '' ? null : num(merged.totalAmount);
  if (frequency === 'INSTALMENT' && !(totalAmount > 0)) throw ApiError.badRequest('An instalment plan needs the total to recover');
  if (!PERIOD.test(merged.startPeriod || '')) throw ApiError.badRequest('startPeriod must be YYYY-MM');
  const endPeriod = merged.endPeriod || null;
  if (endPeriod && (!PERIOD.test(endPeriod) || endPeriod < merged.startPeriod)) throw ApiError.badRequest('endPeriod must be YYYY-MM and not before the start');
  return {
    code, name, method, frequency, startPeriod: merged.startPeriod, endPeriod,
    amount: amount.toFixed(2), percentage: percentage.toFixed(4),
    totalAmount: frequency === 'INSTALMENT' ? totalAmount.toFixed(2) : null,
    priority: Number.isFinite(Number(merged.priority)) ? Number(merged.priority) : 100,
    reason: merged.reason || null, componentId: merged.componentId || null,
  };
}

async function employeeInCompany(employeeId, companyId) {
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true } });
  if (!emp) throw ApiError.badRequest('Employee not found in this company');
}

async function loadOwn(req) {
  const row = await prisma.employeeDeductionAssignment.findUnique({ where: { id: req.params.id } });
  if (!row || !(await canAccessPayrollCompany(req.user, row.companyId))) throw ApiError.notFound('Deduction not found');
  return row;
}

export const listAssignments = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.query.employeeId) where.employeeId = req.query.employeeId;
  if (req.query.active === '1') where.isActive = true;
  const data = await prisma.employeeDeductionAssignment.findMany({ where, include: { employee: EMP }, orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }], take: 500 });
  res.json({ success: true, data });
});

export const createAssignment = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!companyId || !(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  if (!req.body.employeeId) throw ApiError.badRequest('employeeId is required');
  await employeeInCompany(req.body.employeeId, companyId);
  const data = assignmentData(req.body);
  const row = await prisma.employeeDeductionAssignment.create({ data: { ...data, companyId, employeeId: req.body.employeeId, createdById: req.user.id }, include: { employee: EMP } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeDeductionAssignment', entityId: row.id, metadata: { employeeId: row.employeeId, code: row.code, method: row.method, frequency: row.frequency } });
  res.status(201).json({ success: true, data: row });
});

export const updateAssignment = asyncHandler(async (req, res) => {
  const existing = await loadOwn(req);
  const { employeeId: _e, companyId: _c, recovered: _r, isActive, ...body } = req.body;
  const data = assignmentData(body, {
    code: existing.code, name: existing.name, method: existing.method, frequency: existing.frequency, startPeriod: existing.startPeriod, endPeriod: existing.endPeriod,
    amount: existing.amount, percentage: existing.percentage, totalAmount: existing.totalAmount, priority: existing.priority, reason: existing.reason, componentId: existing.componentId,
  });
  const row = await prisma.employeeDeductionAssignment.update({ where: { id: existing.id }, data: { ...data, ...(typeof isActive === 'boolean' ? { isActive } : {}), updatedById: req.user.id }, include: { employee: EMP } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'EmployeeDeductionAssignment', entityId: row.id });
  res.json({ success: true, data: row });
});

export const stopAssignment = asyncHandler(async (req, res) => {
  const existing = await loadOwn(req);
  await prisma.employeeDeductionAssignment.update({ where: { id: existing.id }, data: { isActive: false, updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'EmployeeDeductionAssignment', entityId: existing.id });
  res.json({ success: true, message: 'Deduction stopped' });
});

// ── Driver fines ─────────────────────────────────────────────────────────────
// A fine is never taken from pay automatically. HR chooses, fine by fine, to
// recover a driver-responsible fine through payroll as an instalment plan.
// Only a fine that has passed its manager and final review may be taken from pay.
export const FINE_APPROVED = ['GM_APPROVED', 'SENT_TO_TREASURY', 'PAID'];
const RECOVERABLE_FINE = { responsibleParty: 'DRIVER', status: { not: 'CANCELLED' }, approvalStatus: { in: FINE_APPROVED } };

/** Driver fines that could be recovered, with any plan already raised for them. */
export const listRecoverableFines = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const fines = await prisma.fine.findMany({ where: { ...scope, ...RECOVERABLE_FINE }, orderBy: { createdAt: 'desc' }, take: 300 });
  const drivers = await prisma.driverProfile.findMany({ where: { id: { in: [...new Set(fines.map((f) => f.driverId).filter(Boolean))] } }, select: { id: true, employeeId: true } });
  const employeeOf = new Map(drivers.map((d) => [d.id, d.employeeId]));
  const employees = await prisma.employee.findMany({ where: { id: { in: [...new Set(drivers.map((d) => d.employeeId).filter(Boolean))] } }, ...EMP });
  const empById = new Map(employees.map((e) => [e.id, e]));
  const plans = await prisma.employeeDeductionAssignment.findMany({ where: { sourceType: 'FINE', sourceId: { in: fines.map((f) => f.id) } }, select: { id: true, sourceId: true, isActive: true, recovered: true, totalAmount: true } });
  const planOf = new Map(plans.map((p) => [p.sourceId, p]));
  const data = fines.map((f) => {
    const employeeId = employeeOf.get(f.driverId) || null;
    return {
      id: f.id, category: f.category, reference: f.reference || f.controlNumber, fineDate: f.fineDate, amount: f.amount, currency: f.currency,
      status: f.status, approvalStatus: f.approvalStatus, employeeId, employee: employeeId ? empById.get(employeeId) || null : null, plan: planOf.get(f.id) || null,
    };
  });
  res.json({ success: true, data });
});

/** Raise an instalment plan that recovers one driver fine through payroll. */
export const recoverFine = asyncHandler(async (req, res) => {
  const fine = await prisma.fine.findUnique({ where: { id: req.params.fineId } });
  if (!fine || !(await canAccessPayrollCompany(req.user, fine.companyId))) throw ApiError.notFound('Fine not found');
  if (fine.responsibleParty !== 'DRIVER') throw ApiError.badRequest('Only a fine the driver is responsible for can be recovered from pay');
  if (fine.status === 'CANCELLED' || fine.approvalStatus === 'REJECTED') throw ApiError.badRequest('This fine is cancelled or rejected');
  if (!FINE_APPROVED.includes(fine.approvalStatus)) throw ApiError.badRequest('This fine has not been fully approved yet: it needs the manager and the final review before it can be recovered from pay');
  if (String(fine.currency || 'TZS').toUpperCase() !== 'TZS') throw ApiError.badRequest(`The fine is in ${fine.currency}; payroll recovers TZS only`);
  const driver = fine.driverId ? await prisma.driverProfile.findUnique({ where: { id: fine.driverId }, select: { employeeId: true } }) : null;
  if (!driver?.employeeId) throw ApiError.badRequest('The driver on this fine is not linked to an employee');
  const existing = await prisma.employeeDeductionAssignment.findFirst({ where: { sourceType: 'FINE', sourceId: fine.id } });
  if (existing) throw ApiError.conflict('A recovery plan already exists for this fine');

  const instalments = Math.max(1, Math.min(24, parseInt(req.body?.instalments, 10) || 1));
  const total = num(fine.amount);
  const monthly = Math.ceil((total / instalments) * 100) / 100;
  const data = assignmentData({
    code: 'FINE', name: `Fine ${fine.reference || fine.controlNumber || fine.category}`.slice(0, 80), method: 'FIXED',
    frequency: instalments === 1 ? 'ONE_TIME' : 'INSTALMENT', amount: instalments === 1 ? total : monthly, totalAmount: instalments === 1 ? null : total,
    startPeriod: req.body?.startPeriod, reason: req.body?.reason || `Recovery of driver fine (${fine.category})`, priority: 200,
  });
  const row = await prisma.employeeDeductionAssignment.create({
    data: { ...data, companyId: fine.companyId, employeeId: driver.employeeId, sourceType: 'FINE', sourceId: fine.id, createdById: req.user.id },
    include: { employee: EMP },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeDeductionAssignment', entityId: row.id, metadata: { fineId: fine.id, employeeId: row.employeeId, instalments, amount: total } });
  res.status(201).json({ success: true, data: row });
});
