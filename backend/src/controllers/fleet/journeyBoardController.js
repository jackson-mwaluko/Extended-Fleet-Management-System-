/*
 * The journey board behind the fleet dashboard.
 *
 * The fleet dashboard used to answer "how many trucks, how many trips". The
 * question operations actually asks standing in front of the screen is "where
 * is each journey right now, and which one is losing days". That needs the
 * per-leg timeline, not counts, so this endpoint hands the dashboard the live
 * journeys with their legs already measured, the tiles counted off those same
 * journeys, and this month's turnaround beside last month's.
 *
 * Measurement is tripStages.service.js and the shaping is
 * journeyBoard.service.js — both pure. This file only fetches and wires, so
 * the dashboard, the TAT report and the overstay alerts can never disagree
 * about whether a leg is late.
 */

import prisma from '../../config/prisma.js';
import { mergeTargets, tripTargetsByTrip } from '../../services/fleet/tripPlan.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { fleetScopeWhere } from '../../utils/fleetAccess.js';
import ApiError from '../../utils/ApiError.js';
import {
  activeOutgoingAssignmentsForCoordinator,
  activeTemporaryAssignmentsForCoordinator,
  coordinatorEmployeeForUser,
} from '../../services/fleet/responsibility.service.js';
import { getCoordinatorCapacity } from '../../services/fleet/capacity.service.js';
import { cached, scopeKey, TTL, DASHBOARD_CACHE } from '../../utils/ttlCache.js';
import { buildTripTimeline } from '../../services/fleet/tripStages.service.js';
import { computeTripOverstay } from '../../services/fleet/overstay.service.js';
import {
  ACTIVE_STATUSES, compare, performance, pickFeatured, shapeJourney, summariseCounts,
} from '../../services/fleet/journeyBoard.service.js';

const monthStart = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
const addMonths = (date, n) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + n, 1));

/* Trips are windowed on the journey's own start, not createdAt — a trip
 * entered late but run last month belongs to last month. */
const startedBetween = (from, to) => ({
  OR: [
    { actualDeparture: { gte: from, lt: to } },
    { actualDeparture: null, createdAt: { gte: from, lt: to } },
  ],
});

const driverName = (d) => d && (d.operationalName || d.externalName || d.licenceName || null);

/**
 * GET /fleet/dashboard/journeys
 *
 * Read-only, cached per viewer + acting company; `?fresh=1` recomputes.
 */
