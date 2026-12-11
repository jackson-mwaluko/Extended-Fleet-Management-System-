import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { canAccessCompany } from '../utils/companyScope.js';
import { hrCrud } from './hrOrgController.js';
import { leaveCompanyScopeWhere } from '../utils/leaveScope.js';

// Soft-deletable, fully-audited config models reuse the shared HR CRUD factory.
const leaveTypeCrud = hrCrud('leaveType', { searchFields: ['name', 'code'], entity: 'LeaveType' });

/**
 * Leave types the caller can use or manage: their HR company scope, plus the
 * company on their own employee record and types shared with every company.
 * (Employees and drivers often have no company on their login account, which
 * used to leave their "Request Leave" form with no types to choose from.)
 */
export async function leaveTypeScope(user, actingCompanyId) {
  const [scope, emp] = await Promise.all([
    leaveCompanyScopeWhere(user, actingCompanyId),
    prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { companyId: true } }),
  ]);
  const own = [{ companyId: null }];
  if (emp?.companyId) own.push({ companyId: emp.companyId });
  return { OR: [scope, ...own] };
}

export const leaveTypes = {
  ...leaveTypeCrud,
  list: asyncHandler(async (req, res) => {
    const and = [await leaveTypeScope(req.user, req.actingCompanyId), { deletedAt: null }];
    if (req.query.search) and.push({ OR: ['name', 'code'].map((f) => ({ [f]: { contains: req.query.search, mode: 'insensitive' } })) });
    const data = await prisma.leaveType.findMany({ where: { AND: and }, orderBy: { createdAt: 'desc' }, take: 500 });
    res.json({ success: true, data });
  }),
};
export const leavePolicies = hrCrud('leavePolicy', { searchFields: ['name'], include: { leaveType: { select: { id: true, name: true } } }, entity: 'LeavePolicy' });
export const workCalendars = hrCrud('workCalendar', { searchFields: ['name'], include: { holidays: true }, entity: 'WorkCalendar' });

// ── Holidays (createdById only, soft delete) ──────────
export const holidays = {
  list: asyncHandler(async (req, res) => {
    const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
    const and = [scope, { deletedAt: null }];
    if (req.query.workCalendarId) and.push({ workCalendarId: req.query.workCalendarId });
    if (req.query.year) {
      const y = Number(req.query.year);
      and.push({ OR: [{ isRecurring: true }, { date: { gte: new Date(Date.UTC(y, 0, 1)), lt: new Date(Date.UTC(y + 1, 0, 1)) } }] });
    }
    const data = await prisma.holiday.findMany({ where: { AND: and }, orderBy: { date: 'asc' }, take: 500 });
    res.json({ success: true, data });
  }),
  create: asyncHandler(async (req, res) => {
    const companyId = req.body.companyId || req.actingCompanyId || null;
    if (companyId && !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
    const item = await prisma.holiday.create({ data: { ...req.body, date: new Date(req.body.date), companyId, createdById: req.user.id } });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Holiday', entityId: item.id });
    res.status(201).json({ success: true, data: item });
  }),
  update: asyncHandler(async (req, res) => {
    const exists = await prisma.holiday.findUnique({ where: { id: req.params.id } });
    if (!exists || exists.deletedAt) throw ApiError.notFound('Holiday not found');
    if (exists.companyId && !(await canAccessCompany(req.user, exists.companyId))) throw ApiError.forbidden('Not permitted');
    const data = { ...req.body };
    if (data.date) data.date = new Date(data.date);
    const item = await prisma.holiday.update({ where: { id: req.params.id }, data });
    await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Holiday', entityId: item.id });
    res.json({ success: true, data: item });
  }),
  remove: asyncHandler(async (req, res) => {
    const exists = await prisma.holiday.findUnique({ where: { id: req.params.id } });
    if (!exists || exists.deletedAt) throw ApiError.notFound('Holiday not found');
    if (exists.companyId && !(await canAccessCompany(req.user, exists.companyId))) throw ApiError.forbidden('Not permitted');
    await prisma.holiday.update({ where: { id: req.params.id }, data: { deletedAt: new Date(), isActive: false } });
    await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'Holiday', entityId: req.params.id });
    res.json({ success: true, message: 'Holiday archived' });
  }),
};

