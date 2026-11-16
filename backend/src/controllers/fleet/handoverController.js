import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { logActivity } from '../../utils/activity.js';
import { coordinatorCapacityRows, setCoordinatorCapacity, getCoordinatorCapacity, coordinatorHandoverCount } from '../../services/fleet/capacity.service.js';
import { resolveFleetCompanyId } from '../../utils/fleetCompany.js';
import {
  createHandover, acceptInvite, declineInvite, restoreHandover, createLeaveHandoverDraft,
} from '../../services/fleet/handover.service.js';

async function myEmployee(req) {
  return prisma.employee.findFirst({
    where: { userId: req.user.id, deletedAt: null, isActive: true },
    select: { id: true, companyId: true, firstName: true, middleName: true, lastName: true },
  });
}

const isManager = (user) => ['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO'].includes(user?.role);

async function decorate(rows) {
  const coordinatorIds = [...new Set(rows.flatMap((h) => [h.sourceCoordinatorId, ...h.invites.map((i) => i.recipientCoordinatorId)]).filter(Boolean))];
  const vehicleIds = [...new Set(rows.flatMap((h) => h.invites.flatMap((i) => i.vehicles.map((v) => v.vehicleId))))];
  const [employees, vehicles] = await Promise.all([
    coordinatorIds.length ? prisma.employee.findMany({ where: { id: { in: coordinatorIds } }, select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, userId: true } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, status: true, assignedCoordinatorId: true } }) : [],
  ]);
  const em = new Map(employees.map((e) => [e.id, { ...e, name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ') }]));
  const vm = new Map(vehicles.map((v) => [v.id, v]));
  return rows.map((h) => ({
    ...h,
    sourceCoordinator: em.get(h.sourceCoordinatorId) || null,
    invites: h.invites.map((i) => ({ ...i, recipientCoordinator: em.get(i.recipientCoordinatorId) || null, vehicles: i.vehicles.map((v) => ({ ...v, vehicle: vm.get(v.vehicleId) || null })) })),
  }));
}

export const capacity = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req);
  const rows = await coordinatorCapacityRows(companyId);
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await myEmployee(req);
    if (!employee) throw ApiError.forbidden('Your Transport Coordinator login is not linked to an employee profile');
    const mine = rows.filter((row) => row.id === employee.id);
    return res.json({ success: true, data: mine, meta: mine[0] ? { max: mine[0].max, handoverMax: mine[0].handoverMax, privateView: true } : { privateView: true } });
  }
  res.json({ success: true, data: rows, meta: rows[0] ? { max: rows[0].max, handoverMax: rows[0].handoverMax } : {} });
});

