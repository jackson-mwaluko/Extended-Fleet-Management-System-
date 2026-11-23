/*
 * What can be done next with a trip, by kind.
 *
 * Cargo shipments move by buttons on the board: Record loading, Start journey,
 * then on a cross-border route Border in and Border out,
 * Mark arrived, Record offloading. Dispatch trips move inside the trip itself
 * (driver offer, inspection, departure…), so they have no board button.
 */

export const isCargo = (trip) => trip?.tripKind === 'CARGO_MOVEMENT';

/** The one next step for a shipment, if this person may take it. */
/** A shipment allocated without its route (a booked truck): places and cargo come first. */
export const needsRoute = (trip) => Boolean(trip) && trip.status === 'ALLOCATED' && (!trip.loadingLocationId || !trip.destinationLocationId || !trip.cargoTypeId);

export function nextStep(trip, { canLoad, canTransit, canOffload, canRoute } = {}) {
  if (!isCargo(trip)) return null;
  switch (trip.status) {
    case 'ALLOCATED':
      if (needsRoute(trip)) return canRoute ? { label: 'Add route details', form: 'route' } : null;
      return canLoad ? { label: 'Record loading', form: 'load' } : null;
    case 'LOADED':
      if (canTransit) return { label: 'Start journey', quick: 'start-transit', done: 'is on the road' };
      return canOffload ? { label: 'Record offloading', form: 'offload' } : null;
    case 'IN_TRANSIT': {
      if (!canTransit && !canOffload) return null;
      // A cross-border run records the crossing before it can arrive.
      if (trip.crossBorder && !trip.borderArrivalAt) return { label: 'Border in', milestone: 'BORDER_IN', done: 'is at the border' };
      if (trip.crossBorder && !trip.borderExitAt) return { label: 'Border out', milestone: 'BORDER_OUT', done: 'has crossed the border' };
      return { label: 'Mark arrived', quick: 'arrive', done: 'has arrived' };
    }
    case 'ARRIVED': return canOffload ? { label: 'Record offloading', form: 'offload' } : null;
    default: return null;
  }
}

/** A cargo shipment (GET /fleet/cargo/shipments row) shaped like a trip row for the board. */
export function shipmentAsTrip(s) {
  return {
    ...s,
    tripKind: 'CARGO_MOVEMENT',
    number: s.shipmentNumber || s.number,
    loadedTonnes: s.loadingRecords?.[0]?.actualTonnage ?? s.loadedTonnes ?? null,
    offloadedTonnes: s.offloadingRecords?.[0]?.offloadedTonnes ?? null,
    cargoDescription: s.cargoDescription || s.cargoType?.name || null,
    createdAt: s.allocationDate || s.createdAt,
    actualDeparture: s.durations?.transitStartDate || s.durations?.loadingDate || s.actualDeparture || null,
    actualArrival: s.durations?.offloadedDate || s.actualArrival || null,
  };
}

/** Old Shipments stage → the exact status the board filters on. */
export const STAGE_STATUS = { TO_LOAD: 'ALLOCATED', LOADED: 'LOADED', IN_TRANSIT: 'IN_TRANSIT', ARRIVED: 'ARRIVED', OFFLOADED: 'OFFLOADED' };
