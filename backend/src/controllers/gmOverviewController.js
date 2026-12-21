/*
 * GET /dashboard/gm — the General Manager's dashboard.
 *
 * The GM reads operations and money on one page: where the journeys are, how
 * the month is going, what the fleet has cost and what needs a decision. It is
 * authorised by role rather than by the fleet permission matrix, because this
 * is the GM's own home and must not go blank when a fleet permission is
 * adjusted. It is scoped to the companies the GM can see, or the one in focus.
 *
 * Measurement is tripStages.service.js; shaping is journeyBoard.service.js,
 * platformOverview.service.js and gmOverview.service.js. This file fetches.
 */

import prisma from '../config/prisma.js';
import { mergeTargets, tripTargetsByTrip } from '../services/fleet/tripPlan.service.js';
import asyncHandler from '../utils/asyncHandler.js';
import { fleetScopeWhere } from '../utils/fleetAccess.js';
import { cached, scopeKey, TTL, DASHBOARD_CACHE } from '../utils/ttlCache.js';
import { buildTripTimeline } from '../services/fleet/tripStages.service.js';
import { computeTripOverstay } from '../services/fleet/overstay.service.js';
import {
  ACTIVE_STATUSES, compare, performance, shapeJourney, summariseCounts,
} from '../services/fleet/journeyBoard.service.js';
import { fleetStatusMix } from '../services/platformOverview.service.js';
import { costChange, costOverview, expenseBucket, monthlyJourneyTrend } from '../services/gmOverview.service.js';

const monthStart = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
const addMonths = (date, n) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + n, 1));
const startedBetween = (from, to) => ({
  OR: [
    { actualDeparture: { gte: from, lt: to } },
    { actualDeparture: null, createdAt: { gte: from, lt: to } },
  ],
});
/* A panel that cannot be read goes quiet; it does not take the page down. */
const safe = (promise, fallback) => promise.catch(() => fallback);
const driverName = (d) => d && (d.operationalName || d.externalName || d.licenceName || null);

