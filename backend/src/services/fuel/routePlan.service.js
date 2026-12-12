/*
 * Route fuel plans: the total fuel a trip on a route needs, and where it refuels.
 *
 * The fuel team keeps these up to date from the Fuel module. They are what
 * fuel allocation uses: a new trip on the route is allocated the route total
 * (trip.service), and its refuelling stops are copied from the route.
 *
 * Saving a plan also brings upcoming trips on the route into line — trips that
 * have not left and have had no fuel issued — so Fleet, the fuel boards, the
 * coordinator and the driver all see the same plan. A trip whose allocation
 * was changed by hand keeps it.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { round2 } from '../finance/money.js';
import { currentPrices } from './price.service.js';
import { linkPointStations } from './station.service.js';

/** Trips that have not left yet: their plan can still change. */
export const UPCOMING_TRIP_STATUSES = ['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'ALLOCATED', 'LOADING', 'LOADED'];

const num = (v) => (v == null || v === '' ? null : Number(v));
const sumLitres = (points) => round2(points.reduce((t, p) => t + (Number(p.expectedLitres) || 0), 0));

/** Every active route of a company with its fuel plan, refuel points and what the plan implies. */
export async function listRoutePlans(companyId) {
  const [routes, stations, prices] = await Promise.all([
    prisma.route.findMany({
      where: { companyId, isActive: true },
      include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } },
      orderBy: { name: 'asc' },
    }),
    prisma.fuelStation.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, region: true, country: true } }),
    currentPrices(companyId).catch(() => []),
  ]);
  const stationBy = new Map(stations.map((s) => [s.id, s]));
  const priceBy = new Map((prices || []).filter((p) => p.stationId).map((p) => [p.stationId, p]));
  const upcoming = routes.length ? await prisma.trip.groupBy({
    by: ['routeId'], where: { companyId, routeId: { in: routes.map((r) => r.id) }, status: { in: UPCOMING_TRIP_STATUSES } }, _count: { _all: true },
  }).catch(() => []) : [];
  const upcomingBy = new Map(upcoming.map((g) => [g.routeId, g._count._all]));

  return routes.map((r) => {
    const points = r.refuelPoints.map((p) => {
      const station = p.stationId ? stationBy.get(p.stationId) : null;
      const price = p.stationId ? priceBy.get(p.stationId) : null;
      return {
        id: p.id, sequence: p.sequence, locationName: p.locationName, region: p.region, country: p.country,
        stationId: p.stationId, stationName: station?.name || p.stationName || null,
        distanceFromOriginKm: num(p.distanceFromOriginKm), expectedLitres: num(p.expectedLitres), notes: p.notes,
        // The point's own price (what Fleet entered), else the station's current price.
        pricePerLitre: num(p.pricePerLitre) ?? (price ? Number(price.pricePerLitre) : null),
        currency: (num(p.pricePerLitre) != null ? p.currency : price?.currency) || r.currency,
        stationPrice: price ? { pricePerLitre: Number(price.pricePerLitre), currency: price.currency } : null,
      };
    });
    const pointsLitres = sumLitres(points);
    const planned = num(r.plannedFuelLitres);
    const kmPerL = num(r.fuelStandardKmPerL);
    const distance = num(r.distanceKm);
    return {
      id: r.id, name: r.name, origin: r.origin, destination: r.destination, distanceKm: distance, fuelStandardKmPerL: kmPerL,
      isCrossBorder: r.isCrossBorder, currency: r.currency, updatedAt: r.updatedAt,
      plannedFuelLitres: planned,
      // What a new trip on the route is allocated.
      allocationLitres: planned ?? (pointsLitres > 0 ? pointsLitres : null),
      pointsLitres,
      unassignedLitres: planned != null ? round2(planned - pointsLitres) : null,
      expectedFromDistanceLitres: distance && kmPerL ? round2(distance / kmPerL) : null,
      upcomingTrips: upcomingBy.get(r.id) || 0,
      refuelPoints: points,
    };
  });
}

