/*
 * Route stage configuration, per-trip timelines, and the TAT report.
 *
 * A route used to carry one overstay number for the whole journey, which
 * cannot say where a truck lost its days. These endpoints let TC / TM / OM
 * set an allowance per leg, show what a given trip actually did leg by leg,
 * and roll that up across trips so the fleet can see which leg — or which
 * route, driver or coordinator — is costing it time.
 *
 * All measurement happens in tripStages.service.js, which is pure. Nothing
 * here derives a status of its own, so the board, the alert and the report
 * can never disagree about whether a leg is late.
 */

import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, fleetScopeWhere } from '../../utils/fleetAccess.js';
import { logActivity } from '../../utils/activity.js';
import { buildTripTimeline, TRIP_STAGES, TRIP_STAGE_KEYS, STAGE_LABELS } from '../../services/fleet/tripStages.service.js';
import { computeTripOverstay } from '../../services/fleet/overstay.service.js';

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('Select a company first');
  if (!(await canAccessFleetCompany(req.user, companyId))) {
    throw ApiError.forbidden('You do not have fleet access to this company');
  }
}

/** Days must be a sane, positive number — an allowance of 400 days is a typo. */
const parseDays = (value, label) => {
  if (value === null || value === '' || value === undefined) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw ApiError.badRequest(`${label} must be a number of days (0 or more)`);
  if (n > 365) throw ApiError.badRequest(`${label} cannot exceed 365 days`);
  return Math.round(n * 100) / 100;
};

// ── Configuration ────────────────────────────────────────────────────────────

/** GET /fleet/routes/:id/stages — the legs, configured or not. */
export const getRouteStages = asyncHandler(async (req, res) => {
  const route = await prisma.route.findUnique({ where: { id: req.params.id } });
  if (!route) throw ApiError.notFound('Route not found');
  await guard(req, route.companyId);

  const targets = await prisma.routeStageTarget.findMany({ where: { routeId: route.id } });
  const byStage = new Map(targets.map((t) => [t.stage, t]));

  /*
   * Every leg is returned, configured or not, so the screen can show the whole
   * journey with blanks to fill rather than making someone guess which legs
   * exist. Border legs are marked rather than hidden: a route can be switched
   * to cross-border later.
   */
  const stages = TRIP_STAGES.map((definition) => {
    const target = byStage.get(definition.key);
    return {
      stage: definition.key,
      label: definition.label,
      description: definition.description,
      crossBorderOnly: Boolean(definition.crossBorderOnly),
      applies: !definition.crossBorderOnly || Boolean(route.isCrossBorder),
      targetDays: target ? Number(target.targetDays) : null,
      warnDays: target?.warnDays != null ? Number(target.warnDays) : null,
      notes: target?.notes || null,
    };
  });

  const configured = stages.filter((s) => s.targetDays != null);
  res.json({
    success: true,
    data: {
      routeId: route.id,
      routeName: route.name,
      isCrossBorder: route.isCrossBorder,
      overstayDays: route.overstayDays,
      stages,
      plannedTatDays: configured.length
        ? Math.round(configured.reduce((sum, s) => sum + s.targetDays, 0) * 100) / 100
        : null,
    },
  });
});

/**
 * PUT /fleet/routes/:id/stages — replace the configuration for a route.
 *
 * Sent whole rather than patched per leg: the screen edits the journey as one
 * thing, and a partial save that left a stale leg behind would quietly change
 * the planned TAT.
 */
export const setRouteStages = asyncHandler(async (req, res) => {
  const route = await prisma.route.findUnique({ where: { id: req.params.id } });
  if (!route) throw ApiError.notFound('Route not found');
  await guard(req, route.companyId);

  const incoming = Array.isArray(req.body?.stages) ? req.body.stages : null;
  if (!incoming) throw ApiError.badRequest('Provide stages: [{ stage, targetDays, warnDays? }]');

  const rows = [];
  const seen = new Set();
  for (const entry of incoming) {
    const stage = String(entry?.stage || '').toUpperCase();
    if (!TRIP_STAGE_KEYS.includes(stage)) throw ApiError.badRequest(`Unknown stage "${entry?.stage}"`);
    if (seen.has(stage)) throw ApiError.badRequest(`${STAGE_LABELS[stage]} is listed twice`);
    seen.add(stage);

    const targetDays = parseDays(entry.targetDays, `${STAGE_LABELS[stage]} allowance`);
    if (targetDays == null) continue; // a blank leg means "not measured", not zero
    const warnDays = parseDays(entry.warnDays, `${STAGE_LABELS[stage]} warning`);
    if (warnDays != null && warnDays > targetDays) {
      throw ApiError.badRequest(`${STAGE_LABELS[stage]}: the warning cannot come after the allowance runs out`);
    }
    rows.push({
      companyId: route.companyId,
      routeId: route.id,
      stage,
      targetDays,
      warnDays,
      notes: entry.notes ? String(entry.notes).slice(0, 500) : null,
      createdById: req.user.id,
      updatedById: req.user.id,
    });
  }

  await prisma.$transaction([
    prisma.routeStageTarget.deleteMany({ where: { routeId: route.id } }),
    ...(rows.length ? [prisma.routeStageTarget.createMany({ data: rows })] : []),
  ]);
  await logActivity({
    userId: req.user.id, action: 'UPDATE', entity: 'RouteStageTarget', entityId: route.id,
    metadata: { stages: rows.map((r) => ({ stage: r.stage, targetDays: r.targetDays })) }, ipAddress: req.ip,
  });

  const saved = await prisma.routeStageTarget.findMany({ where: { routeId: route.id } });
  res.json({
    success: true,
    data: {
      routeId: route.id,
      stages: saved.map((t) => ({ stage: t.stage, targetDays: Number(t.targetDays), warnDays: t.warnDays != null ? Number(t.warnDays) : null, notes: t.notes })),
      plannedTatDays: saved.length ? Math.round(saved.reduce((sum, t) => sum + Number(t.targetDays), 0) * 100) / 100 : null,
    },
  });
});

