import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

export const GLOBAL_TC_CAPACITY_KEY = 'fleet.defaultMaxTrucksPerCoordinator';
export const GLOBAL_TC_HANDOVER_CAPACITY_KEY = 'fleet.defaultMaxHandoverTrucksPerCoordinator';
export const FALLBACK_TC_CAPACITY = 50;
export const FALLBACK_TC_HANDOVER_CAPACITY = 40;

const ACTIVE_HANDOVER_STATUSES = ['INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE'];

function positiveInt(value, fallback = null) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function validateLimit(value, label) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 9999) {
    throw ApiError.badRequest(`${label} must be between 1 and 9,999`);
  }
  return Math.floor(parsed);
}

async function getGlobalValue(key, fallback) {
  const row = await prisma.setting.findUnique({ where: { key } });
  return positiveInt(row?.value, fallback);
}

async function setGlobalValue(key, value, label) {
  const max = validateLimit(value, label);
  await prisma.setting.upsert({
    where: { key },
    update: { value: String(max) },
    create: { key, value: String(max) },
  });
  return max;
}

export async function getGlobalTcCapacity() {
  return getGlobalValue(GLOBAL_TC_CAPACITY_KEY, FALLBACK_TC_CAPACITY);
}

export async function getGlobalTcHandoverCapacity() {
  return getGlobalValue(GLOBAL_TC_HANDOVER_CAPACITY_KEY, FALLBACK_TC_HANDOVER_CAPACITY);
}

export const COMPLIANCE_REVIEW_ENABLED_KEY = 'fleet.compliance.review.enabled';

// Super-Admin-only switch: whether SHEQ can route a workshop referral through
// a Compliance insurance/cost-responsibility decision before Workshop
// receives the job card. Off by default so existing companies see no change
// until a Super Admin opts in.
export async function getComplianceReviewEnabled() {
  const row = await prisma.setting.findUnique({ where: { key: COMPLIANCE_REVIEW_ENABLED_KEY } });
  return row?.value === 'true';
}

export async function setComplianceReviewEnabled(enabled) {
  const value = enabled ? 'true' : 'false';
  await prisma.setting.upsert({
    where: { key: COMPLIANCE_REVIEW_ENABLED_KEY },
    update: { value },
    create: { key: COMPLIANCE_REVIEW_ENABLED_KEY, value },
  });
  return enabled;
}

export async function getGlobalTcCapacities() {
  const [maxTrucksPerCoordinator, maxHandoverTrucksPerCoordinator] = await Promise.all([
    getGlobalTcCapacity(),
    getGlobalTcHandoverCapacity(),
  ]);
  return { maxTrucksPerCoordinator, maxHandoverTrucksPerCoordinator };
}

export async function setGlobalTcCapacity(value) {
  return setGlobalValue(GLOBAL_TC_CAPACITY_KEY, value, 'Global TC truck capacity');
}

export async function setGlobalTcHandoverCapacity(value) {
  return setGlobalValue(GLOBAL_TC_HANDOVER_CAPACITY_KEY, value, 'Global TC handover capacity');
}

export async function setGlobalTcCapacities({ maxTrucksPerCoordinator, maxHandoverTrucksPerCoordinator }) {
  const updates = {};
  if (maxTrucksPerCoordinator !== undefined) updates.maxTrucksPerCoordinator = await setGlobalTcCapacity(maxTrucksPerCoordinator);
  if (maxHandoverTrucksPerCoordinator !== undefined) updates.maxHandoverTrucksPerCoordinator = await setGlobalTcHandoverCapacity(maxHandoverTrucksPerCoordinator);
  return { ...(await getGlobalTcCapacities()), ...updates };
}

