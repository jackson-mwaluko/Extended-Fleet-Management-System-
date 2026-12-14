import prisma from '../../config/prisma.js';
import { recommendPaths, routeEconomics, saveRouteCharges, ROUTE_CHARGE_KINDS } from '../../services/finance/routeEconomics.service.js';
import { Prisma } from '@prisma/client';
import { parseRouteBorders } from '../../services/fleet/tripStages.service.js';
import { assertCoordinatorRoute } from '../../services/fleet/coordinatorTrucks.js';
import { coordinatorTruckIds } from '../../services/fleet/coordinatorTrucks.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, fleetScopeWhere } from '../../utils/fleetAccess.js';
import { logActivity } from '../../utils/activity.js';
import { computeTripOverstay, OVERSTAY_ACTIVE_STATUSES, DELAY_REASONS } from '../../services/fleet/overstay.service.js';
import { notify } from '../../services/notification.service.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { parseRouteRestStops } from '../../services/fleet/routeRestStops.js';
import { syncCargoRoutes } from '../../services/fleet/cargoRouteSync.service.js';
import { CARGO_KIND } from '../../services/fleet/cargoMovement.service.js';
import { routeBetween, routeEnds } from '../../services/fleet/routePlaces.service.js';
import { linkPointStations } from '../../services/fuel/station.service.js';

const pointData = (p, companyId, userId, sequence) => ({
  companyId, sequence: Number(p.sequence ?? sequence), locationName: p.locationName,
  region: p.region || null, country: p.country || null,
  distanceFromOriginKm: p.distanceFromOriginKm ?? null, expectedLitres: p.expectedLitres ?? null,
  stationName: p.stationName || null, stationId: p.stationId || null, notes: p.notes || null, createdById: userId,
  // The fuel price at this station, so the route's fuel cost is what it really pays.
  pricePerLitre: p.pricePerLitre === '' || p.pricePerLitre == null ? null : Number(p.pricePerLitre),
  currency: p.pricePerLitre ? String(p.currency || 'TZS').toUpperCase().slice(0, 3) : null,
});

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

export const listRoutes = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  // Cargo shipments (allocated or imported) carry their route as text; make sure each pair has a Route.
  await syncCargoRoutes(scope, req.user.id).catch(() => null);
  const rows = await prisma.route.findMany({ where: { ...scope, isActive: req.query.includeInactive === 'true' ? undefined : true }, include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } }, orderBy: { name: 'asc' } });
  const usage = rows.length ? await prisma.trip.groupBy({
    by: ['routeId', 'direction'],
    where: { routeId: { in: rows.map((r) => r.id) }, tripKind: CARGO_KIND, deletedAt: null },
    _count: { _all: true },
    _max: { allocationDate: true },
  }) : [];
  const stats = new Map();
  for (const u of usage) {
    const s = stats.get(u.routeId) || { shipmentCount: 0, directions: [], lastShipmentAt: null };
    s.shipmentCount += u._count._all;
    if (u.direction && !s.directions.includes(u.direction)) s.directions.push(u.direction);
    if (u._max.allocationDate && (!s.lastShipmentAt || u._max.allocationDate > s.lastShipmentAt)) s.lastShipmentAt = u._max.allocationDate;
    stats.set(u.routeId, s);
  }
  // A route is a return leg when its reverse (destination → origin) also exists.
  const pairs = new Set(rows.map((r) => `${r.companyId}|${(r.origin || '').toUpperCase()}|${(r.destination || '').toUpperCase()}`));
  const data = rows.map((r) => ({
    ...r,
    shipmentCount: 0,
    directions: [],
    lastShipmentAt: null,
    ...stats.get(r.id),
    hasReturn: !!(r.origin && r.destination && pairs.has(`${r.companyId}|${r.destination.toUpperCase()}|${r.origin.toUpperCase()}`)),
  }));
  res.json({ success: true, data });
});

