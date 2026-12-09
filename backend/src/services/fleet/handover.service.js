import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { assertCoordinatorHandoverCapacity } from './capacity.service.js';

const ACTIVE_TRIP_STATUSES = [
  'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION',
  'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED',
  'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY', 'SUSPENDED',
];
const ACTIVE_HANDOVER_STATUSES = ['INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE'];

const employeeName = (e) => [e?.firstName, e?.middleName, e?.lastName].filter(Boolean).join(' ') || 'Transport Coordinator';

async function loadCoordinator(id, companyId) {
  const coordinator = await prisma.employee.findFirst({
    where: { id, companyId, deletedAt: null, isActive: true, user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } } },
    select: { id: true, userId: true, firstName: true, middleName: true, lastName: true, employeeNo: true },
  });
  if (!coordinator) throw ApiError.badRequest('A selected Transport Coordinator is invalid for this company');
  return coordinator;
}

function validateDates(startDate, endDate) {
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw ApiError.badRequest('Valid startDate and endDate are required');
  if (end < start) throw ApiError.badRequest('Handover end date cannot be before the start date');
  return { start, end };
}

// Lock order for handover work: the handover row first, then its trucks in id order.
async function lockHandover(tx, handoverId) {
  await tx.$executeRaw`SELECT id FROM "FleetCoordinatorHandover" WHERE id = ${handoverId} FOR UPDATE`;
}

