import prisma from '../../config/prisma.js';

const driverName = (profile, employee) => profile?.operationalName
  || [employee?.firstName, employee?.middleName, employee?.lastName].filter(Boolean).join(' ')
  || profile?.externalName
  || null;

const driverPhone = (profile, employee) => profile?.operationalPhone || employee?.personalPhone || profile?.externalPhone || null;

/**
 * Adds a compact Fleet identity to ServiceReport rows without changing the
 * report itself. Historical trip trailer/driver links take priority over the
 * vehicle's current assignments so old reports continue to show the correct set.
 */
export async function enrichReportsWithFleetContext(rows = []) {
  if (!rows.length) return rows;

  const tripIds = [...new Set(rows.map((r) => r.relatedTripId).filter(Boolean))];
  const reportVehicleIds = [...new Set(rows.map((r) => r.relatedVehicleId).filter(Boolean))];
  const reportDriverIds = [...new Set(rows.map((r) => r.relatedDriverId).filter(Boolean))];

  const trips = tripIds.length ? await prisma.trip.findMany({
    where: { id: { in: tripIds } },
    select: {
      id: true, number: true, vehicleId: true, trailerId: true, driverId: true,
      origin: true, destination: true, status: true, loadedTonnes: true, offloadedTonnes: true,
    },
  }) : [];
  const tripMap = new Map(trips.map((t) => [t.id, t]));

  const vehicleIds = [...new Set([
    ...reportVehicleIds,
    ...trips.map((t) => t.vehicleId).filter(Boolean),
  ])];
  const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({
    where: { id: { in: vehicleIds } },
    select: { id: true, registrationNumber: true, make: true, model: true },
  }) : [];
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));

  const assignments = vehicleIds.length ? await prisma.vehicleTrailerAssignment.findMany({
    where: { vehicleId: { in: vehicleIds }, unassignedAt: null },
    orderBy: { assignedAt: 'desc' },
    select: { vehicleId: true, trailerId: true, assignedAt: true },
  }) : [];
  const currentTrailerByVehicle = new Map();
  for (const a of assignments) if (!currentTrailerByVehicle.has(a.vehicleId)) currentTrailerByVehicle.set(a.vehicleId, a.trailerId);

  const trailerIds = [...new Set([
    ...trips.map((t) => t.trailerId).filter(Boolean),
    ...assignments.map((a) => a.trailerId).filter(Boolean),
  ])];
  const trailers = trailerIds.length ? await prisma.trailer.findMany({
    where: { id: { in: trailerIds } },
    select: { id: true, registrationNumber: true, trailerType: true },
  }) : [];
  const trailerMap = new Map(trailers.map((t) => [t.id, t]));

  const driverIds = [...new Set([
    ...reportDriverIds,
    ...trips.map((t) => t.driverId).filter(Boolean),
  ])];
  const drivers = driverIds.length ? await prisma.driverProfile.findMany({
    where: { id: { in: driverIds } },
    select: { id: true, employeeId: true, operationalName: true, operationalPhone: true, externalName: true, externalPhone: true },
  }) : [];
  const driverMap = new Map(drivers.map((d) => [d.id, d]));
  const employeeIds = [...new Set(drivers.map((d) => d.employeeId).filter(Boolean))];
  const employees = employeeIds.length ? await prisma.employee.findMany({
    where: { id: { in: employeeIds } },
    select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true },
  }) : [];
  const employeeMap = new Map(employees.map((e) => [e.id, e]));

  return rows.map((row) => {
    const trip = row.relatedTripId ? tripMap.get(row.relatedTripId) || null : null;
    const vehicleId = row.relatedVehicleId || trip?.vehicleId || null;
    const vehicle = vehicleId ? vehicleMap.get(vehicleId) || null : null;
    const trailerId = trip?.trailerId || (vehicleId ? currentTrailerByVehicle.get(vehicleId) : null) || null;
    const trailer = trailerId ? trailerMap.get(trailerId) || null : null;
    const driverId = row.relatedDriverId || trip?.driverId || null;
    const driver = driverId ? driverMap.get(driverId) || null : null;
    const employee = driver?.employeeId ? employeeMap.get(driver.employeeId) || null : null;
    const loaded = trip?.loadedTonnes == null ? null : Number(trip.loadedTonnes);
    const offloaded = trip?.offloadedTonnes == null ? null : Number(trip.offloadedTonnes);

    return {
      ...row,
      fleetContext: {
        vehicle: vehicle ? { id: vehicle.id, registrationNumber: vehicle.registrationNumber, make: vehicle.make, model: vehicle.model } : null,
        trailer: trailer ? { id: trailer.id, registrationNumber: trailer.registrationNumber, trailerType: trailer.trailerType } : null,
        driver: driver ? { id: driver.id, displayName: driverName(driver, employee), phone: driverPhone(driver, employee) } : null,
        trip: trip ? {
          id: trip.id, number: trip.number, origin: trip.origin, destination: trip.destination, status: trip.status,
          loadedTonnes: loaded, offloadedTonnes: offloaded,
          tonnageDifference: loaded != null && offloaded != null ? Math.round((loaded - offloaded) * 100) / 100 : null,
        } : null,
      },
    };
  });
}

export default enrichReportsWithFleetContext;