/** The crossings from the form, tidied; a bad shape is a 400, not a crash. */
function bordersFrom(value) {
  try { return parseRouteBorders(value) ?? Prisma.JsonNull; }
  catch (e) { throw ApiError.badRequest(e.message); }
}

export const createRoute = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  if (!req.body.name) throw ApiError.badRequest('Route name is required');
  // Stations typed here and in the Fuel module share one list: a known name links to it.
  const points = Array.isArray(req.body.refuelPoints) ? (await linkPointStations(companyId, req.body.refuelPoints.filter((p) => p.locationName || p.stationName))).filter((p) => p.locationName) : [];
  const complianceOperation = req.body.complianceOperation || (req.body.isCrossBorder ? 'CROSS_BORDER' : 'LOCAL');
  // The two ends become places (created if new), so shipments and rates find this route.
  const ends = await routeEnds(companyId, { origin: req.body.origin || null, destination: req.body.destination || null }, { userId: req.user.id });
  const row = await prisma.route.create({ data: {
    companyId, name: req.body.name, ...ends,
    distanceKm: req.body.distanceKm ?? null, expectedHours: req.body.expectedHours ?? null,
    restStops: parseRouteRestStops(req.body.restStops ?? []),
    // Transit routes list their border crossings (Tunduma → Nakonde…); a local route has none.
    borders: ['CROSS_BORDER', 'TRANSIT'].includes(complianceOperation) ? bordersFrom(req.body.borders) : Prisma.JsonNull,
    overstayDays: req.body.overstayDays ?? null, warningDays: req.body.warningDays ?? null,
    isCrossBorder: ['CROSS_BORDER', 'TRANSIT'].includes(complianceOperation), complianceOperation, fuelStandardKmPerL: req.body.fuelStandardKmPerL ?? null,
    plannedFuelLitres: req.body.plannedFuelLitres === '' || req.body.plannedFuelLitres == null ? null : Number(req.body.plannedFuelLitres),
    mileageRate: req.body.mileageRate ?? null, allowanceRate: req.body.allowanceRate ?? null,
    currency: req.body.currency || 'TZS', createdById: req.user.id,
    isActive: req.body.isActive !== false,
    refuelPoints: { create: points.map((p, i) => pointData(p, companyId, req.user.id, i + 1)) },
  }, include: { refuelPoints: { orderBy: { sequence: 'asc' } } } });
  // Tolls, toll gates, weighbridges and other charges on the way: they cost every trip on the route.
  if (Array.isArray(req.body.charges)) await saveRouteCharges(prisma, { companyId, routeId: row.id, charges: req.body.charges, userId: req.user.id });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Route', entityId: row.id, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const updateRoute = asyncHandler(async (req, res) => {
  const existing = await prisma.route.findUnique({ where: { id: req.params.id } });
  if (!existing) throw ApiError.notFound('Route not found');
  await guard(req, existing.companyId);
  assertCoordinatorRoute(req.user, existing);
  const allowed = ['name', 'origin', 'destination', 'distanceKm', 'expectedHours', 'overstayDays', 'warningDays', 'isCrossBorder', 'complianceOperation', 'fuelStandardKmPerL', 'plannedFuelLitres', 'mileageRate', 'allowanceRate', 'currency', 'isActive'];
  const data = {}; for (const key of allowed) if (key in req.body) data[key] = req.body[key];
  if ('restStops' in req.body) data.restStops = parseRouteRestStops(req.body.restStops);
  if ('complianceOperation' in data) data.isCrossBorder = ['CROSS_BORDER', 'TRANSIT'].includes(data.complianceOperation);
  if ('borders' in req.body) data.borders = bordersFrom(req.body.borders);
  // A route made local has no border crossings.
  if (data.isCrossBorder === false) data.borders = Prisma.JsonNull;
  if ('origin' in data || 'destination' in data) {
    const ends = await routeEnds(existing.companyId, { origin: 'origin' in data ? data.origin : undefined, destination: 'destination' in data ? data.destination : undefined }, { userId: req.user.id });
    for (const [k, v] of Object.entries(ends)) if (v !== undefined) data[k] = v;
  }
  const points = Array.isArray(req.body.refuelPoints) ? (await linkPointStations(existing.companyId, req.body.refuelPoints.filter((p) => p.locationName || p.stationName))).filter((p) => p.locationName) : null;
  const row = await prisma.$transaction(async (tx) => {
    await tx.route.update({ where: { id: existing.id }, data });
    if (points) {
      await tx.routeRefuelPoint.deleteMany({ where: { routeId: existing.id } });
      if (points.length) await tx.routeRefuelPoint.createMany({ data: points.map((p, i) => ({ ...pointData(p, existing.companyId, req.user.id, i + 1), routeId: existing.id })) });
    }
    if (Array.isArray(req.body.charges)) await saveRouteCharges(tx, { companyId: existing.companyId, routeId: existing.id, charges: req.body.charges, userId: req.user.id });
    return tx.route.findUnique({ where: { id: existing.id }, include: { refuelPoints: { orderBy: { sequence: 'asc' } } } });
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Route', entityId: row.id, ipAddress: req.ip });
  res.json({ success: true, data: row });
});

