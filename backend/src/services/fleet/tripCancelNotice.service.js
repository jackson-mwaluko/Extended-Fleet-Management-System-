import prisma from '../../config/prisma.js';
import { notify } from '../notification.service.js';

// Trip events everyone in the Fleet loop hears about — in the web app, the live
// notification stream and as a phone push: the driver, the truck's TC (and any
// temporary handover TC), and the Transport / Operations / General Managers of
// that company. The person who acted is skipped.

const MANAGER_ROLES = ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER'];
const ROLE_LABEL = { TRANSPORT_COORDINATOR: 'TC', TRANSPORT_MANAGER: 'TM', OPERATIONS_MANAGER: 'OM', GENERAL_MANAGER: 'GM', SUPER_ADMIN: 'Admin' };

const userIdOfEmployee = async (employeeId) => (employeeId
  ? (await prisma.employee.findUnique({ where: { id: employeeId }, select: { userId: true } }).catch(() => null))?.userId || null
  : null);

/** Driver, TC(s) and Fleet managers for a trip, plus the labels used in messages. */
async function fleetLoop(trip) {
  const [vehicle, driver, handovers] = await Promise.all([
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { registrationNumber: true, assignedCoordinatorId: true } }) : null,
    trip.driverId ? prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { employeeId: true } }) : null,
    trip.vehicleId ? prisma.fleetHandoverVehicle.findMany({ where: { vehicleId: trip.vehicleId, restoredAt: null, status: 'TEMPORARILY_ASSIGNED' }, select: { temporaryCoordinatorId: true } }).catch(() => []) : [],
  ]);
  const [driverUserId, tcUserIds, managers, client] = await Promise.all([
    userIdOfEmployee(driver?.employeeId),
    Promise.all([vehicle?.assignedCoordinatorId, trip.coordinatorId, ...handovers.map((h) => h.temporaryCoordinatorId)].filter(Boolean).map(userIdOfEmployee)),
    prisma.user.findMany({
      where: { isActive: true, role: { in: MANAGER_ROLES }, OR: [{ companyId: trip.companyId }, { allCompanies: true }, { companies: { some: { id: trip.companyId } } }] },
      select: { id: true },
    }).catch(() => []),
    trip.clientId ? prisma.client.findUnique({ where: { id: trip.clientId }, select: { name: true } }).catch(() => null) : null,
  ]);
  return {
    driverUserId, tcUserIds: tcUserIds.filter(Boolean), managerIds: managers.map((m) => m.id),
    ref: trip.number || trip.shipmentNumber || 'Trip',
    truck: vehicle?.registrationNumber || null,
    route: [trip.origin || trip.loadingPoint, trip.destination || trip.offloadingPoint].filter(Boolean).join(' → '),
    client: client?.name || null,
  };
}

const actorLabel = (actor) => `${[actor?.firstName, actor?.lastName].filter(Boolean).join(' ') || 'Fleet'}${ROLE_LABEL[actor?.role] ? ` (${ROLE_LABEL[actor.role]})` : ''}`;

async function sendToLoop(loop, actor, { title, message, link, driver = {}, tc = {}, manager = {} }) {
  const done = new Set();
  const once = (userId, extra) => {
    if (!userId || userId === actor?.id || done.has(userId)) return null;
    done.add(userId);
    return notify({ userId, type: 'FLEET', title, message, link, ...extra }).catch(() => {});
  };
  await Promise.all([
    once(loop.driverUserId, driver),
    ...loop.tcUserIds.map((id) => once(id, tc)),
    ...loop.managerIds.map((id) => once(id, manager)),
  ]);
}

export async function notifyTripCancelled(tripOrId, actor, reason) {
  try {
    const trip = typeof tripOrId === 'string' ? await prisma.trip.findUnique({ where: { id: tripOrId } }) : tripOrId;
    if (!trip) return;
    const loop = await fleetLoop(trip);
    const why = String(reason || trip.cancellationReason || '').trim();
    await sendToLoop(loop, actor, {
      title: `Trip cancelled · ${loop.ref}${loop.truck ? ` · ${loop.truck}` : ''}`,
      message: `${loop.route ? `${loop.route}. ` : ''}Cancelled by ${actorLabel(actor)}${why ? `: ${why.slice(0, 160)}` : ''}`,
      link: `/fleet/trips/${trip.id}/updates`,
      // The driver must stop: this needs their attention.
      driver: { severity: 'ACTION_REQUIRED', requiresAcknowledgement: true, link: '/fleet/driver' },
      tc: { severity: 'ACTION_REQUIRED' },
      manager: { severity: 'INFO' },
    });
  } catch (err) {
    console.error('[fleet] trip cancel notification failed', err?.message);
  }
}

/** A truck (with its trailer and driver) was put on a trip. */
export async function notifyTripAllocated(tripOrId, actor) {
  try {
    const trip = typeof tripOrId === 'string' ? await prisma.trip.findUnique({ where: { id: tripOrId } }) : tripOrId;
    if (!trip?.vehicleId) return;
    const loop = await fleetLoop(trip);
    const details = [loop.route, loop.client ? `Client: ${loop.client}` : null].filter(Boolean).join(' · ');
    await sendToLoop(loop, actor, {
      title: `Truck allocated · ${loop.truck || 'Truck'} → ${loop.ref}`,
      message: `${details ? `${details}. ` : ''}Allocated by ${actorLabel(actor)}.`,
      link: `/fleet/trips/${trip.id}/updates`,
      driver: { severity: 'ACTION_REQUIRED', link: '/fleet/driver', title: `New trip for you · ${loop.ref}` },
      tc: { severity: 'INFO' },
      manager: { severity: 'INFO' },
    });
  } catch (err) {
    console.error('[fleet] trip allocation notification failed', err?.message);
  }
}

export default { notifyTripCancelled, notifyTripAllocated };