async function lockVehicles(tx, vehicleIds) {
  for (const id of [...new Set(vehicleIds)].sort()) {
    // eslint-disable-next-line no-await-in-loop
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${id} FOR UPDATE`;
  }
}

// The handover's status follows its invites; computed inside the transaction
// that holds the handover lock so concurrent answers cannot leave it stale.
async function refreshHandoverStatus(tx, handoverId) {
  const invites = await tx.fleetHandoverInvite.findMany({ where: { handoverId }, select: { status: true } });
  const accepted = invites.filter((x) => x.status === 'ACCEPTED').length;
  const pending = invites.filter((x) => x.status === 'PENDING').length;
  const status = accepted && !pending ? 'ACTIVE' : accepted ? 'PARTIALLY_ACCEPTED' : 'INVITED';
  await tx.fleetCoordinatorHandover.updateMany({ where: { id: handoverId, status: { in: ACTIVE_HANDOVER_STATUSES } }, data: { status } });
}

async function assertNoOverlappingVehicleHandovers({ companyId, vehicleIds, start, end, excludeInviteId = null }, db = prisma) {
  if (!vehicleIds?.length) return;
  const conflict = await db.fleetHandoverVehicle.findFirst({
    where: {
      vehicleId: { in: vehicleIds },
      status: { in: ['PENDING', 'TEMPORARILY_ASSIGNED'] },
      invite: {
        ...(excludeInviteId ? { id: { not: excludeInviteId } } : {}),
        status: { in: ['PENDING', 'ACCEPTED'] },
        handover: {
          companyId,
          status: { in: ACTIVE_HANDOVER_STATUSES },
          startDate: { lte: end },
          endDate: { gte: start },
        },
      },
    },
    select: {
      vehicleId: true,
      temporaryCoordinatorId: true,
      invite: { select: { handover: { select: { startDate: true, endDate: true } } } },
    },
  });
  if (!conflict) return;
  const vehicle = await db.vehicle.findUnique({ where: { id: conflict.vehicleId }, select: { registrationNumber: true } });
  throw ApiError.conflict(
    `${vehicle?.registrationNumber || 'This truck'} already has a pending or active handover that overlaps the selected dates. Restore, cancel or choose a non-overlapping period first.`,
  );
}

export async function createHandover({ companyId, sourceCoordinatorId, reasonType = 'OTHER', reason, startDate, endDate, leaveRequestId = null, invites = [], actorId, managerInitiated = false }) {
  if (!companyId || !sourceCoordinatorId) throw ApiError.badRequest('companyId and sourceCoordinatorId are required');
  const { start, end } = validateDates(startDate, endDate);
  const source = await loadCoordinator(sourceCoordinatorId, companyId);
  const existing = leaveRequestId ? await prisma.fleetCoordinatorHandover.findFirst({ where: { leaveRequestId } }) : null;
  if (existing) return existing;

  // Merge duplicate recipient rows before checking capacity. One truck can occur
  // in only one invite for the same handover.
  const inviteMap = new Map();
  (Array.isArray(invites) ? invites : []).forEach((invite) => {
    const recipientCoordinatorId = invite?.recipientCoordinatorId;
    const vehicleIds = (invite?.vehicleIds || []).filter(Boolean);
    if (!recipientCoordinatorId || !vehicleIds.length) return;
    if (!inviteMap.has(recipientCoordinatorId)) {
      inviteMap.set(recipientCoordinatorId, { recipientCoordinatorId, vehicleIds: new Set(), message: invite.message || null });
    }
    const target = inviteMap.get(recipientCoordinatorId);
    vehicleIds.forEach((vehicleId) => target.vehicleIds.add(vehicleId));
    if (!target.message && invite.message) target.message = invite.message;
  });
  const cleanInvites = [...inviteMap.values()].map((invite) => ({
    recipientCoordinatorId: invite.recipientCoordinatorId,
    vehicleIds: [...invite.vehicleIds],
    message: invite.message,
  }));

  const allVehicleIds = cleanInvites.flatMap((i) => i.vehicleIds);
  if (new Set(allVehicleIds).size !== allVehicleIds.length) throw ApiError.badRequest('A truck may only be included in one handover invite');

  const sourceVehicles = allVehicleIds.length ? await prisma.vehicle.findMany({
    where: { id: { in: allVehicleIds }, companyId, assignedCoordinatorId: sourceCoordinatorId, deletedAt: null, isActive: true },
    select: { id: true, registrationNumber: true },
  }) : [];
  if (sourceVehicles.length !== allVehicleIds.length) {
    throw ApiError.badRequest('Every selected truck must be permanently assigned to the source Transport Coordinator');
  }

  // A truck temporarily received from another TC cannot be passed on again, and
  // one permanent truck cannot have overlapping temporary cover assignments.
  if (allVehicleIds.length) {
    const incomingTemporary = await prisma.fleetHandoverVehicle.count({
      where: {
        vehicleId: { in: allVehicleIds }, temporaryCoordinatorId: sourceCoordinatorId,
        status: 'TEMPORARILY_ASSIGNED', invite: { status: 'ACCEPTED', handover: { companyId, status: { in: ACTIVE_HANDOVER_STATUSES }, endDate: { gte: new Date() } } },
      },
    });
    if (incomingTemporary) throw ApiError.badRequest('A temporarily received truck cannot be handed over again. Only the permanent TC may create the next handover.');
    await assertNoOverlappingVehicleHandovers({ companyId, vehicleIds: allVehicleIds, start, end });
  }

  const recipients = [];
  for (const invite of cleanInvites) {
    // eslint-disable-next-line no-await-in-loop
    const recipient = await loadCoordinator(invite.recipientCoordinatorId, companyId);
    if (recipient.id === source.id) throw ApiError.badRequest('A Transport Coordinator cannot hand over trucks to themselves');
    // Pending invitations reserve temporary capacity immediately.
    // eslint-disable-next-line no-await-in-loop
    await assertCoordinatorHandoverCapacity({ companyId, coordinatorId: recipient.id, additional: invite.vehicleIds.length });
    recipients.push(recipient);
  }

  const handover = await prisma.$transaction(async (tx) => {
    // Lock the trucks (id order) and re-check overlaps: two handovers of the
    // same truck at once cannot both pass the check above.
    await lockVehicles(tx, allVehicleIds);
    await assertNoOverlappingVehicleHandovers({ companyId, vehicleIds: allVehicleIds, start, end }, tx);
    // Then the receiving TCs (Employee, last in the lock order, id order) and
    // re-count their capacity: two handovers to the same TC can't both fit.
    for (const id of [...new Set(cleanInvites.map((i) => i.recipientCoordinatorId))].sort()) {
      // eslint-disable-next-line no-await-in-loop
      await tx.$executeRaw`SELECT id FROM "Employee" WHERE id = ${id} FOR UPDATE`;
    }
    for (const invite of cleanInvites) {
      // eslint-disable-next-line no-await-in-loop
      await assertCoordinatorHandoverCapacity({ companyId, coordinatorId: invite.recipientCoordinatorId, additional: invite.vehicleIds.length }, tx);
    }
    return tx.fleetCoordinatorHandover.create({
      data: {
        companyId, sourceCoordinatorId, reasonType, reason: reason || null, leaveRequestId,
        startDate: start, endDate: end, managerInitiated, createdById: actorId || null,
        status: cleanInvites.length ? 'INVITED' : 'DRAFT',
        invites: {
          create: cleanInvites.map((invite) => ({
            recipientCoordinatorId: invite.recipientCoordinatorId,
            message: invite.message,
            vehicles: {
              create: invite.vehicleIds.map((vehicleId) => ({
                vehicleId,
                originalCoordinatorId: sourceCoordinatorId,
                temporaryCoordinatorId: invite.recipientCoordinatorId,
              })),
            },
          })),
        },
      },
      include: { invites: { include: { vehicles: true } } },
    });
  }, { timeout: 15000, maxWait: 10000 });

  await Promise.all(recipients.map((recipient) => recipient.userId ? notify({
    userId: recipient.userId,
    type: 'FLEET',
    title: 'Fleet handover invitation',
    message: `${employeeName(source)} invited you to temporarily cover assigned trucks from ${start.toLocaleDateString()} to ${end.toLocaleDateString()}.`,
    link: '/fleet/my-fleet?handover=1',
    email: true,
  }) : null));

  return handover;
}

export async function acceptInvite({ inviteId, recipientEmployeeId, actorId, responseNote }) {
  const invite = await prisma.fleetHandoverInvite.findUnique({
    where: { id: inviteId },
    include: { handover: true, vehicles: true },
  });
  if (!invite) throw ApiError.notFound('Handover invitation not found');
  if (invite.recipientCoordinatorId !== recipientEmployeeId) throw ApiError.forbidden('This handover invitation belongs to another Transport Coordinator');
  if (invite.status !== 'PENDING') throw ApiError.badRequest('This invitation has already been responded to');
  if (invite.handover.endDate < new Date()) throw ApiError.badRequest('This handover invitation has expired');

  await assertCoordinatorHandoverCapacity({
    companyId: invite.handover.companyId,
    coordinatorId: invite.recipientCoordinatorId,
    additional: invite.vehicles.length,
    excludeInviteId: invite.id,
  });
  await assertNoOverlappingVehicleHandovers({
    companyId: invite.handover.companyId,
    vehicleIds: invite.vehicles.map((v) => v.vehicleId),
    start: invite.handover.startDate,
    end: invite.handover.endDate,
    excludeInviteId: invite.id,
  });

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // Handover, then trucks. Answer the invite only while it is still pending.
    await lockHandover(tx, invite.handoverId);
    await lockVehicles(tx, invite.vehicles.map((v) => v.vehicleId));
    await tx.$executeRaw`SELECT id FROM "Employee" WHERE id = ${invite.recipientCoordinatorId} FOR UPDATE`;
    await assertCoordinatorHandoverCapacity({
      companyId: invite.handover.companyId,
      coordinatorId: invite.recipientCoordinatorId,
      additional: invite.vehicles.length,
      excludeInviteId: invite.id,
    }, tx);
    const handoverNow = await tx.fleetCoordinatorHandover.findUnique({ where: { id: invite.handoverId }, select: { status: true } });
    if (!handoverNow || !ACTIVE_HANDOVER_STATUSES.includes(handoverNow.status)) throw ApiError.conflict('This handover has ended or was cancelled');
    const answered = await tx.fleetHandoverInvite.updateMany({ where: { id: invite.id, status: 'PENDING' }, data: { status: 'ACCEPTED', respondedAt: now, responseNote: responseNote || null } });
    if (answered.count !== 1) throw ApiError.conflict('This invitation has already been responded to');
    await assertNoOverlappingVehicleHandovers({
      companyId: invite.handover.companyId,
      vehicleIds: invite.vehicles.map((v) => v.vehicleId),
      start: invite.handover.startDate,
      end: invite.handover.endDate,
      excludeInviteId: invite.id,
    }, tx);
    // Parallel, not a sequential for-await loop: each round trip to Supabase
    // adds latency, and a multi-truck handover run serially could exceed
    // Prisma's interactive-transaction timeout — the engine then closes the
    // transaction while this code is still mid-loop, surfacing as "refers to
    // an old closed transaction" on the next query. Independent per-vehicle
    // reads/writes are safe to issue concurrently on the same tx client.
    await Promise.all(invite.vehicles.map(async (item) => {
      const vehicle = await tx.vehicle.findFirst({ where: { id: item.vehicleId, companyId: invite.handover.companyId, deletedAt: null, isActive: true } });
      if (!vehicle) throw ApiError.notFound('One of the handover trucks no longer exists');
      if (vehicle.assignedCoordinatorId !== item.originalCoordinatorId) {
        throw ApiError.conflict(`${vehicle.registrationNumber} is no longer permanently assigned to the source coordinator`);
      }

      // V14 rule: accepting a handover NEVER changes permanent ownership on
      // Vehicle or DriverProfile. Temporary operational responsibility exists
      // only in FleetHandoverVehicle and is resolved dynamically by Fleet APIs.
      await tx.fleetHandoverVehicle.update({ where: { id: item.id }, data: { status: 'TEMPORARILY_ASSIGNED', assignedAt: now } });
    }));
    await refreshHandoverStatus(tx, invite.handoverId);
  }, { timeout: 15000, maxWait: 10000 });

  const [source, recipient] = await Promise.all([
    prisma.employee.findUnique({ where: { id: invite.handover.sourceCoordinatorId }, select: { userId: true, firstName: true, lastName: true } }),
    prisma.employee.findUnique({ where: { id: invite.recipientCoordinatorId }, select: { firstName: true, lastName: true } }),
  ]);
  if (source?.userId) await notify({
    userId: source.userId, type: 'FLEET', title: 'Fleet handover accepted',
    message: `${recipient ? `${recipient.firstName} ${recipient.lastName}` : 'The receiving TC'} accepted temporary cover for ${invite.vehicles.length} truck(s). Permanent ownership does not change; during the accepted cover period the trucks move out of your active desk and into the receiving TC's operational desk.`,
    link: '/fleet/my-fleet?handover=1',
  });

  const handedVehicles = await prisma.vehicle.findMany({
    where: { id: { in: invite.vehicles.map((x) => x.vehicleId) } },
    select: { registrationNumber: true, assignedDriverId: true },
  });
  const handedDriverIds = handedVehicles.map((x) => x.assignedDriverId).filter(Boolean);
  if (handedDriverIds.length) {
    const handedDrivers = await prisma.driverProfile.findMany({ where: { id: { in: handedDriverIds } }, select: { employeeId: true } });
    const handedEmployees = await prisma.employee.findMany({ where: { id: { in: handedDrivers.map((x) => x.employeeId).filter(Boolean) } }, select: { userId: true } });
    await Promise.all(handedEmployees.filter((x) => x.userId).map((x) => notify({
      userId: x.userId, type: 'FLEET', title: 'Temporary Transport Coordinator cover',
      message: 'Your truck is temporarily covered by another Transport Coordinator. Your permanent TC assignment has not changed.', link: '/fleet/driver',
    })));
  }
  return prisma.fleetHandoverInvite.findUnique({ where: { id: invite.id }, include: { handover: true, vehicles: true } });
}