// V33 — set ONLY the overstay policy on a route. Separate from full route
// management so Transport Coordinators (who don't manage routes) can still tune
// the days that start counting an overstay for their operations.
export const setRouteOverstay = asyncHandler(async (req, res) => {
  const existing = await prisma.route.findUnique({ where: { id: req.params.id } });
  if (!existing) throw ApiError.notFound('Route not found');
  await guard(req, existing.companyId);
  assertCoordinatorRoute(req.user, existing);

  const clampDays = (v) => {
    if (v === null || v === '' || v === undefined) return null;
    const n = Math.trunc(Number(v));
    if (Number.isNaN(n) || n < 0) throw ApiError.badRequest('Overstay days must be a whole number of days (0 or more)');
    if (n > 365) throw ApiError.badRequest('Overstay days cannot exceed 365');
    return n;
  };

  const data = {};
  if ('overstayDays' in req.body) data.overstayDays = clampDays(req.body.overstayDays);
  if ('warningDays' in req.body) data.warningDays = clampDays(req.body.warningDays);
  if (data.overstayDays != null && data.warningDays != null && data.warningDays > data.overstayDays) {
    throw ApiError.badRequest('Warning days cannot be greater than overstay days');
  }
  if (!Object.keys(data).length) throw ApiError.badRequest('Provide overstayDays and/or warningDays');

  const row = await prisma.route.update({ where: { id: existing.id }, data, include: { refuelPoints: { orderBy: { sequence: 'asc' } } } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'RouteOverstay', entityId: row.id, metadata: data, ipAddress: req.ip });
  res.json({ success: true, data: row });
});

// V34 — resolve the driver + coordinator user IDs behind a trip, for notifying.
async function tripPeopleUserIds(trip) {
  const out = { driverUserId: null, coordinatorUserId: null };
  if (trip.driverId) {
    const dp = await prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { employee: { select: { userId: true } } } });
    out.driverUserId = dp?.employee?.userId || null;
  }
  if (trip.coordinatorId) {
    const emp = await prisma.employee.findUnique({ where: { id: trip.coordinatorId }, select: { userId: true } });
    out.coordinatorUserId = emp?.userId || null;
  }
  return out;
}

