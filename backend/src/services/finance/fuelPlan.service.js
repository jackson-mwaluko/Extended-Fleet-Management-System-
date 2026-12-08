/*
 * Trip fuel planning on top of the existing Fleet fuel data (FuelRequest,
 * FuelTransaction, TripFuelPoint, Route.distanceKm, Vehicle.kmPerLitre,
 * FleetSetting.fuelReservePercent). Nothing here replaces those records.
 *
 *   Expected base fuel     = distance × consumption (L/100 km) ÷ 100
 *   Expected with reserve  = base × (1 + reserve %)
 *   Fuel to allocate       = expected with reserve − fuel already in the tank
 *                            (never below 0, never above the tank capacity
 *                             when the trip is a single fill)
 */
import prisma from '../../config/prisma.js';
import { D, round2 } from './money.js';

/** The spec's fuel formula. All inputs optional; invalid inputs give nulls, not NaN. */
export function fuelRequirement({ distanceKm, litresPer100Km, reservePct = 0, availableLitres = 0, tankCapacityL = null }) {
  const dist = Number(distanceKm);
  const rate = Number(litresPer100Km);
  if (!(dist > 0) || !(rate > 0)) {
    return { base: null, withReserve: null, toAllocate: null, exceedsTank: false, reason: !(dist > 0) ? 'NO_DISTANCE' : 'NO_CONSUMPTION_RATE' };
  }
  const base = D(dist).mul(D(rate)).div(100);
  const withReserve = base.mul(D(1).plus(D(reservePct || 0).div(100)));
  const available = D(Math.max(0, Number(availableLitres) || 0));
  const toAllocate = Decimal_max0(withReserve.minus(available));
  const tank = Number(tankCapacityL);
  return {
    base: round2(base),
    withReserve: round2(withReserve),
    available: round2(available),
    toAllocate: round2(toAllocate),
    // A trip needing more than one tank must refuel en route (trip fuel points).
    exceedsTank: tank > 0 ? toAllocate.plus(available).gt(D(tank)) : false,
    tankCapacityL: tank > 0 ? tank : null,
    reason: null,
  };
}
const Decimal_max0 = (d) => (d.lt(0) ? D(0) : d);

/**
 * Pick the most specific active profile for a trip. A profile field that is
 * set must match; more matching fields win. Ties go to the newest profile.
 */
export function resolveFuelProfile(profiles, ctx) {
  const fields = ['vehicleId', 'routeId', 'operation', 'loadState', 'fuelType'];
  let best = null;
  let bestScore = -1;
  for (const p of profiles) {
    if (p.isActive === false) continue;
    let score = 0;
    let ok = true;
    for (const f of fields) {
      if (p[f] == null || p[f] === '') continue;
      if (String(p[f]).toUpperCase() !== String(ctx[f] ?? '').toUpperCase()) { ok = false; break; }
      // Truck and route are stronger matches than the generic conditions.
      score += f === 'vehicleId' ? 8 : f === 'routeId' ? 4 : 1;
    }
    if (!ok) continue;
    if (score > bestScore || (score === bestScore && new Date(p.updatedAt || 0) > new Date(best?.updatedAt || 0))) {
      best = p;
      bestScore = score;
    }
  }
  return best;
}

/**
 * The consumption rate to use when no profile matches: the truck's own
 * km-per-litre, else the route standard. Returned as litres per 100 km.
 */
export function fallbackRate(vehicle, route) {
  const kmpl = Number(vehicle?.kmPerLitre) || Number(route?.fuelStandardKmPerL) || 0;
  return kmpl > 0 ? { litresPer100Km: round2(D(100).div(D(kmpl))), source: Number(vehicle?.kmPerLitre) ? 'TRUCK_KM_PER_LITRE' : 'ROUTE_STANDARD' } : null;
}

/** Litres per 100 km actually achieved. */
export const actualConsumption = (litres, km) => (Number(km) > 0 && Number(litres) > 0 ? round2(D(litres).div(D(km)).mul(100)) : null);

