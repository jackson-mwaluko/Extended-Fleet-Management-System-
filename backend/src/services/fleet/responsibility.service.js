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

async function handoverInForCoordinator({ companyId, coordinatorId, at = new Date() }) {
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

/** The other coordinators in this coordinator's team (a TC is in one team at most); [] when none. */
export async function teamMateIds(coordinatorId) {
  if (!coordinatorId || !prisma.coordinatorTeamMember?.findUnique) return [];
  const me = await prisma.coordinatorTeamMember.findUnique({
    where: { employeeId: coordinatorId }, select: { teamId: true, team: { select: { isActive: true } } },
  }).catch(() => null);
  if (!me || me.team?.isActive === false) return [];
  const rows = await prisma.coordinatorTeamMember.findMany({ where: { teamId: me.teamId, employeeId: { not: coordinatorId } }, select: { employeeId: true } }).catch(() => []);
  return rows.map((r) => r.employeeId);
}

/** This coordinator and their team-mates. */
export async function teamCoordinatorIds(coordinatorId) {
  return coordinatorId ? [coordinatorId, ...(await teamMateIds(coordinatorId))] : [];
}

/**
 * Trucks another coordinator runs that this one may run too: accepted handovers
 * to them, and — when they are in a team — every team-mate's trucks (their own,
 * minus any they handed out, plus any handed to them). Team rows carry
 * `team: true` and the mate as originalCoordinatorId; they are not handovers.
 */
export async function activeTemporaryAssignmentsForCoordinator({ companyId, coordinatorId, at = new Date(), includeTeam = true }) {
  const rows = await handoverInForCoordinator({ companyId, coordinatorId, at });
  if (!includeTeam || !companyId || !coordinatorId) return rows;
  const mates = await teamMateIds(coordinatorId);
  if (!mates.length) return rows;
  const seen = new Set(rows.map((r) => r.vehicleId));
  const team = [];
  const add = (vehicleId, mateId) => {
    if (!vehicleId || seen.has(vehicleId)) return;
    seen.add(vehicleId);
    team.push({
      id: `team:${vehicleId}`, vehicleId, originalCoordinatorId: mateId, temporaryCoordinatorId: coordinatorId, assignedAt: null, status: 'TEAM_SHARED', team: true,
      invite: { id: null, status: 'TEAM', handover: { id: null, reasonType: 'TEAM', reason: 'Shared by your coordinator team', startDate: null, endDate: null, status: 'ACTIVE', sourceCoordinatorId: mateId } },
    });
  };
  for (const mateId of mates) {
    // eslint-disable-next-line no-await-in-loop
    const [own, handedOut, handedIn] = await Promise.all([
      prisma.vehicle.findMany({ where: { companyId, assignedCoordinatorId: mateId, deletedAt: null }, select: { id: true } }),
      activeOutgoingAssignmentsForCoordinator({ companyId, coordinatorId: mateId, at }),
      handoverInForCoordinator({ companyId, coordinatorId: mateId, at }),
    ]);
    const out = new Set(handedOut.map((x) => x.vehicleId));
    for (const v of own) if (!out.has(v.id)) add(v.id, mateId);
    for (const h of handedIn) add(h.vehicleId, mateId);
  }
  // A coordinator's own trucks are never "shared with" them.
  const ownIds = new Set((await prisma.vehicle.findMany({ where: { companyId, assignedCoordinatorId: coordinatorId, deletedAt: null }, select: { id: true } })).map((v) => v.id));
  return [...rows, ...team.filter((t) => !ownIds.has(t.vehicleId))];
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
  // A team runs its members' trucks together.
  const ids = await teamCoordinatorIds(coordinatorId);
  const temporary = await activeTemporaryAssignmentForVehicle({ companyId, vehicleId, at });
  if (temporary) return ids.includes(temporary.temporaryCoordinatorId);
  return ids.includes(vehicle.assignedCoordinatorId);
}

export async function canCoordinatorViewVehicle({ companyId, vehicleId, coordinatorId, at = new Date() }) {
  if (!companyId || !vehicleId || !coordinatorId) return false;
  const vehicle = await prisma.vehicle.findFirst({
    where: { id: vehicleId, companyId, deletedAt: null },
    select: { assignedCoordinatorId: true },
  });
  if (!vehicle) return false;
  const ids = await teamCoordinatorIds(coordinatorId);
  if (ids.includes(vehicle.assignedCoordinatorId)) return true;
  const temporary = await activeTemporaryAssignmentForVehicle({ companyId, vehicleId, at });
  return Boolean(temporary && ids.includes(temporary.temporaryCoordinatorId));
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