export const journeyBoard = asyncHandler(async (req, res) => {
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const build = () => buildJourneyBoard(req.user, req.actingCompanyId);
  // Shared by every viewer with the same fleet scope.
  const data = fresh
    ? await build()
    : await cached(`fleet:journeys:${scopeKey(scope)}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

/*
 * `vehicleIds` narrows the whole board — live journeys, the month's
 * turnaround and the truck counts — to particular trucks. The coordinator's
 * dashboard is the same board, drawn over the trucks they are responsible for.
 */
async function buildJourneyBoard(user, actingCompanyId, { vehicleIds = null } = {}) {
  const fleetScope = await fleetScopeWhere(user, actingCompanyId);
  const scope = vehicleIds ? { ...fleetScope, vehicleId: { in: vehicleIds } } : fleetScope;
  const vehicleScope = vehicleIds ? { ...fleetScope, id: { in: vehicleIds } } : fleetScope;
  const now = new Date();
  const thisMonth = monthStart(now);
  const lastMonth = addMonths(thisMonth, -1);
  const nextMonth = addMonths(thisMonth, 1);

  const [active, thisMonthTrips, lastMonthTrips, totalVehicles, underMaintenance] = await Promise.all([
    prisma.trip.findMany({
      where: { ...scope, deletedAt: null, status: { in: ACTIVE_STATUSES } },
      orderBy: [{ actualDeparture: 'asc' }, { createdAt: 'asc' }],
      take: 120,
    }),
    prisma.trip.findMany({
      where: { ...scope, deletedAt: null, ...startedBetween(thisMonth, nextMonth) },
      take: 1500,
    }),
    prisma.trip.findMany({
      where: { ...scope, deletedAt: null, ...startedBetween(lastMonth, thisMonth) },
      take: 1500,
    }),
    prisma.vehicle.count({ where: { ...vehicleScope, deletedAt: null } }),
    prisma.vehicle.count({ where: { ...vehicleScope, deletedAt: null, status: 'UNDER_MAINTENANCE' } }),
  ]);

  // One lookup pass for everything the three trip sets refer to.
  const all = [...active, ...thisMonthTrips, ...lastMonthTrips];
  const ids = (key) => [...new Set(all.map((t) => t[key]).filter(Boolean))];
  const [routes, targets, vehicles, drivers, trailers] = await Promise.all([
    prisma.route.findMany({ where: { id: { in: ids('routeId') } } }),
    // Leg allowances are optional: without the table (migration not yet
    // applied) or without rows, journeys are still listed, just unmeasured.
    prisma.routeStageTarget.findMany({ where: { routeId: { in: ids('routeId') } } }).catch(() => []),
    prisma.vehicle.findMany({ where: { id: { in: ids('vehicleId') } }, select: { id: true, registrationNumber: true } }),
    prisma.driverProfile.findMany({
      where: { id: { in: ids('driverId') } },
      select: { id: true, externalName: true, licenceName: true, operationalName: true },
    }),
    prisma.trailer.findMany({ where: { id: { in: ids('trailerId') } }, select: { id: true, registrationNumber: true } }).catch(() => []),
  ]);
  const routeById = new Map(routes.map((r) => [r.id, r]));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const trailerById = new Map(trailers.map((t) => [t.id, t.registrationNumber]));
  const driverById = new Map(drivers.map((d) => [d.id, driverName(d)]));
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

  const current = performance(entries(thisMonthTrips));
  const previous = performance(entries(lastMonthTrips));

  return {
    journeys,
    counts: summariseCounts(journeys, { trucks: totalVehicles, underMaintenance }),
    featuredId: pickFeatured(journeys)?.id || null,
    month: {
      label: thisMonth.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      ...current,
      change: compare(current, previous),
      previous: { onTimeRate: previous.onTimeRate, avgTatDays: previous.avgTatDays, trips: previous.trips },
    },
    generatedAt: now.toISOString(),
  };
}

/*
 * The trucks a coordinator is answering for right now: their own, plus trucks
 * handed to them for cover, minus their own trucks currently covered by
 * someone else — the same rule My Transport Desk applies.
 */
async function coordinatorTrucks(user) {
  const employee = await coordinatorEmployeeForUser(user.id);
  if (!employee) throw ApiError.forbidden('Your employee profile is not linked to this Transport Coordinator login');
  const at = { companyId: employee.companyId, coordinatorId: employee.id };
  const [own, incoming, outgoing] = await Promise.all([
    prisma.vehicle.findMany({
      where: { companyId: employee.companyId, assignedCoordinatorId: employee.id, deletedAt: null, isActive: true },
      select: { id: true },
    }),
    activeTemporaryAssignmentsForCoordinator(at),
    activeOutgoingAssignmentsForCoordinator(at),
  ]);
  const handedOut = new Set(outgoing.map((x) => x.vehicleId));
  const permanent = own.map((v) => v.id).filter((id) => !handedOut.has(id));
  const cover = incoming.map((x) => x.vehicleId).filter((id) => !permanent.includes(id));
  return { employee, permanent, cover, handedOut: handedOut.size };
}

const fleetRow = (vehicle, { trailer, driver }) => ({
  id: vehicle.id,
  registrationNumber: vehicle.registrationNumber,
  status: vehicle.status,
  trailer: trailer || null,
  driver: driver || null,
});

/**
 * GET /fleet/dashboard/my-journeys — the coordinator's dashboard.
 *
 * The journey board over the coordinator's own trucks, with what the board
 * alone does not say: how full their allocation is, and the trucks that are
 * not on a journey (so the fleet list shows all of them, not only the busy ones).
 */
export const myJourneyBoard = asyncHandler(async (req, res) => {
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const build = () => buildCoordinatorBoard(req.user, req.actingCompanyId);
  const data = fresh
    ? await build()
    : await cached(`fleet:my-journeys:${req.user.id}:${req.actingCompanyId || 'ALL'}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

async function buildCoordinatorBoard(user, actingCompanyId) {
  const mine = await coordinatorTrucks(user);
  const vehicleIds = [...mine.permanent, ...mine.cover];
  const [board, capacity, vehicles, assignments] = await Promise.all([
    buildJourneyBoard(user, actingCompanyId, { vehicleIds }),
    getCoordinatorCapacity(mine.employee.companyId, mine.employee.id).catch(() => null),
    vehicleIds.length
      ? prisma.vehicle.findMany({
        where: { id: { in: vehicleIds }, deletedAt: null },
        select: { id: true, registrationNumber: true, status: true, assignedDriverId: true },
        orderBy: { registrationNumber: 'asc' },
      })
      : [],
    vehicleIds.length
      ? prisma.vehicleTrailerAssignment.findMany({ where: { vehicleId: { in: vehicleIds }, unassignedAt: null }, orderBy: { assignedAt: 'desc' } })
      : [],
  ]);
  const trailerOf = new Map();
  for (const a of assignments) if (!trailerOf.has(a.vehicleId)) trailerOf.set(a.vehicleId, a.trailerId);
  const [trailers, drivers] = await Promise.all([
    trailerOf.size ? prisma.trailer.findMany({ where: { id: { in: [...new Set(trailerOf.values())] } }, select: { id: true, registrationNumber: true } }) : [],
    prisma.driverProfile.findMany({
      where: { id: { in: vehicles.map((v) => v.assignedDriverId).filter(Boolean) } },
      select: { id: true, externalName: true, licenceName: true, operationalName: true },
    }),
  ]);
  const trailerById = new Map(trailers.map((t) => [t.id, t.registrationNumber]));
  const driverById = new Map(drivers.map((d) => [d.id, driverName(d)]));
  const coverSet = new Set(mine.cover);

  return {
    ...board,
    fleet: vehicles.map((v) => ({
      ...fleetRow(v, { trailer: trailerById.get(trailerOf.get(v.id)), driver: driverById.get(v.assignedDriverId) }),
      cover: coverSet.has(v.id),
    })),
    allocation: {
      trucks: vehicleIds.length,
      permanent: mine.permanent.length,
      cover: mine.cover.length,
      handedOut: mine.handedOut,
      max: capacity?.effectiveMax ?? null,
      handoverMax: capacity?.effectiveHandoverMax ?? null,
    },
  };
}

export default { journeyBoard, myJourneyBoard };