export const gmOverview = asyncHandler(async (req, res) => {
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const build = () => buildGmOverview(req.user, req.actingCompanyId, scope);
  // Shared by every viewer with the same fleet scope.
  const data = fresh
    ? await build()
    : await cached(`gm:overview:${scopeKey(scope)}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

export async function buildGmOverview(user, actingCompanyId, resolvedScope = null) {
  const scope = resolvedScope || await fleetScopeWhere(user, actingCompanyId);
  const now = new Date();
  const thisMonth = monthStart(now);
  const lastMonth = addMonths(thisMonth, -1);
  const nextMonth = addMonths(thisMonth, 1);
  const trendFrom = addMonths(thisMonth, -5);

  /* Each cost source for one month, as { bucket, amount, currency } rows. */
  const costRows = async (from, to) => {
    const [fuel, jobs, fines, expenses] = await Promise.all([
      safe(prisma.fuelTransaction.groupBy({ by: ['currency'], where: { ...scope, filledAt: { gte: from, lt: to } }, _sum: { totalAmount: true } }), []),
      safe(prisma.workshopJob.groupBy({ by: ['currency'], where: { ...scope, createdAt: { gte: from, lt: to } }, _sum: { totalCost: true } }), []),
      safe(prisma.fine.groupBy({ by: ['currency'], where: { ...scope, createdAt: { gte: from, lt: to } }, _sum: { amount: true } }), []),
      // Fuel bought on a trip is already in the fuel transactions.
      safe(prisma.tripExpense.groupBy({ by: ['currency', 'category'], where: { ...scope, createdAt: { gte: from, lt: to }, category: { not: 'FUEL' } }, _sum: { amount: true } }), []),
    ]);
    return [
      ...fuel.map((r) => ({ bucket: 'FUEL', amount: Number(r._sum?.totalAmount || 0), currency: r.currency })),
      ...jobs.map((r) => ({ bucket: 'MAINTENANCE', amount: Number(r._sum?.totalCost || 0), currency: r.currency })),
      ...fines.map((r) => ({ bucket: 'FINES', amount: Number(r._sum?.amount || 0), currency: r.currency })),
      ...expenses.map((r) => ({ bucket: expenseBucket(r.category), amount: Number(r._sum?.amount || 0), currency: r.currency })),
    ];
  };

  const soon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const [
    vehicles, active, thisMonthTrips, lastMonthTrips, trendTrips,
    costsNow, costsBefore,
    awaitingApproval, safetyBlocked, emergencies, expiringLicences, finesToApprove,
  ] = await Promise.all([
    prisma.vehicle.findMany({ where: { ...scope, deletedAt: null }, select: { id: true, registrationNumber: true, status: true, assignedDriverId: true }, orderBy: { registrationNumber: 'asc' } }),
    prisma.trip.findMany({ where: { ...scope, deletedAt: null, status: { in: ACTIVE_STATUSES } }, orderBy: [{ actualDeparture: 'asc' }, { createdAt: 'asc' }], take: 150 }),
    prisma.trip.findMany({ where: { ...scope, deletedAt: null, ...startedBetween(thisMonth, nextMonth) }, take: 1500 }),
    prisma.trip.findMany({ where: { ...scope, deletedAt: null, ...startedBetween(lastMonth, thisMonth) }, take: 1500 }),
    safe(prisma.trip.findMany({
      where: { ...scope, deletedAt: null, OR: [{ createdAt: { gte: trendFrom } }, { actualDeparture: { gte: trendFrom } }, { closedAt: { gte: trendFrom } }] },
      select: { status: true, actualDeparture: true, createdAt: true, closedAt: true, actualArrival: true, updatedAt: true },
      take: 10000,
    }), []),
    costRows(thisMonth, nextMonth),
    costRows(lastMonth, thisMonth),
    safe(prisma.trip.count({ where: { ...scope, deletedAt: null, status: 'AWAITING_APPROVAL' } }), 0),
    safe(prisma.safetyInspection.count({ where: { ...scope, status: 'BLOCKED' } }), 0),
    safe(prisma.emergencyReport.count({ where: { ...scope, status: 'NEW' } }), 0),
    safe(prisma.driverProfile.count({ where: { ...scope, deletedAt: null, licenceExpiry: { not: null, lte: soon } } }), 0),
    safe(prisma.fine.count({ where: { ...scope, approvalStatus: 'SUBMITTED' } }), 0),
  ]);

  // A few trucks that are not on a trip, so the truck card still has something
  // to show on a quiet day. They are described as off-trip, not as "ready":
  // readiness needs the full document scan, which this page does not run.
  const onTrip = new Set(active.map((t) => t.vehicleId).filter(Boolean));
  const idleSample = vehicles.filter((v) => !onTrip.has(v.id) && v.status !== 'UNDER_MAINTENANCE').slice(0, 24);

  const all = [...active, ...thisMonthTrips, ...lastMonthTrips];
  const ids = (key) => [...new Set(all.map((t) => t[key]).filter(Boolean))];
  const driverIds = [...new Set([...ids('driverId'), ...idleSample.map((v) => v.assignedDriverId).filter(Boolean)])];
  const [routes, targets, drivers, tripTrailers, hooked] = await Promise.all([
    prisma.route.findMany({ where: { id: { in: ids('routeId') } } }),
    // Leg allowances are optional; without them journeys are listed unmeasured.
    safe(prisma.routeStageTarget.findMany({ where: { routeId: { in: ids('routeId') } } }), []),
    safe(prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, externalName: true, licenceName: true, operationalName: true } }), []),
    safe(prisma.trailer.findMany({ where: { id: { in: ids('trailerId') } }, select: { id: true, registrationNumber: true } }), []),
    safe(prisma.vehicleTrailerAssignment.findMany({
      where: { vehicleId: { in: idleSample.map((v) => v.id) }, unassignedAt: null }, orderBy: { assignedAt: 'desc' },
      select: { vehicleId: true, trailerId: true },
    }), []),
  ]);
  const hookedTrailers = hooked.length ? await safe(prisma.trailer.findMany({
    where: { id: { in: [...new Set(hooked.map((h) => h.trailerId))] } }, select: { id: true, registrationNumber: true },
  }), []) : [];

  const routeById = new Map(routes.map((r) => [r.id, r]));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const driverById = new Map(drivers.map((d) => [d.id, driverName(d)]));
  const trailerById = new Map([...tripTrailers, ...hookedTrailers].map((t) => [t.id, t.registrationNumber]));
  const hookedBy = new Map();
  for (const h of hooked) if (!hookedBy.has(h.vehicleId)) hookedBy.set(h.vehicleId, h.trailerId);
  const targetsByRoute = new Map();
  // Each trip's own stage days (Trip Plan) over its route's.
  const ownTargets = await tripTargetsByTrip(all.map((t) => t.id));
  for (const t of targets) targetsByRoute.set(t.routeId, [...(targetsByRoute.get(t.routeId) || []), t]);
  const routeOf = (trip) => (trip.routeId ? routeById.get(trip.routeId) || null : null);
  const measure = (trip) => buildTripTimeline(trip, routeOf(trip), mergeTargets(targetsByRoute.get(trip.routeId), ownTargets.get(trip.id)), now);
  // The route's overall limit, the same check that sends the overstay alert.
  const overstayOf = (trip) => computeTripOverstay(trip, routeOf(trip), now);
  const entries = (trips) => trips.map((trip) => ({ trip, timeline: measure(trip), route: routeOf(trip), overstay: overstayOf(trip) }));

  const journeys = active.map((trip) => shapeJourney(trip, measure(trip), {
    route: routeOf(trip),
    truck: trip.vehicleId ? vehicleById.get(trip.vehicleId) : null,
    trailer: trip.trailerId ? trailerById.get(trip.trailerId) : null,
    driver: trip.driverId ? driverById.get(trip.driverId) : null,
    overstay: overstayOf(trip),
  }));
  const maintenanceIds = vehicles.filter((v) => v.status === 'UNDER_MAINTENANCE').map((v) => v.id);
  const counts = summariseCounts(journeys, { trucks: vehicles.length, underMaintenance: maintenanceIds.length });
  const current = performance(entries(thisMonthTrips));
  const previous = performance(entries(lastMonthTrips));
  const costs = costOverview(costsNow);
  const costsPrevious = costOverview(costsBefore);

  return {
    journeys,
    counts,
    fleetStatus: fleetStatusMix({ total: vehicles.length, onTripVehicleIds: [...onTrip], maintenanceVehicleIds: maintenanceIds }),
    idle: idleSample.map((v) => ({
      id: v.id,
      registrationNumber: v.registrationNumber,
      driver: v.assignedDriverId ? { name: driverById.get(v.assignedDriverId) || null } : null,
      trailer: hookedBy.has(v.id) ? { registrationNumber: trailerById.get(hookedBy.get(v.id)) || null } : null,
      detail: 'Not on a trip right now',
    })),
    month: {
      label: thisMonth.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      ...current,
      change: compare(current, previous),
    },
    costs: { ...costs, changePct: costChange(costs, costsPrevious), previousTotal: costsPrevious.total },
    trend: monthlyJourneyTrend(trendTrips, now, 6),
    alerts: {
      delayedJourneys: counts.delayed,
      awaitingApproval,
      safetyBlocked,
      emergencies,
      expiringLicences,
      finesToApprove,
    },
    generatedAt: now.toISOString(),
  };
}

export default { gmOverview };
