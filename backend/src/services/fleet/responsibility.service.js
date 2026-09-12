import prisma from '../../config/prisma.js';

const ACTIVE_HANDOVER_STATUSES = ['INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE'];

const activeWindow = (at = new Date()) => ({
  startDate: { lte: at },
  endDate: { gte: at },
  status: { in: ACTIVE_HANDOVER_STATUSES },
});

export async function coordinatorEmployeeForUser(userId) {
  if (!userId) return null;
  return prisma.employee.findFirst({
    where: { userId, deletedAt: null, isActive: true },
    select: { id: true, companyId: true, firstName: true, middleName: true, lastName: true, employeeNo: true },
  });
}

export async function activeTemporaryAssignmentsForCoordinator({ companyId, coordinatorId, at = new Date() }) {
  if (!companyId || !coordinatorId) return [];
  return prisma.fleetHandoverVehicle.findMany({
    where: {
      temporaryCoordinatorId: coordinatorId,
      status: 'TEMPORARILY_ASSIGNED',
      invite: {
        status: 'ACCEPTED',
        handover: { companyId, ...activeWindow(at) },
      },
    },
    select: {
      id: true,
      vehicleId: true,
      originalCoordinatorId: true,
      temporaryCoordinatorId: true,
      assignedAt: true,
      status: true,
      invite: {
        select: {
          id: true,
          status: true,
          handover: {
            select: {
              id: true,
              reasonType: true,
              reason: true,
              startDate: true,
              endDate: true,
              status: true,
              sourceCoordinatorId: true,
            },
          },
        },
      },
    },
  });
}

export async function activeOutgoingAssignmentsForCoordinator({ companyId, coordinatorId, at = new Date() }) {
  if (!companyId || !coordinatorId) return [];
  return prisma.fleetHandoverVehicle.findMany({
    where: {
      originalCoordinatorId: coordinatorId,
      status: 'TEMPORARILY_ASSIGNED',
      invite: {
        status: 'ACCEPTED',
        handover: { companyId, ...activeWindow(at) },
      },
    },
    select: {
      id: true,
      vehicleId: true,
      originalCoordinatorId: true,
      temporaryCoordinatorId: true,
      assignedAt: true,
      status: true,
      invite: {
        select: {
          id: true,
          status: true,
          handover: {
            select: {
              id: true,
              reasonType: true,
              reason: true,
              startDate: true,
              endDate: true,
              status: true,
              sourceCoordinatorId: true,
            },
          },
        },
      },
    },
  });
}

export async function activeTemporaryAssignmentForVehicle({ companyId, vehicleId, at = new Date(), tx = prisma }) {
  if (!companyId || !vehicleId) return null;
  return tx.fleetHandoverVehicle.findFirst({
    where: {
      vehicleId,
      status: 'TEMPORARILY_ASSIGNED',
      invite: {
        status: 'ACCEPTED',
        handover: { companyId, ...activeWindow(at) },
      },
    },
    orderBy: { assignedAt: 'desc' },
    select: {
      id: true,
      vehicleId: true,
      originalCoordinatorId: true,
      temporaryCoordinatorId: true,
      assignedAt: true,
      inviteId: true,
      invite: {
        select: {
          id: true,
          handover: {
            select: {
              id: true,
              reasonType: true,
              reason: true,
              startDate: true,
              endDate: true,
              sourceCoordinatorId: true,
            },
          },
        },
      },
    },
  });
}

export async function operationalCoordinatorIdForVehicle({ companyId, vehicleId, permanentCoordinatorId = null, at = new Date(), tx = prisma }) {
  const temporary = await activeTemporaryAssignmentForVehicle({ companyId, vehicleId, at, tx });
  return temporary?.temporaryCoordinatorId || permanentCoordinatorId || null;
}

export async function canCoordinatorOperateVehicle({ companyId, vehicleId, coordinatorId, at = new Date() }) {
  if (!companyId || !vehicleId || !coordinatorId) return false;
  const vehicle = await prisma.vehicle.findFirst({
    where: { id: vehicleId, companyId, deletedAt: null, isActive: true },
    select: { assignedCoordinatorId: true },
  });
  if (!vehicle) return false;
  const temporary = await activeTemporaryAssignmentForVehicle({ companyId, vehicleId, at });
  if (temporary) return temporary.temporaryCoordinatorId === coordinatorId;
  return vehicle.assignedCoordinatorId === coordinatorId;
}

export async function canCoordinatorViewVehicle({ companyId, vehicleId, coordinatorId, at = new Date() }) {
  if (!companyId || !vehicleId || !coordinatorId) return false;
  const vehicle = await prisma.vehicle.findFirst({
    where: { id: vehicleId, companyId, deletedAt: null },
    select: { assignedCoordinatorId: true },
  });
  if (!vehicle) return false;
  if (vehicle.assignedCoordinatorId === coordinatorId) return true;
  const temporary = await activeTemporaryAssignmentForVehicle({ companyId, vehicleId, at });
  return temporary?.temporaryCoordinatorId === coordinatorId;
}

export function groupTemporaryAssignments(items = [], employeeMap = new Map()) {
  const groups = new Map();
  for (const item of items) {
    const sourceCoordinatorId = item.originalCoordinatorId;
    if (!groups.has(sourceCoordinatorId)) {
      groups.set(sourceCoordinatorId, {
        sourceCoordinatorId,
        sourceCoordinatorName: employeeMap.get(sourceCoordinatorId) || 'Transport Coordinator',
        trucks: [],
      });
    }
    groups.get(sourceCoordinatorId).trucks.push(item);
  }
  return [...groups.values()].sort((a, b) => a.sourceCoordinatorName.localeCompare(b.sourceCoordinatorName));
}

export default {
  coordinatorEmployeeForUser,
  activeTemporaryAssignmentsForCoordinator,
  activeOutgoingAssignmentsForCoordinator,
  activeTemporaryAssignmentForVehicle,
  operationalCoordinatorIdForVehicle,
  canCoordinatorOperateVehicle,
  canCoordinatorViewVehicle,
  groupTemporaryAssignments,
};