export async function getCompanyTcCapacity(companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  const [global, setting] = await Promise.all([
    getGlobalTcCapacities(),
    prisma.fleetSetting.findUnique({ where: { companyId } }),
  ]);
  const truckOverride = positiveInt(setting?.maxTrucksPerCoordinator);
  const handoverOverride = positiveInt(setting?.maxHandoverTrucksPerCoordinator);
  return {
    companyId,
    globalMax: global.maxTrucksPerCoordinator,
    companyOverride: truckOverride,
    effectiveMax: truckOverride || global.maxTrucksPerCoordinator,
    inherited: !truckOverride,
    globalHandoverMax: global.maxHandoverTrucksPerCoordinator,
    companyHandoverOverride: handoverOverride,
    effectiveHandoverMax: handoverOverride || global.maxHandoverTrucksPerCoordinator,
    handoverInherited: !handoverOverride,
  };
}

export async function getCoordinatorCapacity(companyId, coordinatorId) {
  if (!companyId || !coordinatorId) throw ApiError.badRequest('companyId and coordinatorId are required');
  const [companyCapacity, override] = await Promise.all([
    getCompanyTcCapacity(companyId),
    prisma.fleetCoordinatorCapacity.findUnique({
      where: { companyId_coordinatorId: { companyId, coordinatorId } },
    }),
  ]);
  const individualMax = positiveInt(override?.maxTrucks);
  const individualHandoverMax = positiveInt(override?.maxHandoverTrucks);
  return {
    ...companyCapacity,
    coordinatorId,
    individualMax,
    individualHandoverMax,
    effectiveMax: individualMax || companyCapacity.effectiveMax,
    effectiveHandoverMax: individualHandoverMax || companyCapacity.effectiveHandoverMax,
    truckLimitSource: individualMax ? 'COORDINATOR' : companyCapacity.companyOverride ? 'COMPANY' : 'GLOBAL',
    handoverLimitSource: individualHandoverMax ? 'COORDINATOR' : companyCapacity.companyHandoverOverride ? 'COMPANY' : 'GLOBAL',
  };
}

export async function setCoordinatorCapacity({ companyId, coordinatorId, maxTrucks, maxHandoverTrucks, actorId = null }) {
  if (!companyId || !coordinatorId) throw ApiError.badRequest('companyId and coordinatorId are required');
  const coordinator = await prisma.employee.findFirst({
    where: {
      id: coordinatorId,
      companyId,
      deletedAt: null,
      isActive: true,
      user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } },
    },
    select: { id: true },
  });
  if (!coordinator) throw ApiError.badRequest('The selected Transport Coordinator is invalid for this company');

  const parseOptional = (value, label) => {
    if (value == null || value === '' || Number(value) === 0) return null;
    return validateLimit(value, label);
  };
  const data = {
    maxTrucks: parseOptional(maxTrucks, 'TC maximum trucks'),
    maxHandoverTrucks: parseOptional(maxHandoverTrucks, 'TC maximum handover trucks'),
    updatedById: actorId,
  };
  await prisma.fleetCoordinatorCapacity.upsert({
    where: { companyId_coordinatorId: { companyId, coordinatorId } },
    update: data,
    create: { companyId, coordinatorId, ...data },
  });
  return getCoordinatorCapacity(companyId, coordinatorId);
}

async function currentTemporaryVehicleIds({ companyId, coordinatorId, excludeVehicleId = null }) {
  const rows = await prisma.fleetHandoverVehicle.findMany({
    where: {
      temporaryCoordinatorId: coordinatorId,
      status: 'TEMPORARILY_ASSIGNED',
      ...(excludeVehicleId ? { vehicleId: { not: excludeVehicleId } } : {}),
      invite: { handover: { companyId, status: { in: ACTIVE_HANDOVER_STATUSES } } },
    },
    select: { vehicleId: true },
  });
  return [...new Set(rows.map((r) => r.vehicleId))];
}

async function outgoingTemporaryVehicleIds({ companyId, coordinatorId, excludeVehicleId = null }) {
  const rows = await prisma.fleetHandoverVehicle.findMany({
    where: {
      originalCoordinatorId: coordinatorId,
      status: 'TEMPORARILY_ASSIGNED',
      ...(excludeVehicleId ? { vehicleId: { not: excludeVehicleId } } : {}),
      invite: { handover: { companyId, status: { in: ACTIVE_HANDOVER_STATUSES } } },
    },
    select: { vehicleId: true },
  });
  return [...new Set(rows.map((row) => row.vehicleId))];
}