// ── Policy assignments (createdById only, hard delete) ─
export const policyAssignments = {
  list: asyncHandler(async (req, res) => {
    const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
    const and = [scope];
    if (req.query.policyId) and.push({ policyId: req.query.policyId });
    const data = await prisma.leavePolicyAssignment.findMany({ where: { AND: and }, include: { policy: { select: { id: true, name: true, leaveTypeId: true } } }, orderBy: { priority: 'desc' } });
    res.json({ success: true, data });
  }),
  create: asyncHandler(async (req, res) => {
    const companyId = req.body.companyId || req.actingCompanyId || null;
    if (companyId && !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
    const data = { ...req.body, companyId, createdById: req.user.id };
    if (data.effectiveFrom) data.effectiveFrom = new Date(data.effectiveFrom);
    if (data.effectiveTo) data.effectiveTo = new Date(data.effectiveTo);
    const item = await prisma.leavePolicyAssignment.create({ data });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'LeavePolicyAssignment', entityId: item.id });
    res.status(201).json({ success: true, data: item });
  }),
  remove: asyncHandler(async (req, res) => {
    const exists = await prisma.leavePolicyAssignment.findUnique({ where: { id: req.params.id } });
    if (!exists) throw ApiError.notFound('Assignment not found');
    if (exists.companyId && !(await canAccessCompany(req.user, exists.companyId))) throw ApiError.forbidden('Not permitted');
    await prisma.leavePolicyAssignment.delete({ where: { id: req.params.id } });
    await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'LeavePolicyAssignment', entityId: req.params.id });
    res.json({ success: true, message: 'Assignment removed' });
  }),
};

// ── Delegations ───────────────────────────────────────
export const delegations = {
  list: asyncHandler(async (req, res) => {
    const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
    // Users see delegations they granted or received; admins see the company's.
    const mine = { OR: [{ delegatorId: req.user.id }, { delegateId: req.user.id }] };
    const data = await prisma.leaveDelegation.findMany({ where: { AND: [scope, req.query.all === 'true' ? {} : mine] }, orderBy: { startDate: 'desc' } });
    res.json({ success: true, data });
  }),
  create: asyncHandler(async (req, res) => {
    const companyId = req.body.companyId || req.actingCompanyId || req.user.companyId || null;
    const item = await prisma.leaveDelegation.create({
      data: {
        companyId,
        delegatorId: req.body.delegatorId || req.user.id, // default: delegate my own authority
        delegateId: req.body.delegateId,
        startDate: new Date(req.body.startDate),
        endDate: new Date(req.body.endDate),
        reason: req.body.reason,
        leaveTypeId: req.body.leaveTypeId || null,
        departmentId: req.body.departmentId || null,
        createdById: req.user.id,
      },
    });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'LeaveDelegation', entityId: item.id });
    res.status(201).json({ success: true, data: item });
  }),
  remove: asyncHandler(async (req, res) => {
    const exists = await prisma.leaveDelegation.findUnique({ where: { id: req.params.id } });
    if (!exists) throw ApiError.notFound('Delegation not found');
    if (exists.delegatorId !== req.user.id && !(await canAccessCompany(req.user, exists.companyId))) throw ApiError.forbidden('Not permitted');
    await prisma.leaveDelegation.update({ where: { id: req.params.id }, data: { isActive: false } });
    await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'LeaveDelegation', entityId: req.params.id });
    res.json({ success: true, message: 'Delegation ended' });
  }),
};

/* ── Leave type icons ─────────────────────────────────────────────────────────
 * The icon each leave type shows with (Leave Configuration, calendars). Kept
 * per company in the Setting table as { [leaveTypeId]: iconKey }; types with
 * no saved icon get one from their name on the page.
 */
export const LEAVE_ICONS = ['calendar', 'medical', 'mother', 'family', 'heart', 'plane', 'study', 'home', 'beach', 'star'];
const iconKey = (req) => `leave.typeIcons.${req.actingCompanyId || req.user.companyId || 'GLOBAL'}`;

async function readIcons(key) {
  const row = await prisma.setting.findUnique({ where: { key } });
  try { return row?.value ? JSON.parse(row.value) : {}; } catch { return {}; }
}

export const getTypeIcons = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await readIcons(iconKey(req)) });
});

/** Body: { leaveTypeId, icon } — one type at a time; icon null clears it. */
export const setTypeIcon = asyncHandler(async (req, res) => {
  const { leaveTypeId, icon } = req.body || {};
  if (!leaveTypeId) throw ApiError.badRequest('leaveTypeId is required');
  if (icon != null && !LEAVE_ICONS.includes(icon)) throw ApiError.badRequest('Unknown icon');
  const type = await prisma.leaveType.findUnique({ where: { id: leaveTypeId }, select: { id: true, companyId: true, deletedAt: true } });
  if (!type || type.deletedAt) throw ApiError.notFound('Leave type not found');
  if (type.companyId && !(await canAccessCompany(req.user, type.companyId))) throw ApiError.notFound('Leave type not found');
  const key = iconKey(req);
  const icons = await readIcons(key);
  if (icon == null) delete icons[leaveTypeId]; else icons[leaveTypeId] = icon;
  await prisma.setting.upsert({ where: { key }, update: { value: JSON.stringify(icons) }, create: { key, value: JSON.stringify(icons) } });
  res.json({ success: true, data: icons });
});