export async function declineInvite({ inviteId, recipientEmployeeId, responseNote }) {
  const invite = await prisma.fleetHandoverInvite.findUnique({ where: { id: inviteId }, include: { handover: true, vehicles: true } });
  if (!invite) throw ApiError.notFound('Handover invitation not found');
  if (invite.recipientCoordinatorId !== recipientEmployeeId) throw ApiError.forbidden('This handover invitation belongs to another Transport Coordinator');
  if (invite.status !== 'PENDING') throw ApiError.badRequest('This invitation has already been responded to');
  await prisma.$transaction(async (tx) => {
    await lockHandover(tx, invite.handoverId);
    const answered = await tx.fleetHandoverInvite.updateMany({ where: { id: invite.id, status: 'PENDING' }, data: { status: 'DECLINED', respondedAt: new Date(), responseNote: responseNote || null } });
    if (answered.count !== 1) throw ApiError.conflict('This invitation has already been responded to');
    await tx.fleetHandoverVehicle.updateMany({ where: { inviteId: invite.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    await refreshHandoverStatus(tx, invite.handoverId);
  });
  const source = await prisma.employee.findUnique({ where: { id: invite.handover.sourceCoordinatorId }, select: { userId: true } });
  if (source?.userId) await notify({ userId: source.userId, type: 'FLEET', title: 'Fleet handover declined', message: 'A Transport Coordinator declined your handover invitation.', link: '/fleet/my-fleet?handover=1' });
  return { id: invite.id, status: 'DECLINED' };
}

export async function restoreHandover(handoverId, actorId = null) {
  const handover = await prisma.fleetCoordinatorHandover.findUnique({
    where: { id: handoverId },
    include: { invites: { include: { vehicles: true } } },
  });
  if (!handover) throw ApiError.notFound('Handover not found');
  if (['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(handover.status)) return handover;
  const now = new Date();
  // Lock the handover and work from its current invites: an invite accepted
  // a moment ago is restored too, and a second restore does nothing.
  const items = await prisma.$transaction(async (tx) => {
    await lockHandover(tx, handover.id);
    const fresh = await tx.fleetCoordinatorHandover.findUnique({
      where: { id: handover.id },
      include: { invites: { include: { vehicles: true } } },
    });
    if (!fresh || ['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(fresh.status)) return null;
    const items = fresh.invites.flatMap((i) => i.vehicles).filter((v) => v.status === 'TEMPORARILY_ASSIGNED');
    // See acceptInvite: parallelize per-item work instead of a sequential
    // for-await loop so a multi-truck restore can't exceed Prisma's
    // interactive-transaction timeout and get closed mid-loop.
    await Promise.all(items.map(async (item) => {
      // V14 keeps Vehicle/Driver permanent fields untouched. Only trips created
      // during temporary cover may carry the temporary TC, so restore those.
      await tx.trip.updateMany({
        where: { vehicleId: item.vehicleId, coordinatorId: item.temporaryCoordinatorId, status: { in: ACTIVE_TRIP_STATUSES }, deletedAt: null },
        data: { coordinatorId: item.originalCoordinatorId, updatedById: actorId },
      });
      await tx.fleetHandoverVehicle.update({ where: { id: item.id }, data: { status: 'RESTORED', restoredAt: now } });
    }));
    await tx.fleetCoordinatorHandover.update({ where: { id: handover.id }, data: { status: 'COMPLETED', completedAt: now, completedById: actorId } });
    return items;
  }, { timeout: 15000, maxWait: 10000 });
  if (!items) return prisma.fleetCoordinatorHandover.findUnique({ where: { id: handover.id }, include: { invites: { include: { vehicles: true } } } });
  const affectedVehicles = items.length ? await prisma.vehicle.findMany({ where: { id: { in: items.map((x) => x.vehicleId) } }, select: { id: true, assignedDriverId: true } }) : [];
  const affectedDriverIds = affectedVehicles.map((x) => x.assignedDriverId).filter(Boolean);
  if (affectedDriverIds.length) {
    const affectedDrivers = await prisma.driverProfile.findMany({ where: { id: { in: affectedDriverIds } }, select: { employeeId: true } });
    const affectedEmployees = await prisma.employee.findMany({ where: { id: { in: affectedDrivers.map((x) => x.employeeId).filter(Boolean) } }, select: { userId: true } });
    await Promise.all(affectedEmployees.filter((x) => x.userId).map((x) => notify({
      userId: x.userId, type: 'FLEET', title: 'Temporary TC cover ended',
      message: 'The Fleet handover has ended. Operational responsibility is back with the permanent Transport Coordinator.', link: '/fleet/driver',
    })));
  }
  return prisma.fleetCoordinatorHandover.findUnique({ where: { id: handover.id }, include: { invites: { include: { vehicles: true } } } });
}

export async function processExpiredHandovers() {
  const due = await prisma.fleetCoordinatorHandover.findMany({
    where: { endDate: { lt: new Date() }, status: { in: ['INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE'] } },
    select: { id: true },
  });
  for (const h of due) {
    // eslint-disable-next-line no-await-in-loop
    await restoreHandover(h.id, null);
  }
  return due.length;
}

export async function createLeaveHandoverDraft(_leaveRequestId, _actorId = null) {
  return null;
}

export default {
  createHandover, acceptInvite, declineInvite, restoreHandover,
  processExpiredHandovers, createLeaveHandoverDraft,
};
