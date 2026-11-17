/*
 * V33 — Trip Time & Route Performance.
 *
 * Pure, side-effect-free computation of a trip's overstay status from the route
 * policy configured by admins / TC / TM / OM. Overstay is measured in whole days
 * from the trip start.
 *
 *   overstayDays  — maximum allowed days before the trip is OVERSTAY (the value
 *                   the user configures per route).
 *   warningDays   — optional; days from start to flag APPROACHING. Defaults to
 *                   overstayDays - 1 when not set.
 *
 * The engine never mutates a trip's stored timing — it only derives status, so a
 * driver can never edit the calculated overstay.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DONE_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'CLOSED']);

// Best available start reference: actual departure → planned departure → creation.
function tripStart(trip) {
  return trip?.actualDeparture || trip?.expectedDeparture || trip?.createdAt || null;
}

export function computeTripOverstay(trip, route, now = new Date()) {
  // The trip's own plan wins over its route's (Trip Plan).
  const overstayDays = trip?.planOverstayDays ?? route?.overstayDays ?? null;
  if (overstayDays == null) return { configured: false, status: 'NOT_CONFIGURED' };

  const start = tripStart(trip);
  if (!start) return { configured: true, status: 'NOT_STARTED', overstayDays };

  const startMs = new Date(start).getTime();
  const done = DONE_STATUSES.has(String(trip.status || '').toUpperCase());
  // For finished trips freeze the clock at arrival; for live trips use "now".
  const endRef = done ? new Date(trip.actualArrival || trip.updatedAt || now) : now;
  const endMs = endRef.getTime();

  const warningDays = trip?.planWarningDays ?? route?.warningDays ?? Math.max(0, overstayDays - 1);
  const overstayDeadline = new Date(startMs + overstayDays * DAY_MS);
  const warnAt = new Date(startMs + warningDays * DAY_MS);

  const msOver = endMs - overstayDeadline.getTime();
  const daysOverstay = msOver > 0 ? Math.floor(msOver / DAY_MS) : 0;
  const msRemaining = overstayDeadline.getTime() - endMs;
  const daysRemaining = msRemaining > 0 ? Math.ceil(msRemaining / DAY_MS) : 0;
  const daysElapsed = Math.max(0, Math.floor((endMs - startMs) / DAY_MS));

  let status = 'ON_TRACK';
  if (endMs > overstayDeadline.getTime()) status = 'OVERSTAY';
  else if (endMs >= warnAt.getTime()) status = 'WARNING';

  return {
    configured: true,
    status,
    overstayDays,
    warningDays,
    startAt: new Date(start).toISOString(),
    overstayDeadline: overstayDeadline.toISOString(),
    daysElapsed,
    daysOverstay,
    daysRemaining,
    done,
    // V34 — delay-explanation / TC-review state carried alongside the status so
    // the driver dashboard and overstay board render the workflow in one read.
    reason: trip.overstayReason || null,
    explanation: trip.overstayExplanation || null,
    explainedAt: trip.overstayExplainedAt || null,
    reviewStatus: trip.overstayReviewStatus || null,
    reviewNote: trip.overstayReviewNote || null,
    reviewedAt: trip.overstayReviewedAt || null,
    needsExplanation: (status === 'OVERSTAY' || status === 'WARNING')
      && (!trip.overstayExplanation || trip.overstayReviewStatus === 'RETURNED'),
  };
}

// V34 — suggested delay reason categories (from the V28 spec). Configurable at
// the UI level; kept here so backend and frontend agree on the canonical set.
export const DELAY_REASONS = [
  'BORDER_DELAY', 'TRAFFIC', 'MECHANICAL_BREAKDOWN', 'TYRE_FAILURE', 'ACCIDENT',
  'POLICE_AUTHORITY', 'FUEL_ISSUE', 'DRIVER_ILLNESS', 'WEATHER', 'ROAD_CLOSURE',
  'CARGO_ISSUE', 'CLIENT_DELAY', 'OFFLOADING_DELAY', 'DOCUMENTATION_DELAY',
  'CUSTOMS_DELAY', 'SECURITY_ISSUE', 'OTHER',
];

// Trips genuinely under way — overstay is measured from departure onward, so we
// exclude pre-departure planning states. All values are valid TripStatus enums.
export const OVERSTAY_ACTIVE_STATUSES = ['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'];

export default { computeTripOverstay, OVERSTAY_ACTIVE_STATUSES, DELAY_REASONS };