/** Load everything needed to plan one trip's fuel. */
export async function tripFuelPlan(tripId, { availableLitres = null, loadState = null } = {}) {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: { id: true, number: true, companyId: true, vehicleId: true, routeId: true, standardDistanceKm: true, complianceOperation: true, fuelAllocationLitres: true, status: true },
  });
  if (!trip) return null;
  const [vehicle, route, profiles, setting, requests, transactions, fuelPoints, compliance] = await Promise.all([
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { id: true, registrationNumber: true, kmPerLitre: true, tankCapacity: true, fuelType: true } }) : null,
    trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId }, select: { id: true, name: true, distanceKm: true, fuelStandardKmPerL: true, complianceOperation: true, isCrossBorder: true } }) : null,
    prisma.fuelProfile.findMany({ where: { companyId: trip.companyId, isActive: true } }),
    prisma.fleetSetting.findUnique({ where: { companyId: trip.companyId } }).catch(() => null),
    prisma.fuelRequest.findMany({ where: { tripId }, orderBy: { createdAt: 'asc' } }),
    prisma.fuelTransaction.findMany({ where: { tripId }, orderBy: { filledAt: 'asc' } }),
    prisma.tripFuelPoint.findMany({ where: { tripId }, orderBy: { sequence: 'asc' } }),
    prisma.tripCompliance.findUnique({ where: { tripId }, select: { distanceKm: true } }).catch(() => null),
  ]);
  const operation = route?.isCrossBorder || trip.complianceOperation === 'TRANSIT' || route?.complianceOperation === 'TRANSIT' ? 'TRANSIT' : 'LOCAL';
  const ctx = { vehicleId: trip.vehicleId, routeId: trip.routeId, operation, loadState: loadState || 'LOADED', fuelType: vehicle?.fuelType };
  const profile = resolveFuelProfile(profiles, ctx);
  const fallback = profile ? null : fallbackRate(vehicle, route);
  const reservePct = profile ? Number(profile.reservePct) : Number(setting?.fuelReservePercent ?? 10);
  const distanceKm = Number(trip.standardDistanceKm || route?.distanceKm || 0);
  const requirement = fuelRequirement({
    distanceKm,
    litresPer100Km: profile ? Number(profile.litresPer100Km) : fallback?.litresPer100Km,
    reservePct,
    availableLitres: availableLitres ?? 0,
    tankCapacityL: profile?.tankCapacityL ?? vehicle?.tankCapacity,
  });
  const issuedLitres = round2(transactions.reduce((s, t) => s.plus(D(t.litres)), D(0)));
  const actualKm = Number(compliance?.distanceKm || 0) || null;
  const expectedForActual = actualKm && (profile || fallback)
    ? round2(D(actualKm).mul(D(profile ? profile.litresPer100Km : fallback.litresPer100Km)).div(100))
    : null;
  const varianceBase = expectedForActual ?? requirement.withReserve;
  return {
    trip: { id: trip.id, number: trip.number, status: trip.status, fuelAllocationLitres: trip.fuelAllocationLitres == null ? null : Number(trip.fuelAllocationLitres) },
    vehicle,
    route,
    context: ctx,
    profile: profile ? { id: profile.id, name: profile.name, litresPer100Km: Number(profile.litresPer100Km), reservePct: Number(profile.reservePct) } : null,
    fallback,
    reservePct,
    distanceKm,
    actualDistanceKm: actualKm,
    requirement,
    fuelPoints: fuelPoints.map((p) => ({ ...p, expectedLitres: p.expectedLitres == null ? null : Number(p.expectedLitres) })),
    requests,
    transactions,
    issuedLitres,
    issuedCost: transactions.map((t) => ({ amount: Number(t.totalAmount), currency: t.currency })),
    additionalLitres: round2(transactions.filter((t) => t.isAdditional).reduce((s, t) => s.plus(D(t.litres)), D(0))),
    unreconciled: transactions.filter((t) => !t.reconciled).length,
    variance: varianceBase
      ? { expectedLitres: varianceBase, basis: expectedForActual ? 'ACTUAL_DISTANCE' : 'PLANNED_WITH_RESERVE', litres: round2(D(issuedLitres).minus(D(varianceBase))), pct: round2(D(issuedLitres).minus(D(varianceBase)).div(D(varianceBase)).mul(100)) }
      : null,
    actualLitresPer100Km: actualConsumption(issuedLitres, actualKm || distanceKm),
  };
}
