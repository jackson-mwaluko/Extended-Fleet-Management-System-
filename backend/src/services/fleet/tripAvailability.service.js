import ApiError from '../../utils/ApiError.js';

// Delivery alone does not release a truck: the driver/TC must finish the trip.
export const CLOSED_TRIP_STATUSES = ['COMPLETED', 'CLOSED', 'CANCELLED'];
export const OPEN_TRIP_STATUSES = [
  'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'DECLINED',
  'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'ALLOCATED', 'LOADING', 'LOADED',
  'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING',
  'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'SUSPENDED',
];

// Open trips that can still receive a truck (the allocate dialog lists these).
export const ALLOCATABLE_TRIP_STATUSES = ['DRAFT', 'AWAITING_APPROVAL', 'DECLINED', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING'];

export function truckTripConflict(trip) {
  const ref = trip.number || trip.shipmentNumber || trip.id;
  return new ApiError(409, `This truck is still in trip ${ref} (${trip.status}). The driver must deliver the cargo and close the trip, or the TC must assist with closing it, before another trip can be created.`,
    { tripId: trip.id, tripNumber: ref, status: trip.status, vehicleId: trip.vehicleId });
}

// Must run inside the SAME transaction as the insert/reassignment. Every entry
// point locks the same vehicle row, so concurrent imports cannot both pass.
export async function assertTruckAvailable(tx, { vehicleId, excludeTripId = null }) {
  if (!vehicleId) return;
  await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicleId} FOR UPDATE`;
  const trip = await tx.trip.findFirst({
    where: { vehicleId, deletedAt: null, status: { notIn: CLOSED_TRIP_STATUSES },
      ...(excludeTripId ? { id: { not: excludeTripId } } : {}) },
    select: { id: true, number: true, shipmentNumber: true, status: true, vehicleId: true },
    orderBy: { createdAt: 'asc' },
  });
  if (trip) throw truckTripConflict(trip);
}
