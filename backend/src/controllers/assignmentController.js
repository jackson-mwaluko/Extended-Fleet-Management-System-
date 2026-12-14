import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { notify } from '../services/notification.service.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import { getMaxAssignments } from './settingsController.js';
import { assignmentScopeWhere, companyScopeWhere } from '../utils/companyScope.js';
import { nextHandoverNo } from '../utils/numberSequence.js';

const detailInclude = {
  asset: { select: { id: true, serialNumber: true, name: true, type: true, model: true } },
  employee: { select: { id: true, firstName: true, lastName: true } },
  issuedBy: { select: { id: true, firstName: true, lastName: true } },
  handover: { include: { attachments: true } },
};

// GET /api/assignments/:id — staff can view any; the assigned employee can view their own.
// GET /api/assignments/assignable-users — users with their active-assignment
// count and the capacity, so the assign dialog can show occupancy (e.g. 3/5).
export const assignableUsers = asyncHandler(async (req, res) => {
  const max = await getMaxAssignments();
  // Respect company access + the top-bar focus, so you only assign to people
  // in the company you're currently working in.
  const scope = await companyScopeWhere(req.user, 'companyId', req.actingCompanyId);
  const users = await prisma.user.findMany({
    where: { isActive: true, ...scope },
    select: {
      id: true, firstName: true, lastName: true, email: true, role: true,
      jobTitle: true, avatarUrl: true,
      department: { select: { name: true } },
      _count: { select: { assignmentsReceived: { where: { status: "ACTIVE" } } } },
    },
    orderBy: [{ firstName: 'asc' }],
  });
  const data = users.map((u) => {
    const count = u._count.assignmentsReceived;
    return {
      id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email,
      role: u.role, jobTitle: u.jobTitle, avatarUrl: u.avatarUrl,
      department: u.department, activeCount: count, maxCount: max, isFull: count >= max,
    };
  });
  res.json({ success: true, data, meta: { maxPerUser: max } });
});

export const getAssignment = asyncHandler(async (req, res) => {
  const assignment = await prisma.assetAssignment.findUnique({ where: { id: req.params.id }, include: detailInclude });
  if (!assignment) throw ApiError.notFound('Assignment not found');

  const isStaff = ROLE_RANK[req.user.role] >= ROLE_RANK.ICT_TECHNICIAN;
  if (!isStaff && assignment.employeeId !== req.user.id) throw ApiError.notFound('Assignment not found');

  res.json({ success: true, data: assignment });
});

// POST /api/assignments  — assign an asset to an employee (+ handover record)
/**
 * The person receiving an asset is a login account (AssetAssignment.employeeId is a User id).
 * An HR employee record id is accepted too and mapped to its account.
 */
export async function resolveAssignee(id) {
  if (!id) throw ApiError.badRequest('Choose who receives the asset');
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (user) return user.id;
  const employee = await prisma.employee.findUnique({ where: { id }, select: { userId: true } }).catch(() => null);
  if (employee?.userId) return employee.userId;
  if (employee) throw ApiError.badRequest('This employee has no login account yet: create their account before assigning an asset');
  throw ApiError.notFound('Person not found');
}

