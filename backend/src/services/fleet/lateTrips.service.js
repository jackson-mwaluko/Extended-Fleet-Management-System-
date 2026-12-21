/*
 * Which open trips are late — one rule for every screen.
 *
 * A trip is late when a coordinator has marked it DELAYED, when it is past one
 * of its leg allowances, or when it is past its route's (or trip plan's)
 * overall overstay limit — the check that sends the "Trip overstay" alert.
 * The journey board (journeyBoard.service.js) applies the same rule; counting
 * only status DELAYED left a trip days over its limit reading "on time".
 */
import prisma from '../../config/prisma.js';
import { ACTIVE_STATUSES } from './journeyBoard.service.js';
import { computeTripOverstay } from './overstay.service.js';
import { buildTripTimeline } from './tripStages.service.js';
import { mergeTargets, tripTargetsByTrip } from './tripPlan.service.js';

const ACTIVE = new Set(ACTIVE_STATUSES);

/** Pure: whether one trip is late, given its measured timeline and overstay. */
export function isLate(trip, timeline, overstay) {
  return String(trip?.status || '').toUpperCase() === 'DELAYED'
    || (timeline?.breachedStages?.length || 0) > 0
    || overstay?.status === 'OVERSTAY';
}

/**
 * For already-loaded trip rows: Map of trip id → { late, overstay } for the
 * open ones (finished trips are left out — they are no longer running late).
 */
export async function lateness(trips, now = new Date()) {
  const open = (trips || []).filter((t) => ACTIVE.has(String(t.status || '').toUpperCase()));
  const out = new Map();
  if (!open.length) return out;
  const routeIds = [...new Set(open.map((t) => t.routeId).filter(Boolean))];
  const [routes, targets, ownTargets] = await Promise.all([
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } } }) : [],
    // Leg allowances are optional; without them a trip is judged on its overall limit.
    routeIds.length ? prisma.routeStageTarget.findMany({ where: { routeId: { in: routeIds } } }).catch(() => []) : [],
    tripTargetsByTrip(open.map((t) => t.id)),
  ]);
  const routeById = new Map(routes.map((r) => [r.id, r]));
  const targetsByRoute = new Map();
  for (const t of targets) targetsByRoute.set(t.routeId, [...(targetsByRoute.get(t.routeId) || []), t]);
  for (const trip of open) {
    const route = trip.routeId ? routeById.get(trip.routeId) || null : null;
    const timeline = buildTripTimeline(trip, route, mergeTargets(targetsByRoute.get(trip.routeId), ownTargets.get(trip.id)), now);
    const overstay = computeTripOverstay(trip, route, now);
    out.set(trip.id, {
      late: isLate(trip, timeline, overstay),
      overstay: overstay.configured
        ? { status: overstay.status, limitDays: overstay.overstayDays, daysOver: overstay.daysOverstay, deadline: overstay.overstayDeadline || null }
        : null,
    });
  }
  return out;
}

/** The late open trips matching `where` (a Prisma trip filter): [{ id, companyId }]. */
export async function findLateTrips(where = {}, now = new Date()) {
  const trips = await prisma.trip.findMany({
    where: { ...where, deletedAt: null, status: { in: ACTIVE_STATUSES } },
    take: 2000,
  });
  const marks = await lateness(trips, now);
  return trips.filter((t) => marks.get(t.id)?.late).map((t) => ({ id: t.id, companyId: t.companyId }));
}