/** GET /fleet/stages — the catalogue, so a client never hardcodes the legs. */
export const listTripStages = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: TRIP_STAGES.map((s) => ({
      stage: s.key, label: s.label, description: s.description, crossBorderOnly: Boolean(s.crossBorderOnly),
    })),
  });
});

// ── One trip ─────────────────────────────────────────────────────────────────

/*
 * Refuelling and overstay sit on the same line as the legs because that is how
 * a delay is actually explained: a truck that lost two days before the border
 * and refuelled twice on that leg is a different story from one that refuelled
 * once and still lost the days.
 */
async function fuelForTrips(tripIds) {
  if (!tripIds.length) return new Map();
  const [transactions, requests] = await Promise.all([
    prisma.fuelTransaction.findMany({
      where: { tripId: { in: tripIds } },
      select: { id: true, tripId: true, litres: true, odometer: true, filledAt: true, stationName: true, totalAmount: true, pricePerLitre: true, currency: true },
      orderBy: { filledAt: 'asc' },
    }).catch(() => []),
    prisma.fuelRequest.findMany({
      where: { tripId: { in: tripIds } },
      select: { id: true, tripId: true, requestedLitres: true, approvedLitres: true, expectedLitres: true, status: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }).catch(() => []),
  ]);
  const byTrip = new Map();
  const bucket = (tripId) => {
    if (!byTrip.has(tripId)) byTrip.set(tripId, { transactions: [], requests: [], totalLitres: 0 });
    return byTrip.get(tripId);
  };
  for (const row of transactions) {
    const b = bucket(row.tripId);
    b.transactions.push({
      ...row,
      litres: Number(row.litres),
      odometer: row.odometer != null ? Number(row.odometer) : null,
      totalAmount: row.totalAmount != null ? Number(row.totalAmount) : null,
      pricePerLitre: row.pricePerLitre != null ? Number(row.pricePerLitre) : null,
    });
    b.totalLitres += Number(row.litres) || 0;
  }
  for (const row of requests) bucket(row.tripId).requests.push(row);
  return byTrip;
}

/** Attach each refuel to the leg it happened during. */
function placeFuelOnStages(stages, fuel) {
  if (!fuel?.transactions?.length) return stages;
  return stages.map((stage) => {
    if (!stage.startedAt) return stage;
    const from = new Date(stage.startedAt).getTime();
    const to = stage.endedAt ? new Date(stage.endedAt).getTime() : Infinity;
    const during = fuel.transactions.filter((f) => {
      const at = new Date(f.filledAt).getTime();
      return at >= from && at < to;
    });
    return during.length
      ? { ...stage, refuels: during, refuelLitres: Math.round(during.reduce((s, f) => s + (f.litres || 0), 0) * 100) / 100 }
      : stage;
  });
}

/** GET /fleet/trips/:id/timeline */
export const getTripTimeline = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);

  const [route, targets, vehicle, trailer, driver, coordinator, fuelByTrip] = await Promise.all([
    trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId } }) : null,
    trip.routeId ? prisma.routeStageTarget.findMany({ where: { routeId: trip.routeId } }) : [],
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { id: true, registrationNumber: true } }) : null,
    trip.trailerId ? prisma.trailer.findUnique({ where: { id: trip.trailerId }, select: { id: true, registrationNumber: true } }) : null,
    trip.driverId ? prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { id: true, externalName: true, licenceName: true, operationalName: true } }) : null,
    trip.coordinatorId ? prisma.employee.findUnique({ where: { id: trip.coordinatorId }, select: { id: true, firstName: true, lastName: true } }) : null,
    fuelForTrips([req.params.id]),
  ]);

  const timeline = buildTripTimeline(trip, route, targets);
  const fuel = fuelByTrip.get(trip.id) || { transactions: [], requests: [], totalLitres: 0 };

  res.json({
    success: true,
    data: {
      trip: {
        id: trip.id, number: trip.number, status: trip.status,
        origin: trip.origin, destination: trip.destination,
        loadingPoint: trip.loadingPoint, offloadingPoint: trip.offloadingPoint,
      },
      route: route ? { id: route.id, name: route.name, isCrossBorder: route.isCrossBorder, overstayDays: route.overstayDays } : null,
      truck: vehicle?.registrationNumber || null,
      trailer: trailer?.registrationNumber || null,
      driver: driver ? (driver.operationalName || driver.externalName || driver.licenceName) : null,
      coordinator: coordinator ? [coordinator.firstName, coordinator.lastName].filter(Boolean).join(' ') : null,
      ...timeline,
      stages: placeFuelOnStages(timeline.stages, fuel),
      // The whole-journey view stays alongside the legs: a trip can be inside
      // every leg allowance and still be over the route's total.
      overstay: computeTripOverstay(trip, route),
      fuel: { totalLitres: Math.round(fuel.totalLitres * 100) / 100, transactions: fuel.transactions, requests: fuel.requests },
      // Configured by nobody means every leg reads NO_TARGET — say so plainly
      // rather than showing a timeline that can never be late.
      configured: targets.length > 0,
    },
  });
});