function cleanPoint(p, i) {
  const stationName = p.stationName ? String(p.stationName).trim().slice(0, 200) : null;
  const locationName = String(p.locationName || '').trim();
  if (!locationName && !stationName) throw ApiError.badRequest(`Refuel point ${i + 1}: give the place or the station`);
  const expectedLitres = num(p.expectedLitres);
  if (expectedLitres != null && !(expectedLitres >= 0)) throw ApiError.badRequest(`Refuel point ${i + 1}: litres must be zero or more`);
  const km = num(p.distanceFromOriginKm);
  if (km != null && !(km >= 0)) throw ApiError.badRequest(`Refuel point ${i + 1}: distance must be zero or more`);
  const price = p.pricePerLitre === undefined ? undefined : num(p.pricePerLitre);
  if (price != null && !(price > 0)) throw ApiError.badRequest(`Refuel point ${i + 1}: price per litre must be above zero`);
  return {
    stationName, pricePerLitre: price, currency: p.currency ? String(p.currency).toUpperCase().slice(0, 3) : undefined,
    id: p.id || null, locationName: locationName.slice(0, 200), region: p.region ? String(p.region).slice(0, 100) : null, country: p.country ? String(p.country).slice(0, 100) : null,
    stationId: p.stationId || null, distanceFromOriginKm: km, expectedLitres, notes: p.notes ? String(p.notes).slice(0, 500) : null,
  };
}

/**
 * Save a route's fuel plan: total litres and refuelling points (in order).
 * Points the body leaves out are retired (kept for history, no longer used).
 */
