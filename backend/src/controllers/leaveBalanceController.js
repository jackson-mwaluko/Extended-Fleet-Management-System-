import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { notify } from '../services/notification.service.js';
import { canAccessEmployee } from '../utils/hrScope.js';
import { leaveCompanyScopeWhere } from '../utils/leaveScope.js';
import { recomputeBalance, ensureBalance, leaveYearOf } from '../services/leaveBalance.service.js';
import { notifyLowBalanceIfNeeded } from '../services/leaveNotify.service.js';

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
  const balances = await prisma.leaveBalance.findMany({ where: { employeeId: emp.id, year }, include: balanceInclude, orderBy: { leaveType: { name: 'asc' } } });
  res.json({ success: true, data: balances, meta: { year } });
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