export const assignAsset = asyncHandler(async (req, res) => {
  const { assetId, conditionOut, notes, assignedAt, overrideCapacity } = req.body;
  const employeeId = await resolveAssignee(req.body.employeeId);

  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) throw ApiError.notFound('Asset not found');
  if (asset.status === 'ASSIGNED') throw ApiError.conflict('Asset is already assigned');

  // Capacity guard: block assigning to someone already at the max, unless a
  // super admin explicitly overrides (checkbox in the dialog).
  const max = await getMaxAssignments();
  const activeCount = await prisma.assetAssignment.count({ where: { employeeId, status: 'ACTIVE' } });
  if (activeCount >= max) {
    const canOverride = req.user.role === 'SUPER_ADMIN' && overrideCapacity;
    if (!canOverride) {
      throw ApiError.badRequest(`This person already holds ${activeCount} of ${max} allowed assets (full). A Super Admin can override the limit.`);
    }
  }

  const documentNo = await nextHandoverNo();

  const assignment = await prisma.$transaction(async (tx) => {
    // Claim the asset with one conditional update: of two simultaneous
    // assignments (or an assignment racing a request approval) only one
    // finds it unassigned.
    const claimed = await tx.asset.updateMany({ where: { id: assetId, status: { not: 'ASSIGNED' } }, data: { status: 'ASSIGNED' } });
    if (claimed.count !== 1) throw ApiError.conflict('Asset is already assigned');
    // Lock the employee so two assignments can't both pass the capacity check.
    await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${employeeId} FOR UPDATE`;
    const held = await tx.assetAssignment.count({ where: { employeeId, status: 'ACTIVE' } });
    if (held >= max && !(req.user.role === 'SUPER_ADMIN' && overrideCapacity)) {
      throw ApiError.badRequest(`This person already holds ${held} of ${max} allowed assets (full). A Super Admin can override the limit.`);
    }
    const a = await tx.assetAssignment.create({
      data: {
        assetId, employeeId, issuedById: req.user.id, conditionOut, notes,
        ...(assignedAt && { assignedAt: new Date(assignedAt) }),
        handover: { create: { documentNo } },
      },
      include: { employee: { select: { id: true, firstName: true, lastName: true } }, asset: true, handover: true },
    });
    await tx.assetHistory.create({
      data: { assetId, action: 'ASSIGNED', details: `Assigned (doc ${documentNo})`, performedBy: req.user.id },
    });
    return a;
  });

  await notify({
    userId: employeeId, type: 'ASSET',
    title: `Asset assigned: ${asset.name}`,
    message: `${asset.name} (${asset.serialNumber}) has been assigned to you. Handover ${assignment.handover.documentNo}.`,
    // My Assets, which every employee can open (the assignments register is ICT-only).
    link: '/assets', email: true,
  });

  await logActivity({ userId: req.user.id, action: 'ASSIGN', entity: 'AssetAssignment', entityId: assignment.id });
  res.status(201).json({ success: true, data: assignment });
});

// POST /api/assignments/:id/return
export const returnAsset = asyncHandler(async (req, res) => {
  const { conditionIn, notes } = req.body;
  const assignment = await prisma.assetAssignment.findUnique({ where: { id: req.params.id } });
  if (!assignment) throw ApiError.notFound('Assignment not found');
  if (assignment.status !== 'ACTIVE') throw ApiError.badRequest('Assignment is not active');

  const updated = await prisma.$transaction(async (tx) => {
    // Close only if still ACTIVE: a double return, or a return racing a
    // transfer, must not put an asset someone now holds back in stock.
    const closed = await tx.assetAssignment.updateMany({
      where: { id: req.params.id, status: 'ACTIVE' },
      data: { status: 'RETURNED', returnedAt: new Date(), conditionIn, notes },
    });
    if (closed.count !== 1) throw ApiError.conflict('Assignment is not active');
    const a = await tx.assetAssignment.findUnique({ where: { id: req.params.id } });
    await tx.asset.update({ where: { id: assignment.assetId }, data: { status: 'IN_STOCK' } });
    await tx.assetHistory.create({
      data: { assetId: assignment.assetId, action: 'RETURNED', details: conditionIn || 'Returned', performedBy: req.user.id },
    });
    return a;
  });

  await logActivity({ userId: req.user.id, action: 'RETURN', entity: 'AssetAssignment', entityId: updated.id });
  res.json({ success: true, data: updated });
});

// POST /api/assignments/:id/transfer  — return current + reassign to a new employee
export const transferAsset = asyncHandler(async (req, res) => {
  const { conditionIn, notes } = req.body;
  const newEmployeeId = await resolveAssignee(req.body.newEmployeeId);
  const current = await prisma.assetAssignment.findUnique({ where: { id: req.params.id } });
  if (!current) throw ApiError.notFound('Assignment not found');
  if (current.status !== 'ACTIVE') throw ApiError.badRequest('Assignment is not active');

  const documentNo = await nextHandoverNo();

  const result = await prisma.$transaction(async (tx) => {
    const closed = await tx.assetAssignment.updateMany({
      where: { id: req.params.id, status: 'ACTIVE' },
      data: { status: 'TRANSFERRED', returnedAt: new Date(), conditionIn },
    });
    if (closed.count !== 1) throw ApiError.conflict('Assignment is not active');
    const a = await tx.assetAssignment.create({
      data: {
        assetId: current.assetId, employeeId: newEmployeeId, issuedById: req.user.id, notes,
        handover: { create: { documentNo } },
      },
      include: { employee: { select: { id: true, firstName: true, lastName: true } }, handover: true },
    });
    await tx.assetHistory.create({
      data: { assetId: current.assetId, action: 'TRANSFERRED', details: `Transferred (doc ${documentNo})`, performedBy: req.user.id },
    });
    return a;
  });

  await logActivity({ userId: req.user.id, action: 'TRANSFER', entity: 'AssetAssignment', entityId: result.id });
  res.json({ success: true, data: result });
});

// GET /api/assignments
export const listAssignments = asyncHandler(async (req, res) => {
  const { status, employeeId, assetId } = req.query;
  // Scope by company through the asset or the employee holding it.
  const scope = await assignmentScopeWhere(req.user, req.actingCompanyId);
  const base = { ...(status && { status }), ...(employeeId && { employeeId }), ...(assetId && { assetId }) };
  const items = await prisma.assetAssignment.findMany({
    where: Object.keys(scope).length ? { AND: [scope, base] } : base,
    include: {
      asset: { select: { id: true, serialNumber: true, name: true, type: true } },
      employee: { select: { id: true, firstName: true, lastName: true } },
      issuedBy: { select: { id: true, firstName: true, lastName: true } },
      handover: true,
    },
    orderBy: { assignedAt: 'desc' },
  });
  res.json({ success: true, data: items });
});
