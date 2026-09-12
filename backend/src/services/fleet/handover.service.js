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

async function assertNoOverlappingVehicleHandovers({ companyId, vehicleIds, start, end, excludeInviteId = null }) {
  if (!vehicleIds?.length) return;
  const conflict = await prisma.fleetHandoverVehicle.findFirst({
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
  const vehicle = await prisma.vehicle.findUnique({ where: { id: conflict.vehicleId }, select: { registrationNumber: true } });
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

  const handover = await prisma.fleetCoordinatorHandover.create({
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
    for (const item of invite.vehicles) {
      // eslint-disable-next-line no-await-in-loop
      const vehicle = await tx.vehicle.findFirst({ where: { id: item.vehicleId, companyId: invite.handover.companyId, deletedAt: null, isActive: true } });
      if (!vehicle) throw ApiError.notFound('One of the handover trucks no longer exists');
      if (vehicle.assignedCoordinatorId !== item.originalCoordinatorId) {
        throw ApiError.conflict(`${vehicle.registrationNumber} is no longer permanently assigned to the source coordinator`);
      }

      // V14 rule: accepting a handover NEVER changes permanent ownership on
      // Vehicle or DriverProfile. Temporary operational responsibility exists
      // only in FleetHandoverVehicle and is resolved dynamically by Fleet APIs.
      // eslint-disable-next-line no-await-in-loop
      await tx.fleetHandoverVehicle.update({ where: { id: item.id }, data: { status: 'TEMPORARILY_ASSIGNED', assignedAt: now } });
    }
    await tx.fleetHandoverInvite.update({ where: { id: invite.id }, data: { status: 'ACCEPTED', respondedAt: now, responseNote: responseNote || null } });
  });

  const invites = await prisma.fleetHandoverInvite.findMany({ where: { handoverId: invite.handoverId }, select: { status: true } });
  const accepted = invites.filter((x) => x.status === 'ACCEPTED').length;
  const pending = invites.filter((x) => x.status === 'PENDING').length;
  const status = accepted && !pending ? 'ACTIVE' : accepted ? 'PARTIALLY_ACCEPTED' : 'INVITED';
  await prisma.fleetCoordinatorHandover.update({ where: { id: invite.handoverId }, data: { status } });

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
  await prisma.$transaction([
    prisma.fleetHandoverInvite.update({ where: { id: invite.id }, data: { status: 'DECLINED', respondedAt: new Date(), responseNote: responseNote || null } }),
    prisma.fleetHandoverVehicle.updateMany({ where: { inviteId: invite.id, status: 'PENDING' }, data: { status: 'CANCELLED' } }),
  ]);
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
  const items = handover.invites.flatMap((i) => i.vehicles).filter((v) => v.status === 'TEMPORARILY_ASSIGNED');
  const now = new Date();
  const affectedVehicles = items.length ? await prisma.vehicle.findMany({ where: { id: { in: items.map((x) => x.vehicleId) } }, select: { id: true, assignedDriverId: true } }) : [];
  await prisma.$transaction(async (tx) => {
    for (const item of items) {
      // V14 keeps Vehicle/Driver permanent fields untouched. Only trips created
      // during temporary cover may carry the temporary TC, so restore those.
      // eslint-disable-next-line no-await-in-loop
      await tx.trip.updateMany({
        where: { vehicleId: item.vehicleId, coordinatorId: item.temporaryCoordinatorId, status: { in: ACTIVE_TRIP_STATUSES }, deletedAt: null },
        data: { coordinatorId: item.originalCoordinatorId, updatedById: actorId },
      });
      // eslint-disable-next-line no-await-in-loop
      await tx.fleetHandoverVehicle.update({ where: { id: item.id }, data: { status: 'RESTORED', restoredAt: now } });
    }
    await tx.fleetCoordinatorHandover.update({ where: { id: handover.id }, data: { status: 'COMPLETED', completedAt: now, completedById: actorId } });
  });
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

export async function createLeaveHandoverDraft(leaveRequestId, actorId = null) {
  const leave = await prisma.leaveRequest.findUnique({
    where: { id: leaveRequestId },
    include: { employee: { include: { user: { select: { role: true, isActive: true } } } }, actingEmployee: { include: { user: { select: { role: true, isActive: true } } } } },
  });
  if (!leave || leave.status !== 'APPROVED' || leave.employee?.user?.role !== 'TRANSPORT_COORDINATOR') return null;
  const existing = await prisma.fleetCoordinatorHandover.findFirst({ where: { leaveRequestId } });
  if (existing) return existing;
  const vehicles = await prisma.vehicle.findMany({
    where: { companyId: leave.companyId, assignedCoordinatorId: leave.employeeId, deletedAt: null, isActive: true },
    select: { id: true },
  });
  if (!vehicles.length) return null;
  const validActing = leave.actingEmployee?.user?.isActive && leave.actingEmployee.user.role === 'TRANSPORT_COORDINATOR';
  const invites = validActing ? [{ recipientCoordinatorId: leave.actingEmployeeId, vehicleIds: vehicles.map((v) => v.id), message: `Approved leave cover for ${leave.number || leave.id}` }] : [];
  const handover = await createHandover({
    companyId: leave.companyId,
    sourceCoordinatorId: leave.employeeId,
    reasonType: 'LEAVE',
    reason: `Automatically created from approved leave ${leave.number || leave.id}`,
    startDate: leave.startDate,
    endDate: leave.endDate,
    leaveRequestId: leave.id,
    invites,
    actorId,
    managerInitiated: true,
  });
  if (!validActing && leave.employee.userId) {
    await notify({
      userId: leave.employee.userId, type: 'FLEET', title: 'Truck handover required before leave',
      message: `Your leave is approved. Please distribute your ${vehicles.length} assigned truck(s) to other Transport Coordinators before ${new Date(leave.startDate).toLocaleDateString()}.`,
      link: '/fleet/my-fleet?handover=1', email: true,
    });
  }
  return handover;
}

export default {
  createHandover, acceptInvite, declineInvite, restoreHandover,
  processExpiredHandovers, createLeaveHandoverDraft,
};
