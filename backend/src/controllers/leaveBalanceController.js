import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { notify } from '../services/notification.service.js';
import { canAccessEmployee } from '../utils/hrScope.js';
import { leaveCompanyScopeWhere } from '../utils/leaveScope.js';
import { recomputeBalance, ensureBalance, leaveYearOf } from '../services/leaveBalance.service.js';
import { notifyLowBalanceIfNeeded } from '../services/leaveNotify.service.js';
import { accrueEmployee, runAccruals, defaultRules, ruleOf } from '../services/leaveAccrual.service.js';
import { canAccessCompany } from '../utils/companyScope.js';
import { leaveTypeScope } from './leaveConfigController.js';
import logger from '../config/logger.js';

const currentYear = () => new Date().getUTCFullYear();
const balanceInclude = { leaveType: { select: { id: true, name: true, colorHex: true, isPaid: true } } };

async function callerEmployee(user) {
  const emp = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null } });
  if (!emp) throw ApiError.badRequest('Your account has no employee record.');
  return emp;
}

// GET /api/leave/balances/me
export const myBalances = asyncHandler(async (req, res) => {
  const emp = await callerEmployee(req.user);
  const year = Number(req.query.year) || currentYear();
  // Bring what they have earned up to date first (start date + policy).
  let accrual = null;
  if (year <= currentYear()) accrual = await accrueEmployee(emp, { year }).catch((e) => { logger.warn({ err: e.message }, 'leave accrual on view failed'); return null; });
  const [balances, rules] = await Promise.all([
    prisma.leaveBalance.findMany({ where: { employeeId: emp.id, year }, include: balanceInclude, orderBy: { leaveType: { name: 'asc' } } }),
    defaultRules({ OR: [{ companyId: emp.companyId }, { companyId: null }] }),
  ]);
  // Nothing to show: say why, so the employee (and HR) know what to fix.
  let reason = null;
  if (!balances.length) {
    if (accrual?.noStartDate) reason = 'NO_START_DATE';
    else if (!Object.values(rules).some((r) => r?.perYear > 0)) reason = 'NO_DAYS_SET';
    else if (year > currentYear()) reason = 'FUTURE_YEAR';
  }
  res.json({ success: true, data: balances.map((b) => ({ ...b, rule: rules[b.leaveTypeId] || null })), meta: { year, reason } });
});

// GET /api/leave/entitlement-rules — each leave type's days per year and how they are earned.
export const entitlementRules = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await defaultRules(await leaveTypeScope(req.user, req.actingCompanyId)) });
});

const FREQUENCIES = ['MONTHLY', 'ANNUAL', 'NONE'];

// PUT /api/leave/types/:id/entitlement { entitledDays, accrualFrequency, genderEligibility }
// Saves the leave type's default policy (creating it the first time), then
// recalculates balances in the background.
export const saveTypeEntitlement = asyncHandler(async (req, res) => {
  const type = await prisma.leaveType.findUnique({ where: { id: req.params.id } });
  if (!type || type.deletedAt) throw ApiError.notFound('Leave type not found');
  if (type.companyId && !(await canAccessCompany(req.user, type.companyId))) throw ApiError.notFound('Leave type not found');
  const days = Number(req.body?.entitledDays);
  if (!Number.isFinite(days) || days < 0 || days > 366) throw ApiError.badRequest('Days per year must be between 0 and 366.');
  const frequency = req.body?.accrualFrequency || 'MONTHLY';
  if (!FREQUENCIES.includes(frequency)) throw ApiError.badRequest('Choose how the days are earned.');
  const gender = ['MALE', 'FEMALE'].includes(req.body?.genderEligibility) ? req.body.genderEligibility : null;

  const candidates = await prisma.leavePolicy.findMany({
    where: { leaveTypeId: type.id, companyId: type.companyId, isActive: true, deletedAt: null },
    include: { assignments: { select: { id: true } } }, orderBy: { updatedAt: 'desc' },
  });
  const current = candidates.find((p) => !p.assignments.length);
  const data = { entitledDays: days, accrualFrequency: frequency, accrualAmount: null, genderEligibility: gender, updatedById: req.user.id };
  const policy = current
    ? await prisma.leavePolicy.update({ where: { id: current.id }, data })
    : await prisma.leavePolicy.create({ data: { ...data, name: `${type.name} policy`, leaveTypeId: type.id, companyId: type.companyId, createdById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'LeavePolicy', entityId: policy.id, metadata: { entitledDays: days, accrualFrequency: frequency } });

  runAccruals({ companyId: type.companyId || null })
    .then((r) => logger.info(r, 'leave balances recalculated after an entitlement change'))
    .catch((e) => logger.error({ err: e.message }, 'leave accrual after entitlement change failed'));
  res.json({ success: true, data: ruleOf(policy) });
});

// POST /api/leave/accruals/run { year? } — recalculate everyone's earned days now.
export const runAccrualsNow = asyncHandler(async (req, res) => {
  const year = Number(req.body?.year) || currentYear();
  if (year > currentYear()) throw ApiError.badRequest('Leave for a future year is not earned yet.');
  const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
  const companies = typeof scope.companyId === 'string' ? [scope.companyId] : Array.isArray(scope.companyId?.in) ? scope.companyId.in : [null];
  const total = { employees: 0, updated: 0, noStartDate: 0, manual: 0, failed: 0 };
  for (const companyId of companies) {
    const r = await runAccruals({ companyId, year });
    Object.keys(total).forEach((k) => { total[k] += r[k] || 0; });
  }
  await logActivity({ userId: req.user.id, action: 'LEAVE_ACCRUAL_RUN', entity: 'LeaveAccrual', metadata: { year, ...total } });
  res.json({ success: true, data: { year, ...total } });
});

// GET /api/leave/balances?employeeId=&year=
export const employeeBalances = asyncHandler(async (req, res) => {
  const { employeeId } = req.query;
  const year = Number(req.query.year) || currentYear();
  if (!employeeId) throw ApiError.badRequest('employeeId is required');
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, deletedAt: null } });
  if (!emp) throw ApiError.notFound('Employee not found');
  if (!(await canAccessEmployee(req.user, emp))) throw ApiError.forbidden('You cannot view this employee');
  const balances = await prisma.leaveBalance.findMany({ where: { employeeId, year }, include: balanceInclude });
  res.json({ success: true, data: balances, meta: { year } });
});