export const updateCoordinatorCapacity = asyncHandler(async (req, res) => {
  if (req.user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the Super Administrator can set individual TC capacity limits');
  const coordinator = await prisma.employee.findUnique({ where: { id: req.params.coordinatorId }, select: { companyId: true } });
  if (!coordinator?.companyId) throw ApiError.notFound('Transport Coordinator not found');
  const explicitlySelected = req.body.companyId || req.actingCompanyId || null;
  if (explicitlySelected && explicitlySelected !== coordinator.companyId) throw ApiError.badRequest('The selected Transport Coordinator does not belong to the selected company');
  if (!(await canAccessFleetCompany(req.user, coordinator.companyId))) throw ApiError.forbidden('No fleet access to this company');
  const data = await setCoordinatorCapacity({
    companyId: coordinator.companyId,
    coordinatorId: req.params.coordinatorId,
    maxTrucks: req.body.maxTrucks,
    maxHandoverTrucks: req.body.maxHandoverTrucks,
    actorId: req.user.id,
  });
  await logActivity({
    userId: req.user.id,
    action: 'UPDATE',
    entity: 'FleetCoordinatorCapacity',
    entityId: req.params.coordinatorId,
    metadata: { maxTrucks: data.individualMax, maxHandoverTrucks: data.individualHandoverMax },
    ipAddress: req.ip,
  });
  res.json({ success: true, data });
});

/**
 * Each coordinator's handover limit and how many temporary trucks they already
 * hold or have waiting, so the TC picking one sees who has room before sending.
 * The same numbers the handover is checked against when it is sent.
 */
export async function withHandoverRoom(rows) {
  return Promise.all(rows.map(async (row) => {
    if (!row.companyId) return { ...row, handover: null };
    try {
      const [capacity, reserved] = await Promise.all([
        getCoordinatorCapacity(row.companyId, row.id),
        coordinatorHandoverCount({ companyId: row.companyId, coordinatorId: row.id, includePending: true }),
      ]);
      const limit = capacity.effectiveHandoverMax ?? null;
      return { ...row, handover: { limit, reserved, remaining: limit == null ? null : Math.max(0, limit - reserved), source: capacity.handoverLimitSource } };
    } catch {
      return { ...row, handover: null };
    }
  }));
}

export const recipientCoordinators = asyncHandler(async (req, res) => {
  const employee = await myEmployee(req);
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    if (!employee?.companyId) throw ApiError.forbidden('Your Transport Coordinator login is not linked to an employee profile');
    const rows = await prisma.employee.findMany({
      where: {
        companyId: employee.companyId, deletedAt: null, isActive: true, id: { not: employee.id },
        user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } },
      },
      select: { id: true, companyId: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    return res.json({ success: true, data: await withHandoverRoom(rows.map((row) => ({ ...row, name: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ') }))) });
  }
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const companyIds = scope.companyId?.in || (typeof scope.companyId === 'string' ? [scope.companyId] : null);
  const rows = await prisma.employee.findMany({
    where: { deletedAt: null, isActive: true, ...(companyIds ? { companyId: { in: companyIds } } : {}), user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } } },
    select: { id: true, companyId: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  });
  res.json({ success: true, data: await withHandoverRoom(rows.map((row) => ({ ...row, name: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ') }))) });
});

export const sourceVehicles = asyncHandler(async (req, res) => {
  const sourceCoordinatorId = req.query.sourceCoordinatorId;
  if (!sourceCoordinatorId) throw ApiError.badRequest('sourceCoordinatorId is required');
  const source = await prisma.employee.findUnique({ where: { id: sourceCoordinatorId }, select: { companyId: true } });
  if (!source?.companyId) throw ApiError.badRequest('The source Transport Coordinator is not linked to a company');
  const explicitlySelected = req.query.companyId || req.body?.companyId || req.actingCompanyId || null;
  if (explicitlySelected && explicitlySelected !== source.companyId) throw ApiError.badRequest('The source Transport Coordinator does not belong to the selected company');
  const companyId = source.companyId;
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
  const employee = await myEmployee(req);
  if (req.user.role === 'TRANSPORT_COORDINATOR' && employee?.id !== sourceCoordinatorId) throw ApiError.forbidden('You can only hand over your own assigned trucks');
  const unavailable = await prisma.fleetHandoverVehicle.findMany({
    where: {
      originalCoordinatorId: sourceCoordinatorId,
      status: { in: ['PENDING', 'TEMPORARILY_ASSIGNED'] },
      invite: {
        status: { in: ['PENDING', 'ACCEPTED'] },
        handover: { companyId, endDate: { gte: new Date() }, status: { in: ['INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE'] } },
      },
    },
    select: { vehicleId: true },
  });
  const unavailableIds = new Set(unavailable.map((x) => x.vehicleId));
  const rows = await prisma.vehicle.findMany({
    where: { companyId, assignedCoordinatorId: sourceCoordinatorId, deletedAt: null, isActive: true },
    orderBy: { registrationNumber: 'asc' },
    select: { id: true, registrationNumber: true, make: true, model: true, status: true, assignedDriverId: true },
  });
  res.json({ success: true, data: rows.filter((v) => !unavailableIds.has(v.id)) });
});

export const listHandovers = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const employee = await myEmployee(req);
  const where = { ...scope };
  if (req.query.status) where.status = req.query.status;
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    where.OR = [
      { sourceCoordinatorId: employee?.id || '__none__' },
      { invites: { some: { recipientCoordinatorId: employee?.id || '__none__' } } },
    ];
  }
  const rows = await prisma.fleetCoordinatorHandover.findMany({
    where,
    include: { invites: { include: { vehicles: true }, orderBy: { createdAt: 'asc' } } },
    orderBy: { createdAt: 'desc' },
    take: 300,
  });
  res.json({ success: true, data: await decorate(rows), meta: { myEmployeeId: employee?.id || null, canManageAll: isManager(req.user) } });
});

export const create = asyncHandler(async (req, res) => {
  const employee = await myEmployee(req);
  let sourceCoordinatorId = req.body.sourceCoordinatorId;
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    if (!employee) throw ApiError.forbidden('Your login is not linked to an employee record');
    sourceCoordinatorId = employee.id;
  } else if (!isManager(req.user)) {
    throw ApiError.forbidden('Only a Transport Coordinator, Transport Manager or Operations Manager can create a handover');
  }
  if (!sourceCoordinatorId) throw ApiError.badRequest('sourceCoordinatorId is required');
  const source = await prisma.employee.findUnique({ where: { id: sourceCoordinatorId }, select: { companyId: true } });
  if (!source?.companyId) throw ApiError.badRequest('The source Transport Coordinator is not linked to a company');
  const explicitlySelected = req.body.companyId || req.actingCompanyId || null;
  if (explicitlySelected && explicitlySelected !== source.companyId) throw ApiError.badRequest('The source Transport Coordinator does not belong to the selected company');
  const companyId = source.companyId;
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
  const handover = await createHandover({
    companyId,
    sourceCoordinatorId,
    reasonType: req.body.reasonType,
    reason: req.body.reason,
    startDate: req.body.startDate,
    endDate: req.body.endDate,
    leaveRequestId: req.body.leaveRequestId || null,
    invites: req.body.invites,
    actorId: req.user.id,
    managerInitiated: req.user.role !== 'TRANSPORT_COORDINATOR',
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FleetCoordinatorHandover', entityId: handover.id, metadata: { sourceCoordinatorId, inviteCount: handover.invites?.length || 0 }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: handover });
});

export const respond = asyncHandler(async (req, res) => {
  const employee = await myEmployee(req);
  if (!employee) throw ApiError.forbidden('Your login is not linked to an employee record');
  const decision = String(req.body.decision || '').toUpperCase();
  const data = decision === 'ACCEPT'
    ? await acceptInvite({ inviteId: req.params.inviteId, recipientEmployeeId: employee.id, actorId: req.user.id, responseNote: req.body.responseNote })
    : decision === 'DECLINE'
      ? await declineInvite({ inviteId: req.params.inviteId, recipientEmployeeId: employee.id, responseNote: req.body.responseNote })
      : (() => { throw ApiError.badRequest('decision must be ACCEPT or DECLINE'); })();
  await logActivity({ userId: req.user.id, action: decision, entity: 'FleetHandoverInvite', entityId: req.params.inviteId, ipAddress: req.ip });
  res.json({ success: true, data });
});

export const restore = asyncHandler(async (req, res) => {
  if (req.user.role === 'TRANSPORT_COORDINATOR') throw ApiError.forbidden('Only Transport/Operations management can restore or change coordinator cover.');
  const handover = await prisma.fleetCoordinatorHandover.findUnique({ where: { id: req.params.id } });
  if (!handover) throw ApiError.notFound('Handover not found');
  if (!(await canAccessFleetCompany(req.user, handover.companyId))) throw ApiError.forbidden('No fleet access to this company');
  const employee = await myEmployee(req);
  if (!isManager(req.user) && employee?.id !== handover.sourceCoordinatorId) throw ApiError.forbidden('Only the source TC or Fleet management can restore this handover');
  const data = await restoreHandover(handover.id, req.user.id);
  await logActivity({ userId: req.user.id, action: 'COMPLETE', entity: 'FleetCoordinatorHandover', entityId: handover.id, ipAddress: req.ip });
  res.json({ success: true, data });
});

export const fromLeave = asyncHandler(async (_req, res) => {
  res.status(410).json({ success: false, message: 'Leave-linked handovers removed with the HR module.' });
});