// V34 — driver submits (or resubmits) the reason a trip is delayed/overstaying.
export const submitOverstayExplanation = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  if (!canAccessFleetCompany(req.user, trip.companyId)) throw ApiError.forbidden('No access to this trip');

  // A driver may only explain their own trip; managers/TC can also record it.
  if (req.user.role === 'DRIVER') {
    const myDriverId = await resolveDriverProfileId(req.user.id);
    if (!myDriverId || myDriverId !== trip.driverId) throw ApiError.forbidden('You can only explain your own trip');
  }

  const reason = String(req.body.reason || '').trim();
  const explanation = String(req.body.explanation || '').trim();
  if (!reason) throw ApiError.badRequest('Choose a delay reason');
  if (explanation.length < 3) throw ApiError.badRequest('Add a short explanation of the delay');
  if (!DELAY_REASONS.includes(reason)) throw ApiError.badRequest('Unknown delay reason');

  const row = await prisma.trip.update({ where: { id: trip.id }, data: {
    overstayReason: reason, overstayExplanation: explanation, overstayExplainedAt: new Date(),
    overstayReviewStatus: 'PENDING_REVIEW', overstayReviewNote: null, overstayReviewedAt: null, overstayReviewedById: null,
  } });

  const people = await tripPeopleUserIds(trip);
  if (people.coordinatorUserId) {
    await notify({ userId: people.coordinatorUserId, type: 'FLEET', severity: 'ACTION_REQUIRED',
      title: `Delay explanation to review — ${trip.number}`,
      message: `The driver explained the delay on trip ${trip.number}: ${reason.replace(/_/g, ' ').toLowerCase()}. Review and accept or return it.`,
      link: '/fleet/overstay', groupKey: `overstay-review-${trip.id}` });
  }
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TripOverstayExplanation', entityId: trip.id, metadata: { reason }, ipAddress: req.ip });
  res.json({ success: true, data: row });
});

// V34 — TC/TM/OM accepts the explanation or returns it for clarification.
export const reviewOverstayExplanation = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  if (!canAccessFleetCompany(req.user, trip.companyId)) throw ApiError.forbidden('No access to this trip');

  const action = String(req.body.action || '').toUpperCase();
  const note = String(req.body.note || '').trim();
  if (!['ACCEPT', 'RETURN'].includes(action)) throw ApiError.badRequest('Action must be ACCEPT or RETURN');
  if (action === 'RETURN' && note.length < 3) throw ApiError.badRequest('Add a note telling the driver what to clarify');
  if (!trip.overstayExplanation) throw ApiError.badRequest('There is no explanation to review yet');

  const row = await prisma.trip.update({ where: { id: trip.id }, data: {
    overstayReviewStatus: action === 'ACCEPT' ? 'ACCEPTED' : 'RETURNED',
    overstayReviewNote: note || null, overstayReviewedAt: new Date(), overstayReviewedById: req.user.id,
  } });

  const people = await tripPeopleUserIds(trip);
  if (people.driverUserId) {
    await notify({ userId: people.driverUserId, type: 'FLEET',
      severity: action === 'RETURN' ? 'ACTION_REQUIRED' : 'INFO',
      title: action === 'ACCEPT' ? `Delay explanation accepted — ${trip.number}` : `Delay explanation returned — ${trip.number}`,
      message: action === 'ACCEPT'
        ? `Your delay explanation for trip ${trip.number} was accepted.`
        : `Your delay explanation for trip ${trip.number} needs more detail: ${note}`,
      link: '/fleet/my-truck', groupKey: `overstay-driver-${trip.id}` });
  }
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TripOverstayReview', entityId: trip.id, metadata: { action }, ipAddress: req.ip });
  res.json({ success: true, data: row });
});

