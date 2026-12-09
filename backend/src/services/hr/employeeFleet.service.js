import prisma from '../../config/prisma.js';

/**
 * Read-only Fleet view of employees: driver code, status, current truck and
 * trailer, coordinator and licence state. HR shows it; Fleet and Compliance
 * own it, so nothing here writes or copies Fleet data.
 *
 * Query count is fixed (at most 5) whatever the number of employees, so the
 * employee list can call it for a whole page.
 */

export const LICENCE_WARNING_DAYS = 30;

export function licenceStatus(expiry, now = new Date()) {
  if (!expiry) return 'MISSING';
  const ms = new Date(expiry).getTime() - now.getTime();
  if (ms < 0) return 'EXPIRED';
  if (ms <= LICENCE_WARNING_DAYS * 86_400_000) return 'EXPIRING';
  return 'VALID';
}

const fullName = (e) => (e ? [e.firstName, e.lastName].filter(Boolean).join(' ') : null);

/** @returns {Promise<Map<string, object>>} employeeId → fleet summary (drivers only). */
export async function fleetSummaries(employeeIds, now = new Date()) {
  const ids = [...new Set((employeeIds || []).filter(Boolean))];
  if (!ids.length) return new Map();

  const profiles = await prisma.driverProfile.findMany({
    where: { employeeId: { in: ids }, deletedAt: null },
    select: {
      id: true, employeeId: true, driverCode: true, opStatus: true, category: true, isActive: true,
      licenceNumber: true, licenceClass: true, licenceExpiry: true,
      assignedVehicleId: true, assignedCoordinatorId: true,
    },
  });
  if (!profiles.length) return new Map();

  const profileIds = profiles.map((p) => p.id);
  const fallbackVehicleIds = profiles.map((p) => p.assignedVehicleId).filter(Boolean);
  const coordinatorIds = [...new Set(profiles.map((p) => p.assignedCoordinatorId).filter(Boolean))];

  const [vehicles, coordinators] = await Promise.all([
    prisma.vehicle.findMany({
      where: { deletedAt: null, OR: [{ assignedDriverId: { in: profileIds } }, { id: { in: fallbackVehicleIds } }] },
      select: { id: true, registrationNumber: true, status: true, assignedDriverId: true },
    }),
    coordinatorIds.length
      ? prisma.employee.findMany({ where: { id: { in: coordinatorIds } }, select: { id: true, firstName: true, lastName: true } })
      : [],
  ]);

  // The truck's own assignment wins; the driver's assignedVehicleId is the fallback.
  const byDriver = new Map(vehicles.filter((v) => v.assignedDriverId).map((v) => [v.assignedDriverId, v]));
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const truckFor = (p) => byDriver.get(p.id) || (p.assignedVehicleId ? byId.get(p.assignedVehicleId) : null) || null;

  const truckIds = [...new Set(profiles.map(truckFor).filter(Boolean).map((v) => v.id))];
  const trailers = truckIds.length
    ? await prisma.trailer.findMany({
      where: { assignedVehicleId: { in: truckIds }, deletedAt: null },
      select: { id: true, registrationNumber: true, assignedVehicleId: true },
    })
    : [];
  const trailerByTruck = new Map(trailers.map((t) => [t.assignedVehicleId, t]));
  const coordinatorById = new Map(coordinators.map((c) => [c.id, c]));

  const out = new Map();
  for (const p of profiles) {
    const truck = truckFor(p);
    const trailer = truck ? trailerByTruck.get(truck.id) : null;
    const coordinator = coordinatorById.get(p.assignedCoordinatorId);
    out.set(p.employeeId, {
      driverProfileId: p.id,
      driverCode: p.driverCode,
      opStatus: p.opStatus,
      category: p.category,
      isActive: p.isActive,
      truck: truck ? { id: truck.id, registrationNumber: truck.registrationNumber, status: truck.status } : null,
      trailer: trailer ? { id: trailer.id, registrationNumber: trailer.registrationNumber } : null,
      coordinator: coordinator ? { id: coordinator.id, name: fullName(coordinator) } : null,
      licence: {
        number: p.licenceNumber,
        class: p.licenceClass,
        expiry: p.licenceExpiry,
        status: licenceStatus(p.licenceExpiry, now),
      },
    });
  }
  return out;
}

export async function fleetSummary(employeeId, now = new Date()) {
  return (await fleetSummaries([employeeId], now)).get(employeeId) || null;
}