// POST /api/leave/balances/adjust   (permission: leave.balance.adjust)
export const adjustBalance = asyncHandler(async (req, res) => {
  const { employeeId, leaveTypeId, type, days, reason } = req.body;
  const year = Number(req.body.year) || currentYear();
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, deletedAt: null } });
  if (!emp) throw ApiError.notFound('Employee not found');
  if (!(await canAccessEmployee(req.user, emp))) throw ApiError.forbidden('You cannot adjust this employee');

  await prisma.leaveAdjustment.create({ data: { companyId: emp.companyId, employeeId, leaveTypeId, year, type, days, reason, adjustedById: req.user.id } });
  const balance = await recomputeBalance(prisma, { companyId: emp.companyId, employeeId, leaveTypeId, year });

  if (emp.userId) await notify({ userId: emp.userId, type: 'LEAVE', title: 'Leave balance adjusted', message: `A ${type.toLowerCase()} of ${days} day(s) was applied to your leave balance. Reason: ${reason}`, link: '/leave/my-balances' });
  await notifyLowBalanceIfNeeded(balance, emp);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'LeaveAdjustment', entityId: employeeId, metadata: { type, days, leaveTypeId, year } });
  res.status(201).json({ success: true, data: balance });
});

// POST /api/leave/entitlements   (permission: leave.hr.manage) — grant/seed a year
export const upsertEntitlement = asyncHandler(async (req, res) => {
  const { employeeId, leaveTypeId, entitledDays = 0, openingBalance = 0 } = req.body;
  const year = Number(req.body.year) || currentYear();
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, deletedAt: null } });
  if (!emp) throw ApiError.notFound('Employee not found');
  if (!(await canAccessEmployee(req.user, emp))) throw ApiError.forbidden('You cannot manage this employee');

  await prisma.$transaction(async (tx) => {
    await tx.leaveEntitlement.upsert({
      where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
      update: { entitledDays, openingBalance, policyId: req.body.policyId || undefined },
      create: { companyId: emp.companyId, employeeId, leaveTypeId, year, entitledDays, openingBalance, policyId: req.body.policyId || null, createdById: req.user.id },
    });
    const bal = await ensureBalance(tx, { companyId: emp.companyId, employeeId, leaveTypeId, year });
    await tx.leaveBalance.update({ where: { id: bal.id }, data: { openingBalance } });
    // Reset the OPENING grant accrual for this year so re-runs stay idempotent.
    await tx.leaveAccrual.deleteMany({ where: { employeeId, leaveTypeId, year, source: 'OPENING' } });
    if (Number(entitledDays) > 0) {
      await tx.leaveAccrual.create({ data: { companyId: emp.companyId, employeeId, leaveTypeId, year, amount: entitledDays, source: 'OPENING', note: 'Annual entitlement', createdById: req.user.id } });
    }
  });
  const balance = await recomputeBalance(prisma, { companyId: emp.companyId, employeeId, leaveTypeId, year });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'LeaveEntitlement', entityId: employeeId, metadata: { leaveTypeId, year, entitledDays } });
  res.status(201).json({ success: true, data: balance });
});