// V33 — active trips with their live overstay status, for TC/TM/OM oversight.
export const listActiveOverstay = asyncHandler(async (req, res) => {
  const where = await fleetScopeWhere(req.user, req.actingCompanyId);
  const ownTrucks = await coordinatorTruckIds(req.user); // a coordinator: only their trucks
  const trips = await prisma.trip.findMany({
    where: { ...where, ...(ownTrucks ? { vehicleId: { in: ownTrucks } } : {}), deletedAt: null, status: { in: OVERSTAY_ACTIVE_STATUSES } },
    orderBy: { actualDeparture: 'asc' }, take: 500,
  });
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const driverIds = [...new Set(trips.map((t) => t.driverId).filter(Boolean))];
  const [routes, vehicles, drivers] = await Promise.all([
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, operationalName: true, externalName: true } }) : [],
  ]);
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));
  const driverMap = new Map(drivers.map((d) => [d.id, d]));
  // What the Transport Coordinators recorded about these trips on their overstay register.
  const tcRecords = trips.length ? await prisma.fleetOverstayRecord.findMany({
    where: { tripId: { in: trips.map((t) => t.id) }, status: 'OPEN' },
    select: { id: true, tripId: true, category: true, reason: true, location: true, startedAt: true, expectedClearAt: true },
    orderBy: { startedAt: 'desc' },
  }).catch(() => []) : [];

  const rows = trips.map((t) => {
    const route = t.routeId ? routeMap.get(t.routeId) : null;
    const overstay = computeTripOverstay(t, route);
    return {
      records: tcRecords.filter((r) => r.tripId === t.id),
      id: t.id, number: t.number, status: t.status,
      routeName: route?.name || [t.origin, t.destination].filter(Boolean).join(' → ') || 'Custom route',
      vehicle: t.vehicleId ? vehicleMap.get(t.vehicleId) || null : null,
      driver: t.driverId ? driverMap.get(t.driverId) || null : null,
      startAt: t.actualDeparture || t.expectedDeparture || t.createdAt,
      overstay,
    };
  }).filter((r) => r.overstay.configured);

  const rank = { CRITICAL_OVERSTAY: 0, OVERSTAY: 1, WARNING: 2, ON_TRACK: 3, NOT_STARTED: 4 };
  rows.sort((a, b) => (rank[a.overstay.status] ?? 9) - (rank[b.overstay.status] ?? 9) || (b.overstay.daysOverstay - a.overstay.daysOverstay));

  const summary = rows.reduce((acc, r) => { acc[r.overstay.status] = (acc[r.overstay.status] || 0) + 1; return acc; }, {});
  res.json({ success: true, data: rows, meta: { summary, total: rows.length } });
});

