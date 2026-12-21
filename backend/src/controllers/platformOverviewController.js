/*
 * GET /dashboard/super-admin — the platform at a glance.
 *
 * Unlike every other dashboard this one is deliberately NOT scoped to the
 * acting company: the Super Admin is looking after the whole installation, so
 * the fleet, the journeys and the users are counted across all companies. The
 * route is restricted to SUPER_ADMIN for exactly that reason.
 *
 * Shaping lives in platformOverview.service.js and journeyBoard.service.js;
 * this file fetches and wires.
 */

import prisma from '../config/prisma.js';
import { mergeTargets, tripTargetsByTrip } from '../services/fleet/tripPlan.service.js';
import asyncHandler from '../utils/asyncHandler.js';
import { cached, TTL, DASHBOARD_CACHE } from '../utils/ttlCache.js';
import { buildTripTimeline } from '../services/fleet/tripStages.service.js';
import { computeTripOverstay } from '../services/fleet/overstay.service.js';
import { ACTIVE_STATUSES, compare, performance, shapeJourney } from '../services/fleet/journeyBoard.service.js';
import {
  dailyActivity, describeUptime, fleetStatusMix, journeyBreakdown, moduleUsage, tenantRows,
} from '../services/platformOverview.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const monthStart = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
const addMonths = (date, n) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + n, 1));
const startedBetween = (from, to) => ({
  OR: [
    { actualDeparture: { gte: from, lt: to } },
    { actualDeparture: null, createdAt: { gte: from, lt: to } },
  ],
});
/* A panel that cannot be read should go quiet, not take the dashboard down. */
const safe = (promise, fallback) => promise.catch(() => fallback);