export async function coordinatorTruckCount({ companyId, coordinatorId, excludeVehicleId = null }, db = prisma) {
  // V14 permanent capacity is based only on the truck's permanent TC field.
  // Temporary handovers have their own separate ceiling and never rewrite
  // Vehicle.assignedCoordinatorId.
  return db.vehicle.count({
    where: {
      companyId,
      assignedCoordinatorId: coordinatorId,
      deletedAt: null,
      isActive: true,
      ...(excludeVehicleId ? { id: { not: excludeVehicleId } } : {}),
    },
  });
}

export async function coordinatorHandoverCount({ companyId, coordinatorId, includePending = true, excludeInviteId = null }, db = prisma) {
  const now = new Date();
  const statuses = includePending ? ['PENDING', 'TEMPORARILY_ASSIGNED'] : ['TEMPORARILY_ASSIGNED'];
  return db.fleetHandoverVehicle.count({
    where: {
      temporaryCoordinatorId: coordinatorId,
      status: { in: statuses },
      invite: {
        ...(excludeInviteId ? { id: { not: excludeInviteId } } : {}),
        status: includePending ? { in: ['PENDING', 'ACCEPTED'] } : 'ACCEPTED',
        handover: { companyId, endDate: { gte: now }, status: { in: ACTIVE_HANDOVER_STATUSES } },
      },
    },
  });
}

// Pass a transaction as `db` (after row-locking the coordinator's Employee row) so the count is
// taken under the coordinator lock and two assignments cannot both fit the
// last free slot.
export async function assertCoordinatorCapacity({ companyId, coordinatorId, additional = 1, excludeVehicleId = null }, db = prisma) {
  if (!coordinatorId) return null;
  const capacity = await getCoordinatorCapacity(companyId, coordinatorId);
  const assigned = await coordinatorTruckCount({ companyId, coordinatorId, excludeVehicleId }, db);
  const requested = Number(additional || 0);
  const next = assigned + requested;
  if (next > capacity.effectiveMax) {
    throw new ApiError(
      409,
      `Transport Coordinator truck capacity exceeded: ${assigned}/${capacity.effectiveMax} permanently assigned trucks.`,
      { coordinatorId, assigned, requested, max: capacity.effectiveMax, remaining: Math.max(0, capacity.effectiveMax - assigned), limitSource: capacity.truckLimitSource },
    );
  }
  return { ...capacity, assigned, remaining: Math.max(0, capacity.effectiveMax - assigned), projected: next };
}

// Pass a transaction as `db` (after row-locking the coordinator's Employee row)
// so the reserved count is taken under the lock.
export async function assertCoordinatorHandoverCapacity({ companyId, coordinatorId, additional = 1, excludeInviteId = null }, db = prisma) {
  if (!coordinatorId) return null;
  const capacity = await getCoordinatorCapacity(companyId, coordinatorId);
  const reserved = await coordinatorHandoverCount({ companyId, coordinatorId, includePending: true, excludeInviteId }, db);
  const requested = Number(additional || 0);
  const next = reserved + requested;
  if (next > capacity.effectiveHandoverMax) {
    throw ApiError.conflict(
      `Transport Coordinator handover capacity exceeded: ${reserved}/${capacity.effectiveHandoverMax} temporary trucks already active or reserved.`,
      { coordinatorId, reserved, requested, max: capacity.effectiveHandoverMax, remaining: Math.max(0, capacity.effectiveHandoverMax - reserved), limitSource: capacity.handoverLimitSource },
    );
  }
  return { ...capacity, reserved, remaining: Math.max(0, capacity.effectiveHandoverMax - reserved), projected: next };
}