// V34 — route & driver performance analytics: on-time %, overstay counts and
// worst-offender rankings, computed across completed and active trips.
export const overstayAnalytics = asyncHandler(async (req, res) => {
  const where = await fleetScopeWhere(req.user, req.actingCompanyId);
  const ownTrucks = await coordinatorTruckIds(req.user); // a coordinator: only their trucks
  const trips = await prisma.trip.findMany({
    where: { ...where, ...(ownTrucks ? { vehicleId: { in: ownTrucks } } : {}), deletedAt: null, routeId: { not: null } },
    orderBy: { createdAt: 'desc' }, take: 2000,
  });
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const driverIds = [...new Set(trips.map((t) => t.driverId).filter(Boolean))];
  const [routes, drivers] = await Promise.all([
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, operationalName: true, externalName: true } }) : [],
  ]);
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const driverMap = new Map(drivers.map((d) => [d.id, d]));

  const DAY = 86400000;
  const routeAgg = new Map();
  const driverAgg = new Map();
  let totalConsidered = 0; let totalOnTime = 0; let totalOverstay = 0;

  for (const t of trips) {
    const route = routeMap.get(t.routeId);
    const os = computeTripOverstay(t, route);
    if (!os.configured || os.status === 'NOT_STARTED') continue;
    totalConsidered++;
    const isOverstay = os.status === 'OVERSTAY';
    const onTime = !isOverstay && os.status !== 'WARNING' ? 1 : (isOverstay ? 0 : 1); // WARNING still within limit → on time
    if (isOverstay) totalOverstay++; else totalOnTime += 1;

    const startMs = new Date(os.startAt).getTime();
    const endMs = os.done ? new Date(t.actualArrival || t.updatedAt).getTime() : Date.now();
    const durationDays = Math.max(0, (endMs - startMs) / DAY);

    const rk = t.routeId;
    const ra = routeAgg.get(rk) || { id: rk, name: route?.name || 'Route', trips: 0, overstay: 0, durationSum: 0, overstayDaysSum: 0 };
    ra.trips++; if (isOverstay) { ra.overstay++; ra.overstayDaysSum += os.daysOverstay; } ra.durationSum += durationDays;
    routeAgg.set(rk, ra);

    if (t.driverId) {
      const driver = driverMap.get(t.driverId);
      const dk = t.driverId;
      const name = driver?.displayName || driver?.operationalName || driver?.externalName || 'Driver';
      const da = driverAgg.get(dk) || { id: dk, name, trips: 0, overstay: 0, overstayDaysSum: 0 };
      da.trips++; if (isOverstay) { da.overstay++; da.overstayDaysSum += os.daysOverstay; }
      driverAgg.set(dk, da);
    }
  }

  const pct = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
  const routeRows = [...routeAgg.values()].map((r) => ({
    id: r.id, name: r.name, trips: r.trips, overstay: r.overstay,
    onTimePct: pct(r.trips - r.overstay, r.trips),
    avgDurationDays: r.trips ? Math.round((r.durationSum / r.trips) * 10) / 10 : 0,
    avgOverstayDays: r.overstay ? Math.round((r.overstayDaysSum / r.overstay) * 10) / 10 : 0,
  }));
  const driverRows = [...driverAgg.values()].map((d) => ({
    id: d.id, name: d.name, trips: d.trips, overstay: d.overstay,
    onTimePct: pct(d.trips - d.overstay, d.trips),
    avgOverstayDays: d.overstay ? Math.round((d.overstayDaysSum / d.overstay) * 10) / 10 : 0,
    // Simple 90-day-style risk banding by overstay count.
    risk: d.overstay >= 4 ? 'HIGH' : d.overstay >= 2 ? 'MEDIUM' : 'LOW',
  }));

  const mostDelayedRoutes = [...routeRows].sort((a, b) => b.overstay - a.overstay || (a.onTimePct ?? 100) - (b.onTimePct ?? 100)).slice(0, 8);
  const bestRoutes = [...routeRows].filter((r) => r.trips >= 1).sort((a, b) => (b.onTimePct ?? 0) - (a.onTimePct ?? 0)).slice(0, 8);
  const riskDrivers = [...driverRows].sort((a, b) => b.overstay - a.overstay).slice(0, 12);

  res.json({ success: true, data: {
    overall: { trips: totalConsidered, onTime: totalOnTime, overstay: totalOverstay, onTimePct: pct(totalOnTime, totalConsidered) },
    mostDelayedRoutes, bestRoutes, riskDrivers,
  } });
});

/** GET /fleet/routes/between?loadingLocationId&destinationLocationId — the route a shipment between two places would take. */
export const getRouteBetween = asyncHandler(async (req, res) => {
  const companyId = req.query.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const route = await routeBetween(companyId, {
    loadingLocationId: req.query.loadingLocationId, destinationLocationId: req.query.destinationLocationId,
    loadingPoint: req.query.loadingPoint, offloadingPoint: req.query.offloadingPoint,
  });
  if (!route) return res.json({ success: true, data: null });
  const [refuelPoints, stageTargets] = await Promise.all([
    prisma.routeRefuelPoint.count({ where: { routeId: route.id, isActive: true } }),
    prisma.routeStageTarget.count({ where: { routeId: route.id } }).catch(() => 0),
  ]);
  res.json({ success: true, data: { ...route, refuelPointCount: refuelPoints, stageTargetCount: stageTargets, restStopCount: Array.isArray(route.restStops) ? route.restStops.length : 0 } });
});

/* ── Route economics & path recommendation ─────────────────────────────────── */

// Who may see predicted income and contribution (others see costs only).
const INCOME_ROLES = ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
function costsOnly(eco) {
  return { ...eco, income: null, incomeDetail: [], contribution: null, marginPct: null, revenuePerKm: null, history: eco.history ? { ...eco.history, revenuePerTrip: null, contributionPerTrip: null } : null, incomeHidden: true };
}
const shape = (req, eco) => (INCOME_ROLES.includes(req.user.role) ? eco : costsOnly(eco));

