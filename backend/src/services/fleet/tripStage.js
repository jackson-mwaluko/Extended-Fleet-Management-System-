/*
 * Where a trip is, in the words a Transport Coordinator uses: one stage per
 * step from allocation to completion. Shared by the Trip Status report and its
 * Excel / PDF exports, so the stage reads the same everywhere.
 */
export const TRIP_STAGES = ['Allocated', 'Loading', 'Loaded', 'In transit', 'Arrived', 'Offloaded', 'Completed', 'Cancelled'];

const BY_STATUS = {
  DRAFT: 'Allocated', AWAITING_APPROVAL: 'Allocated', OFFERED_TO_DRIVER: 'Allocated', ACCEPTED: 'Allocated',
  PRE_TRIP_INSPECTION: 'Allocated', READY_FOR_LOADING: 'Allocated', ALLOCATED: 'Allocated',
  LOADING: 'Loading',
  LOADED: 'Loaded',
  DEPARTED: 'In transit', IN_TRANSIT: 'In transit', DELAYED: 'In transit', AT_BORDER: 'In transit', SUSPENDED: 'In transit',
  ARRIVED: 'Arrived', OFFLOADING: 'Arrived',
  OFFLOADED: 'Offloaded', DELIVERED: 'Offloaded', RETURN_JOURNEY: 'Offloaded',
  COMPLETED: 'Completed', CLOSED: 'Completed',
  CANCELLED: 'Cancelled', DECLINED: 'Cancelled',
};

export function tripStage(status) {
  return BY_STATUS[String(status || '').toUpperCase()] || 'Allocated';
}

/** How many trips are at each stage, every stage listed (0 when none). */
export function stageCounts(rows = []) {
  const out = Object.fromEntries(TRIP_STAGES.map((s) => [s, 0]));
  for (const r of rows) out[r.stage || tripStage(r.status)] += 1;
  return out;
}
