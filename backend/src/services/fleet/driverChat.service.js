import prisma from '../../config/prisma.js';

// Same list My Fleet uses, so existing TC threads keep resolving the same way.
const ACTIVE_TRIP_STATUSES = [
  'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION',
  'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED',
  'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY', 'SUSPENDED',
];

function driverName(driver, employee) {
  return driver?.operationalName
    || (employee ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ') : null)
    || driver?.externalName
    || 'Driver';
}

// The one conversation between a driver and their coordinator. While the
// truck is on a trip the thread is tied to that trip, so a new trip starts a
// fresh conversation; both the TC (My Fleet) and the driver (mobile) open
// threads through here so they always land in the same one.
export async function findOrCreateDriverThread({ driver, driverUserId, coordinatorUserId, createdById }) {
  const [driverEmployee, vehicle, trip] = await Promise.all([
    driver.employeeId ? prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { firstName: true, middleName: true, lastName: true } }) : null,
    driver.assignedVehicleId ? prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: { registrationNumber: true } }) : null,
    driver.assignedVehicleId
      ? prisma.trip.findFirst({ where: { vehicleId: driver.assignedVehicleId, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } }, orderBy: { updatedAt: 'desc' }, select: { id: true, number: true } })
      : null,
  ]);
  const participantIds = [coordinatorUserId, driverUserId];
  // Find-or-create under the two participants' user row locks (id order): the
  // TC and the driver opening the chat at once land in one thread.
  return prisma.$transaction(async (tx) => {
    for (const id of [...new Set(participantIds.filter(Boolean))].sort()) {
      // eslint-disable-next-line no-await-in-loop
      await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
    }
    const candidates = await tx.messageThread.findMany({
      where: { companyId: driver.companyId, ...(trip?.id ? { tripId: trip.id } : {}) },
      orderBy: { lastMessageAt: 'desc' },
      take: 100,
    });
    const existing = candidates.find((t) => {
      const parts = Array.isArray(t.participants) ? t.participants : [];
      return participantIds.every((id) => parts.includes(id));
    });
    if (existing) return existing;
    return tx.messageThread.create({ data: {
      companyId: driver.companyId,
      scope: trip ? 'TRIP' : 'GENERAL',
      subject: `${vehicle?.registrationNumber || 'Truck'} · ${driverName(driver, driverEmployee)}${trip?.number ? ` · ${trip.number}` : ''}`,
      tripId: trip?.id || null,
      participants: participantIds,
      createdById,
      lastMessageAt: new Date(),
    } });
  });
}

export default { findOrCreateDriverThread };