export async function saveRoutePlan(companyId, routeId, body, userId) {
  const route = await prisma.route.findFirst({ where: { id: routeId, companyId, isActive: true }, include: { refuelPoints: { where: { isActive: true } } } });
  if (!route) throw ApiError.notFound('Route not found');
  const planned = body.plannedFuelLitres === '' || body.plannedFuelLitres == null ? null : Number(body.plannedFuelLitres);
  if (planned != null && !(planned > 0)) throw ApiError.badRequest('Total fuel must be above zero, or empty to use the sum of the refuel points');
  // Same station list as Fleet: a typed name that is already a station links to it; a new name is kept as typed.
  const cleaned = (Array.isArray(body.refuelPoints) ? body.refuelPoints : []).map(cleanPoint);
  const given = [...new Set(cleaned.map((p) => p.stationId).filter(Boolean))];
  if (given.length) {
    const mine = await prisma.fuelStation.findMany({ where: { id: { in: given }, companyId }, select: { id: true } });
    const ok = new Set(mine.map((m) => m.id));
    if (given.some((id) => !ok.has(id))) throw ApiError.badRequest('A refuel point uses a station that is not in this company’s list');
  }
  const points = (await linkPointStations(companyId, cleaned)).map((p) => ({ ...p, locationName: String(p.locationName || '').slice(0, 200) }));
  const pointsLitres = sumLitres(points);
  if (planned != null && pointsLitres > planned + 0.01) throw ApiError.badRequest(`The refuel points add up to ${pointsLitres} L, more than the route total of ${planned} L`);

  const stationIds = [...new Set(points.map((p) => p.stationId).filter(Boolean))];
  const stations = stationIds.length ? await prisma.fuelStation.findMany({ where: { id: { in: stationIds }, companyId }, select: { id: true, name: true, region: true, country: true } }) : [];
  const stationBy = new Map(stations.map((s) => [s.id, s]));
  for (const p of points) if (p.stationId && !stationBy.has(p.stationId)) throw ApiError.badRequest('A refuel point uses a station that is not in this company’s list');
  const known = new Map(route.refuelPoints.map((p) => [p.id, p]));
  for (const p of points) if (p.id && !known.has(p.id)) throw ApiError.badRequest('A refuel point does not belong to this route');

  const oldAllocation = num(route.plannedFuelLitres) ?? (sumLitres(route.refuelPoints) || null);
  const newAllocation = planned ?? (pointsLitres > 0 ? pointsLitres : null);

  const result = await prisma.$transaction(async (tx) => {
    // Free the sequence numbers first (unique per route), then write in order.
    const all = await tx.routeRefuelPoint.findMany({ where: { routeId }, select: { id: true } });
    for (const [i, p] of all.entries()) {
      // eslint-disable-next-line no-await-in-loop
      await tx.routeRefuelPoint.update({ where: { id: p.id }, data: { sequence: -(i + 1) } });
    }
    const kept = new Set();
    const saved = [];
    for (const [i, p] of points.entries()) {
      const station = p.stationId ? stationBy.get(p.stationId) : null;
      const data = {
        sequence: i + 1, locationName: p.locationName, region: p.region ?? station?.region ?? null, country: p.country ?? station?.country ?? null,
        stationId: p.stationId, stationName: station?.name || p.stationName || null, distanceFromOriginKm: p.distanceFromOriginKm, expectedLitres: p.expectedLitres, notes: p.notes, isActive: true,
        // The price at this point, as Fleet keeps it (left alone when the plan does not send one).
        ...(p.pricePerLitre !== undefined ? { pricePerLitre: p.pricePerLitre, currency: p.pricePerLitre == null ? null : (p.currency || route.currency || 'TZS') } : {}),
      };
      // eslint-disable-next-line no-await-in-loop
      const row = p.id
        ? await tx.routeRefuelPoint.update({ where: { id: p.id }, data })
        : await tx.routeRefuelPoint.create({ data: { currency: route.currency, ...data, companyId, routeId, createdById: userId } });
      kept.add(row.id);
      saved.push(row);
    }
    // Retired points keep a negative sequence so they never clash with live ones.
    await tx.routeRefuelPoint.updateMany({ where: { routeId, id: { notIn: [...kept] }, isActive: true }, data: { isActive: false } });
    await tx.route.update({ where: { id: routeId }, data: { plannedFuelLitres: planned } });

    // Upcoming trips on this route, with no fuel issued yet, take the new plan.
    const trips = await tx.trip.findMany({ where: { companyId, routeId, status: { in: UPCOMING_TRIP_STATUSES } }, select: { id: true, fuelAllocationLitres: true } });
    const issued = trips.length ? await tx.fuelTransaction.groupBy({ by: ['tripId'], where: { tripId: { in: trips.map((t) => t.id) } }, _sum: { litres: true } }) : [];
    const fuelled = new Set(issued.filter((g) => Number(g._sum.litres || 0) > 0).map((g) => g.tripId));
    let updatedTrips = 0;
    for (const t of trips) {
      if (fuelled.has(t.id)) continue;
      const current = num(t.fuelAllocationLitres);
      // A hand-set allocation (different from the route's old one) is kept.
      const followsRoute = current == null || (oldAllocation != null && Math.abs(current - oldAllocation) < 0.01);
      // eslint-disable-next-line no-await-in-loop
      await tx.tripFuelPoint.deleteMany({ where: { tripId: t.id } });
      if (saved.length) {
        // eslint-disable-next-line no-await-in-loop
        await tx.tripFuelPoint.createMany({ data: saved.map((p, i) => ({
          companyId, tripId: t.id, sequence: i + 1, locationName: p.locationName, region: p.region, country: p.country,
          stationName: p.stationName, stationId: p.stationId, routeRefuelPointId: p.id, expectedLitres: p.expectedLitres, notes: p.notes, createdById: userId,
        })) });
      }
      if (followsRoute) {
        // eslint-disable-next-line no-await-in-loop
        await tx.trip.update({ where: { id: t.id }, data: { fuelAllocationLitres: newAllocation } });
      }
      updatedTrips += 1;
    }
    return { updatedTrips };
  });
  const [plan] = (await listRoutePlans(companyId)).filter((r) => r.id === routeId);
  return { plan, updatedTrips: result.updatedTrips };
}

export default { listRoutePlans, saveRoutePlan, UPCOMING_TRIP_STATUSES };