export const superAdminOverview = asyncHandler(async (req, res) => {
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const data = fresh
    ? await buildOverview()
    : await cached('platform:overview', TTL.DASHBOARD, buildOverview, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

export async function buildOverview() {
  const now = new Date();
  const thisMonth = monthStart(now);
  const lastMonth = addMonths(thisMonth, -1);
  const nextMonth = addMonths(thisMonth, 1);
  const since30 = new Date(now.getTime() - 30 * DAY_MS);

  const [
    totalTrucks, maintenance, active, thisMonthTrips, lastMonthTrips, completedThisMonth,
    users, usersActive30, usersNew30, companies,
    emergencies, safetyBlocked, awaitingApproval, openTickets,
    entityCounts, recent, dbBytes,
  ] = await Promise.all([
    prisma.vehicle.count({ where: { deletedAt: null } }),
    prisma.vehicle.findMany({ where: { deletedAt: null, status: 'UNDER_MAINTENANCE' }, select: { id: true } }),
    prisma.trip.findMany({ where: { deletedAt: null, status: { in: ACTIVE_STATUSES } }, take: 500 }),
    prisma.trip.findMany({ where: { deletedAt: null, ...startedBetween(thisMonth, nextMonth) }, take: 1500 }),
    prisma.trip.findMany({ where: { deletedAt: null, ...startedBetween(lastMonth, thisMonth) }, take: 1500 }),
    prisma.trip.count({ where: { deletedAt: null, status: { in: ['COMPLETED', 'CLOSED'] }, updatedAt: { gte: thisMonth } } }),
    prisma.user.count({ where: { isActive: true } }),
    safe(prisma.user.count({ where: { isActive: true, lastLoginAt: { gte: since30 } } }), null),
    safe(prisma.user.count({ where: { createdAt: { gte: since30 } } }), null),
    safe(prisma.company.count(), 0),
    safe(prisma.emergencyReport.count({ where: { status: 'NEW' } }), 0),
    safe(prisma.safetyInspection.count({ where: { status: 'BLOCKED' } }), 0),
    safe(prisma.trip.count({ where: { deletedAt: null, status: { in: ['AWAITING_APPROVAL', 'OFFERED_TO_DRIVER'] } } }), 0),
    safe(prisma.ticket.count({ where: { status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_USER'] } } }), null),
    safe(prisma.activityLog.groupBy({ by: ['entity'], where: { createdAt: { gte: since30 } }, _count: { _all: true } }), []),
    safe(prisma.activityLog.findMany({
      take: 6, orderBy: { createdAt: 'desc' },
      include: { user: { select: { firstName: true, lastName: true, email: true } } },
    }), []),
    safe(prisma.$queryRaw`SELECT pg_database_size(current_database())::text AS bytes`, null),
  ]);

  // Measure every trip against its own route, once.
  const all = [...active, ...thisMonthTrips, ...lastMonthTrips];
  const routeIds = [...new Set(all.map((t) => t.routeId).filter(Boolean))];
  const [routes, targets] = await Promise.all([
    prisma.route.findMany({ where: { id: { in: routeIds } } }),
    // Leg allowances are optional: without the table (migration not yet
    // applied) or without rows, journeys are still listed, just unmeasured.
    prisma.routeStageTarget.findMany({ where: { routeId: { in: routeIds } } }).catch(() => []),
  ]);
  const routeById = new Map(routes.map((r) => [r.id, r]));
  const targetsByRoute = new Map();
  // Each trip's own stage days (Trip Plan) over its route's.
  const ownTargets = await tripTargetsByTrip(all.map((t) => t.id));
  for (const t of targets) targetsByRoute.set(t.routeId, [...(targetsByRoute.get(t.routeId) || []), t]);
  const routeOf = (trip) => (trip.routeId ? routeById.get(trip.routeId) || null : null);
  const measure = (trip) => buildTripTimeline(trip, routeOf(trip), mergeTargets(targetsByRoute.get(trip.routeId), ownTargets.get(trip.id)), now);
  // The route's overall limit, the same check that sends the overstay alert.
  const overstayOf = (trip) => computeTripOverstay(trip, routeOf(trip), now);
  const entries = (trips) => trips.map((trip) => ({ trip, timeline: measure(trip), route: routeOf(trip), overstay: overstayOf(trip) }));

  const journeys = active.map((trip) => shapeJourney(trip, measure(trip), { route: routeOf(trip), overstay: overstayOf(trip) }));
  const current = performance(entries(thisMonthTrips));
  const previous = performance(entries(lastMonthTrips));
  const delayed = journeys.filter((j) => j.late).length;

  // ── Who is on the platform, and how alive it is ─────────────────────────
  const since14 = new Date(now.getTime() - 14 * DAY_MS);
  const byCompany = (model, where = {}) => safe(prisma[model].groupBy({ by: ['companyId'], where, _count: { _all: true } }), []);
  const pingStarted = Date.now();
  const dbUp = await safe(prisma.$queryRaw`SELECT 1`.then(() => true), false);
  const dbLatencyMs = Date.now() - pingStarted;
  const [
    roleCounts, companyList, vehiclesBy, trailersBy, driversBy, usersBy, tripsBy,
    activityRows, signedIn, trailersTotal, driversTotal, workshopOpen, workshopWaitingParts,
  ] = await Promise.all([
    safe(prisma.user.groupBy({ by: ['role'], where: { isActive: true }, _count: { _all: true } }), []),
    safe(prisma.company.findMany({ select: { id: true, name: true, shortName: true }, orderBy: { name: 'asc' } }), []),
    byCompany('vehicle', { deletedAt: null }),
    byCompany('trailer', { deletedAt: null }),
    byCompany('driverProfile', { deletedAt: null }),
    byCompany('user', { isActive: true }),
    byCompany('trip', { deletedAt: null, status: { in: ACTIVE_STATUSES } }),
    safe(prisma.activityLog.findMany({ where: { createdAt: { gte: since14 } }, select: { createdAt: true, action: true }, take: 20000 }), []),
    safe(prisma.user.findMany({
      where: { lastLoginAt: { not: null } }, orderBy: { lastLoginAt: 'desc' }, take: 5,
      select: { id: true, firstName: true, lastName: true, role: true, lastLoginAt: true },
    }), []),
    safe(prisma.trailer.count({ where: { deletedAt: null } }), null),
    safe(prisma.driverProfile.count({ where: { deletedAt: null } }), null),
    safe(prisma.workshopJob.count({ where: { status: { notIn: ['COMPLETED', 'RELEASED'] } } }), null),
    safe(prisma.workshopJob.count({ where: { status: 'WAITING_FOR_PARTS' } }), null),
  ]);

  return {
    assets: { trailers: trailersTotal, drivers: driversTotal },
    usersByRole: roleCounts
      .map((row) => ({ role: row.role, count: row._count?._all || 0 }))
      .sort((a, b) => b.count - a.count),
    tenants: tenantRows(companyList, { vehicles: vehiclesBy, trailers: trailersBy, drivers: driversBy, users: usersBy, trips: tripsBy }),
    activity: dailyActivity(activityRows, now, 14),
    recentSignIns: signedIn.map((u) => ({
      id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(' '), role: u.role, at: u.lastLoginAt,
    })),
    health: {
      database: dbUp ? 'UP' : 'DOWN',
      dbLatencyMs: dbUp ? dbLatencyMs : null,
      node: process.version,
      environment: process.env.NODE_ENV || 'development',
      memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    },
    workshop: { open: workshopOpen, waitingParts: workshopWaitingParts },
    totals: {
      trucks: totalTrucks,
      activeJourneys: journeys.length,
      users,
      usersActive30,
      usersNew30,
      companies,
    },
    system: {
      // Time since the API last restarted. A true availability percentage
      // needs an outside monitor, which the platform does not have yet.
      uptimeSeconds: Math.floor(process.uptime()),
      uptimeLabel: describeUptime(process.uptime()),
      databaseBytes: dbBytes?.[0]?.bytes != null ? Number(dbBytes[0].bytes) : null,
    },
    fleetStatus: fleetStatusMix({
      total: totalTrucks,
      onTripVehicleIds: active.map((t) => t.vehicleId),
      maintenanceVehicleIds: maintenance.map((v) => v.id),
    }),
    month: {
      label: thisMonth.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      ...current,
      change: compare(current, previous),
    },
    journeys: journeyBreakdown(journeys, completedThisMonth),
    moduleUsage: moduleUsage(entityCounts.map((row) => ({ entity: row.entity, count: row._count?._all || 0 }))),
    alerts: {
      openAlerts: emergencies + safetyBlocked + delayed,
      emergencies,
      safetyBlocked,
      delayedJourneys: delayed,
      pendingActions: awaitingApproval,
      openTickets,
    },
    recent: recent.map((log) => ({
      id: log.id,
      action: log.action,
      entity: log.entity,
      who: log.user ? [log.user.firstName, log.user.lastName].filter(Boolean).join(' ') || log.user.email : 'System',
      at: log.createdAt,
    })),
    generatedAt: now.toISOString(),
  };
}

export default { superAdminOverview };