export async function coordinatorCapacityRows(companyId) {
  const coordinators = await prisma.employee.findMany({
    where: {
      companyId,
      deletedAt: null,
      isActive: true,
      user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } },
    },
    select: {
      id: true, employeeNo: true, firstName: true, middleName: true, lastName: true,
      personalPhone: true, companyEmail: true, userId: true,
    },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  });
  const ids = coordinators.map((c) => c.id);
  if (!ids.length) return [];

  const now = new Date();
  const [companyCapacity, overrides, vehicles, leaves, handoverVehicles, outgoing] = await Promise.all([
    getCompanyTcCapacity(companyId),
    prisma.fleetCoordinatorCapacity.findMany({ where: { companyId, coordinatorId: { in: ids } } }),
    prisma.vehicle.findMany({
      where: { companyId, assignedCoordinatorId: { in: ids }, deletedAt: null, isActive: true },
      select: { id: true, registrationNumber: true, make: true, model: true, status: true, assignedCoordinatorId: true, assignedDriverId: true },
      orderBy: { registrationNumber: 'asc' },
    }),
    Promise.resolve([]),
    prisma.fleetHandoverVehicle.findMany({
      where: {
        temporaryCoordinatorId: { in: ids },
        status: { in: ['PENDING', 'TEMPORARILY_ASSIGNED'] },
        invite: { status: { in: ['PENDING', 'ACCEPTED'] }, handover: { companyId, endDate: { gte: now }, status: { in: ACTIVE_HANDOVER_STATUSES } } },
      },
      select: {
        id: true, vehicleId: true, originalCoordinatorId: true, temporaryCoordinatorId: true, status: true, assignedAt: true,
        invite: { select: { id: true, status: true, handover: { select: { id: true, reasonType: true, reason: true, startDate: true, endDate: true, status: true, sourceCoordinatorId: true } } } },
      },
    }),
    prisma.fleetCoordinatorHandover.findMany({
      where: { sourceCoordinatorId: { in: ids }, endDate: { gte: now }, status: { in: ['DRAFT', ...ACTIVE_HANDOVER_STATUSES] } },
      select: {
        id: true, sourceCoordinatorId: true, status: true, reasonType: true, reason: true, startDate: true, endDate: true,
        invites: { select: { id: true, recipientCoordinatorId: true, status: true, vehicles: { select: { vehicleId: true, status: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const overrideMap = new Map(overrides.map((o) => [o.coordinatorId, o]));
  const employeeMap = new Map(coordinators.map((c) => [c.id, [c.firstName, c.middleName, c.lastName].filter(Boolean).join(' ')]));
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));

  return coordinators.map((c) => {
    const override = overrideMap.get(c.id);
    const individualMax = positiveInt(override?.maxTrucks);
    const individualHandoverMax = positiveInt(override?.maxHandoverTrucks);
    const max = individualMax || companyCapacity.effectiveMax;
    const handoverMax = individualHandoverMax || companyCapacity.effectiveHandoverMax;

    const incomingItems = handoverVehicles.filter((x) => x.temporaryCoordinatorId === c.id);
    const currentPermanentVehicles = vehicles.filter((v) => v.assignedCoordinatorId === c.id);
    const activeItems = incomingItems.filter((x) => x.status === 'TEMPORARILY_ASSIGNED');
    const pendingItems = incomingItems.filter((x) => x.status === 'PENDING');
    const outgoingItems = outgoing.filter((x) => x.sourceCoordinatorId === c.id);
    const outgoingActiveByVehicle = new Map();
    outgoingItems.forEach((handover) => handover.invites.forEach((invite) => invite.vehicles
      .filter((item) => item.status === 'TEMPORARILY_ASSIGNED')
      .forEach((item) => outgoingActiveByVehicle.set(item.vehicleId, { handover, invite }))));
    const assignedVehicles = currentPermanentVehicles.map((vehicle) => {
      const outgoingCover = outgoingActiveByVehicle.get(vehicle.id);
      return {
        ...vehicle,
        responsibilityStatus: outgoingCover ? 'TEMPORARILY_HANDED_OVER' : 'PERMANENT',
        temporaryRecipientCoordinatorId: outgoingCover?.invite?.recipientCoordinatorId || null,
        temporaryRecipientCoordinatorName: outgoingCover?.invite?.recipientCoordinatorId
          ? employeeMap.get(outgoingCover.invite.recipientCoordinatorId) || 'Transport Coordinator'
          : null,
        handoverEndDate: outgoingCover?.handover?.endDate || null,
      };
    });
    const assigned = assignedVehicles.length;
    const handoverAssigned = activeItems.length;
    const handoverPending = pendingItems.length;
    const handoverReserved = handoverAssigned + handoverPending;

    const decorateIncoming = (item) => ({
      ...item,
      vehicle: vehicleMap.get(item.vehicleId) || { id: item.vehicleId, registrationNumber: 'Unknown truck' },
      sourceCoordinatorName: employeeMap.get(item.originalCoordinatorId) || 'Transport Coordinator',
    });
    const groupedIncoming = (items) => {
      const groups = new Map();
      items.map(decorateIncoming).forEach((item) => {
        if (!groups.has(item.originalCoordinatorId)) groups.set(item.originalCoordinatorId, {
          sourceCoordinatorId: item.originalCoordinatorId,
          sourceCoordinatorName: item.sourceCoordinatorName,
          vehicles: [],
        });
        groups.get(item.originalCoordinatorId).vehicles.push(item);
      });
      return [...groups.values()].sort((a, b) => a.sourceCoordinatorName.localeCompare(b.sourceCoordinatorName));
    };
    const leave = leaves.find((x) => x.employeeId === c.id) || null;

    return {
      ...c,
      name: employeeMap.get(c.id),
      assigned,
      assignedVehicles,
      operationalAssigned: Math.max(0, assigned - outgoingActiveByVehicle.size) + handoverAssigned,
      remaining: Math.max(0, max - assigned),
      max,
      percentage: max ? Math.round((assigned / max) * 100) : 0,
      truckLimitSource: individualMax ? 'COORDINATOR' : companyCapacity.companyOverride ? 'COMPANY' : 'GLOBAL',
      individualMax,
      handoverAssigned,
      handoverPending,
      handoverReserved,
      handoverActiveVehicles: activeItems.map(decorateIncoming),
      handoverPendingVehicles: pendingItems.map(decorateIncoming),
      handoverActiveGroups: groupedIncoming(activeItems),
      handoverPendingGroups: groupedIncoming(pendingItems),
      handoverRemaining: Math.max(0, handoverMax - handoverReserved),
      handoverMax,
      handoverPercentage: handoverMax ? Math.round((handoverReserved / handoverMax) * 100) : 0,
      handoverLimitSource: individualHandoverMax ? 'COORDINATOR' : companyCapacity.companyHandoverOverride ? 'COMPANY' : 'GLOBAL',
      individualHandoverMax,
      approvedLeave: leave,
      outgoingHandover: outgoingItems[0] || null,
      outgoingHandovers: outgoingItems,
      capacityStatus: assigned >= max ? 'FULL' : assigned >= max * 0.85 ? 'NEAR_LIMIT' : 'AVAILABLE',
      handoverCapacityStatus: handoverReserved >= handoverMax ? 'FULL' : handoverReserved >= handoverMax * 0.85 ? 'NEAR_LIMIT' : 'AVAILABLE',
    };
  });
}

export default {
  getGlobalTcCapacity, getGlobalTcHandoverCapacity, getGlobalTcCapacities,
  setGlobalTcCapacity, setGlobalTcHandoverCapacity, setGlobalTcCapacities,
  getComplianceReviewEnabled, setComplianceReviewEnabled,
  getCompanyTcCapacity, getCoordinatorCapacity, setCoordinatorCapacity,
  coordinatorTruckCount, coordinatorHandoverCount,
  assertCoordinatorCapacity, assertCoordinatorHandoverCapacity, coordinatorCapacityRows,
};