// ── Report ───────────────────────────────────────────────────────────────────

const avg = (values) => (values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100 : null);

/**
 * GET /fleet/reports/tat
 *
 * Turnaround across trips, grouped by leg and by whoever is being asked about
 * it — driver, coordinator, route or truck. The caller picks the lens; the
 * numbers underneath are the same ones the board and the alerts use.
 */
export const getTatReport = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.query.companyId || req.actingCompanyId);
  const { from, to, routeId, driverId, coordinatorId, vehicleId, status } = req.query;

  const where = {
    ...scope,
    deletedAt: null,
    ...(routeId ? { routeId } : {}),
    ...(driverId ? { driverId } : {}),
    ...(coordinatorId ? { coordinatorId } : {}),
    ...(vehicleId ? { vehicleId } : {}),
    ...(status ? { status: { in: String(status).split(',').map((s) => s.trim().toUpperCase()) } } : {}),
  };
  // Window on the journey's own start, not createdAt: a trip entered late but
  // run last month belongs in last month.
  if (from || to) {
    where.OR = [
      { actualDeparture: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } },
      { actualDeparture: null, createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } },
    ];
  }

  const trips = await prisma.trip.findMany({ where, orderBy: { actualDeparture: 'desc' }, take: 2000 });
  if (!trips.length) {
    return res.json({ success: true, data: { rows: [], byStage: [], byRoute: [], byDriver: [], byCoordinator: [], totals: { trips: 0 } } });
  }

  const ids = (key) => [...new Set(trips.map((t) => t[key]).filter(Boolean))];
  const [routes, targets, vehicles, drivers, coordinators, fuelByTrip] = await Promise.all([
    prisma.route.findMany({ where: { id: { in: ids('routeId') } } }),
    prisma.routeStageTarget.findMany({ where: { routeId: { in: ids('routeId') } } }),
    prisma.vehicle.findMany({ where: { id: { in: ids('vehicleId') } }, select: { id: true, registrationNumber: true } }),
    prisma.driverProfile.findMany({ where: { id: { in: ids('driverId') } }, select: { id: true, externalName: true, licenceName: true, operationalName: true } }),
    prisma.employee.findMany({ where: { id: { in: ids('coordinatorId') } }, select: { id: true, firstName: true, lastName: true } }),
    fuelForTrips(trips.map((t) => t.id)),
  ]);

  const routeById = new Map(routes.map((r) => [r.id, r]));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const driverById = new Map(drivers.map((d) => [d.id, d.operationalName || d.externalName || d.licenceName || 'Driver']));
  const coordinatorById = new Map(coordinators.map((c) => [c.id, [c.firstName, c.lastName].filter(Boolean).join(' ') || 'Coordinator']));
  const targetsByRoute = new Map();
  for (const t of targets) targetsByRoute.set(t.routeId, [...(targetsByRoute.get(t.routeId) || []), t]);

  const rows = [];
  const stageBuckets = new Map();
  const group = (map, key, label) => {
    if (!key) return null;
    if (!map.has(key)) map.set(key, { key, label, trips: 0, tat: [], variance: [], late: 0, breachedLegs: 0 });
    return map.get(key);
  };
  const byRoute = new Map(); const byDriver = new Map(); const byCoordinator = new Map();

  for (const trip of trips) {
    const route = trip.routeId ? routeById.get(trip.routeId) : null;
    const timeline = buildTripTimeline(trip, route, targetsByRoute.get(trip.routeId));
    const fuel = fuelByTrip.get(trip.id);

    for (const stage of timeline.stages) {
      if (stage.actualDays == null) continue;
      if (!stageBuckets.has(stage.stage)) {
        stageBuckets.set(stage.stage, { stage: stage.stage, label: stage.label, samples: [], over: [], late: 0, worstDays: 0, worstTrip: null });
      }
      const bucket = stageBuckets.get(stage.stage);
      bucket.samples.push(stage.actualDays);
      if (stage.targetDays != null) bucket.over.push(stage.overDays);
      if (stage.status === 'LATE' || stage.status === 'BREACHED') {
        bucket.late++;
        if (stage.overDays > bucket.worstDays) { bucket.worstDays = stage.overDays; bucket.worstTrip = trip.number; }
      }
    }

    const late = timeline.breachedStages.length > 0;
    for (const [map, key, label] of [
      [byRoute, trip.routeId, route?.name || 'Unrouted'],
      [byDriver, trip.driverId, driverById.get(trip.driverId)],
      [byCoordinator, trip.coordinatorId, coordinatorById.get(trip.coordinatorId)],
    ]) {
      const bucket = group(map, key, label);
      if (!bucket) continue;
      bucket.trips++;
      if (timeline.actualTatDays != null) bucket.tat.push(timeline.actualTatDays);
      if (timeline.varianceDays != null) bucket.variance.push(timeline.varianceDays);
      if (late) bucket.late++;
      bucket.breachedLegs += timeline.breachedStages.length;
    }

    rows.push({
      tripId: trip.id,
      number: trip.number,
      status: trip.status,
      route: route?.name || null,
      truck: trip.vehicleId ? vehicleById.get(trip.vehicleId)?.registrationNumber || null : null,
      driver: trip.driverId ? driverById.get(trip.driverId) : null,
      coordinator: trip.coordinatorId ? coordinatorById.get(trip.coordinatorId) : null,
      startedAt: timeline.startedAt,
      finishedAt: timeline.finishedAt,
      plannedTatDays: timeline.plannedTatDays,
      actualTatDays: timeline.actualTatDays,
      varianceDays: timeline.varianceDays,
      currentStage: timeline.currentStage,
      currentStatus: timeline.currentStatus,
      breachedStages: timeline.breachedStages,
      worstStage: timeline.worstStage,
      overstayReason: trip.overstayReason || null,
      overstayExplanation: trip.overstayExplanation || null,
      overstayReviewStatus: trip.overstayReviewStatus || null,
      refuelCount: fuel?.transactions?.length || 0,
      refuelLitres: fuel ? Math.round(fuel.totalLitres * 100) / 100 : 0,
      stages: timeline.stages.map((s) => ({ stage: s.stage, actualDays: s.actualDays, targetDays: s.targetDays, overDays: s.overDays, status: s.status })),
    });
  }

  const finish = (map) => [...map.values()]
    .map((b) => ({
      key: b.key, label: b.label, trips: b.trips,
      avgTatDays: avg(b.tat), avgVarianceDays: avg(b.variance),
      lateTrips: b.late, breachedLegs: b.breachedLegs,
      onTimeRate: b.trips ? Math.round(((b.trips - b.late) / b.trips) * 100) : null,
    }))
    .sort((a, b) => (b.avgVarianceDays ?? -Infinity) - (a.avgVarianceDays ?? -Infinity));

  res.json({
    success: true,
    data: {
      rows,
      byStage: [...stageBuckets.values()].map((b) => ({
        stage: b.stage, label: b.label, samples: b.samples.length,
        avgDays: avg(b.samples), avgOverDays: avg(b.over),
        lateCount: b.late,
        lateRate: b.samples.length ? Math.round((b.late / b.samples.length) * 100) : 0,
        worstDays: b.worstDays || null, worstTrip: b.worstTrip,
      })),
      byRoute: finish(byRoute),
      byDriver: finish(byDriver),
      byCoordinator: finish(byCoordinator),
      totals: {
        trips: rows.length,
        avgTatDays: avg(rows.map((r) => r.actualTatDays).filter((n) => n != null)),
        avgVarianceDays: avg(rows.map((r) => r.varianceDays).filter((n) => n != null)),
        lateTrips: rows.filter((r) => r.breachedStages.length).length,
        refuelLitres: Math.round(rows.reduce((sum, r) => sum + r.refuelLitres, 0) * 100) / 100,
      },
    },
  });
});

export default {
  getRouteStages, setRouteStages, listTripStages, getTripTimeline, getTatReport,
};