/** Cost (and, for managers, income) of a route as typed on the form. */
export const previewRouteEconomics = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId || req.user.companyId;
  await guard(req, companyId);
  const eco = await routeEconomics({ ...req.body, companyId });
  res.json({ success: true, data: { ...shape(req, eco), chargeKinds: ROUTE_CHARGE_KINDS } });
});

/** Every saved path between the two places, ranked, with the recommended one. */
export const recommendRoute = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId || req.user.companyId;
  await guard(req, companyId);
  if (!req.body.origin || !req.body.destination) throw ApiError.badRequest('Choose the origin and destination');
  // For a shipment: its client's rate and its payload (tonnes) price the options.
  const result = await recommendPaths({ companyId, origin: req.body.origin, destination: req.body.destination, draft: req.body.draft || null, clientId: req.body.clientId || null, tonnes: req.body.tonnes || null });
  const canSee = INCOME_ROLES.includes(req.user.role);
  res.json({
    success: true,
    data: {
      ...result,
      paths: result.paths.map((p) => ({ ...p, economics: shape(req, p.economics), score: canSee ? p.score : { ...p.score, contribution: null, perDay: null } })),
      recommended: result.recommended && !canSee ? { ...result.recommended, reasons: result.recommended.reasons.filter((r) => !/contribution|per trip than/i.test(r)) } : result.recommended,
      incomeHidden: !canSee,
    },
  });
});

/** A route's own standard charges, for the edit form. */
/** The route's refuelling points with their fuel prices, in order (for issuing fuel on a trip). */
export const listRouteRefuelPoints = asyncHandler(async (req, res) => {
  const route = await prisma.route.findUnique({ where: { id: req.params.id } });
  if (!route) throw ApiError.notFound('Route not found');
  await guard(req, route.companyId);
  const rows = await prisma.routeRefuelPoint.findMany({ where: { routeId: route.id, isActive: true }, orderBy: { sequence: 'asc' } });
  res.json({
    success: true,
    data: rows.map((p) => ({
      id: p.id, sequence: p.sequence, locationName: p.locationName, stationName: p.stationName || null, stationId: p.stationId || null,
      expectedLitres: p.expectedLitres == null ? null : Number(p.expectedLitres),
      pricePerLitre: p.pricePerLitre == null ? null : Number(p.pricePerLitre),
      currency: p.currency || null,
      distanceFromOriginKm: p.distanceFromOriginKm == null ? null : Number(p.distanceFromOriginKm),
    })),
  });
});

export const listRouteCharges = asyncHandler(async (req, res) => {
  const route = await prisma.route.findUnique({ where: { id: req.params.id } });
  if (!route) throw ApiError.notFound('Route not found');
  await guard(req, route.companyId);
  const rows = await prisma.routeChargeTemplate.findMany({ where: { routeId: route.id, clientId: null, isActive: true }, orderBy: { sequence: 'asc' } });
  // With ?tripId, each charge says whether it is already paid on that trip.
  const recorded = new Map();
  if (req.query.tripId) {
    const paid = await prisma.tripExpense.findMany({
      where: { tripId: String(req.query.tripId), routeChargeId: { in: rows.map((r) => r.id) }, status: { notIn: ['REJECTED'] } },
      select: { id: true, routeChargeId: true, status: true, amount: true, currency: true, expenseDate: true, createdAt: true },
    }).catch(() => []);
    for (const e of paid) recorded.set(e.routeChargeId, { id: e.id, status: e.status, amount: Number(e.amount), currency: e.currency, date: e.expenseDate || e.createdAt });
  }
  res.json({ success: true, data: rows.map((r) => ({
    id: r.id, code: r.code, label: r.label, location: r.location, basis: r.basis, amount: Number(r.amount), currency: r.currency,
    fixed: ['PER_TRIP', 'PER_CROSSING'].includes(r.basis || 'PER_TRIP'),
    recorded: recorded.get(r.id) || null,
  })) });
});
