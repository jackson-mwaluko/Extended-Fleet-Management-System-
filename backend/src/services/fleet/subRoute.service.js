/*
 * Sub routes: the client changes the offloading point after the truck has left.
 *
 * The trip keeps its number and cargo. Each change is a TripSubRoute row, in
 * order, and it updates the trip straight away (no approval):
 *
 *   offloading point / destination   → the new point
 *   distance                         → km already driven + km from there to the new point
 *   expected revenue                 → by the charge chosen:
 *        EXTRA_KM  old revenue + extra km × rate per km   (the default)
 *        FIXED     old revenue + a fixed amount
 *        RERATE    a new total for the whole trip
 *        NONE      unchanged (a reason is required)
 *   fuel allocation                  → + extra litres (or − for a shorter trip)
 *   overstay allowance               → + extra days, so the delay the client
 *                                      caused is not counted against the driver
 *   expected arrival                 → the new ETA, when given
 *
 * The first sub route keeps the original destination, distance and revenue,
 * so the Trip Report can show the plan as sold beside what the trip became.
 */
import { z } from 'zod';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';

export const CHARGE_MODES = ['EXTRA_KM', 'FIXED', 'RERATE', 'NONE'];
const CLOSED = ['COMPLETED', 'CANCELLED', 'CLOSED', 'OFFLOADED', 'DELIVERED'];

const num = (v) => (v == null || v === '' ? null : Number(v));
const round = (v, d = 1) => (v == null ? null : Math.round(Number(v) * 10 ** d) / 10 ** d);
const opt = (schema) => z.preprocess((v) => (v === '' || v == null ? null : v), schema.nullable()).optional();

export const subRouteSchema = z.object({
  toPoint: z.string().trim().min(2, 'Enter the new offloading point').max(200),
  changedAt: opt(z.coerce.date()),
  truckLocation: opt(z.string().trim().max(200)),
  kmDone: opt(z.coerce.number().min(0).max(100000)),
  kmToNewPoint: opt(z.coerce.number().min(0).max(100000)),
  newDistanceKm: opt(z.coerce.number().min(0).max(100000)),
  chargeMode: z.enum(CHARGE_MODES).default('EXTRA_KM'),
  ratePerKm: opt(z.coerce.number().min(0).max(1e9)),
  chargeAmount: opt(z.coerce.number().min(0).max(1e12)),
  newRevenue: opt(z.coerce.number().min(0).max(1e12)),
  extraFuelLitres: opt(z.coerce.number().min(-100000).max(100000)),
  extraDays: opt(z.coerce.number().int().min(0).max(365)),
  newExpectedArrival: opt(z.coerce.date()),
  clientReference: opt(z.string().trim().max(200)),
  requestedBy: opt(z.string().trim().max(200)),
  reason: opt(z.string().trim().max(2000)),
});

/**
 * What a sub route does to the trip. Pure, so the form preview and the server
 * agree. `before` = { distanceKm, revenue, kmPerLitre }; `input` = the parsed form.
 */
export function computeSubRoute(before, input) {
  const previousDistanceKm = num(before.distanceKm);
  const viaParts = input.kmDone != null && input.kmToNewPoint != null;
  const newDistanceKm = viaParts ? Number(input.kmDone) + Number(input.kmToNewPoint) : num(input.newDistanceKm);
  if (newDistanceKm == null) throw ApiError.badRequest('Enter the km already driven and the km to the new point (or the new total distance)');
  const extraKm = previousDistanceKm == null ? null : round(newDistanceKm - previousDistanceKm);

  const previousRevenue = num(before.revenue);
  const mode = input.chargeMode || 'EXTRA_KM';
  let chargeAmount = 0;
  let newRevenue = previousRevenue;
  if (mode === 'EXTRA_KM') {
    if (input.ratePerKm == null) throw ApiError.badRequest('Enter the rate per km for the extra distance');
    chargeAmount = Math.max(0, extraKm || 0) * Number(input.ratePerKm);
    newRevenue = (previousRevenue || 0) + chargeAmount;
  } else if (mode === 'FIXED') {
    if (input.chargeAmount == null) throw ApiError.badRequest('Enter the sub route charge');
    chargeAmount = Number(input.chargeAmount);
    newRevenue = (previousRevenue || 0) + chargeAmount;
  } else if (mode === 'RERATE') {
    if (input.newRevenue == null) throw ApiError.badRequest('Enter the new total for the whole trip');
    newRevenue = Number(input.newRevenue);
    chargeAmount = newRevenue - (previousRevenue || 0);
  } else if (!input.reason) {
    throw ApiError.badRequest('Say why the client is not charged for this sub route');
  }

  // Fuel: what was entered, else the extra km at the truck's standard consumption.
  const kmPerLitre = num(before.kmPerLitre);
  const extraFuelLitres = input.extraFuelLitres != null
    ? Number(input.extraFuelLitres)
    : extraKm != null && kmPerLitre ? round(extraKm / kmPerLitre, 0) : null;

  return {
    previousDistanceKm, newDistanceKm: round(newDistanceKm), extraKm,
    chargeMode: mode, chargeAmount: round(chargeAmount, 2), previousRevenue, newRevenue: newRevenue == null ? null : round(newRevenue, 2),
    extraFuelLitres,
  };
}

const TEAM_ROLES = ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'];

/** Record a sub route on `trip` and update the trip. Returns the new row. */
export async function recordSubRoute(trip, body, user) {
  if (CLOSED.includes(String(trip.status || '').toUpperCase())) {
    throw ApiError.badRequest('This trip has already offloaded; a sub route can only be recorded before offloading');
  }
  const parsed = subRouteSchema.safeParse(body || {});
  if (!parsed.success) throw ApiError.badRequest(parsed.error.issues[0]?.message || 'The sub route is not valid');
  const p = parsed.data;

  const [route, vehicle] = await Promise.all([
    trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId }, select: { distanceKm: true, overstayDays: true } }).catch(() => null) : null,
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { registrationNumber: true, kmPerLitre: true } }).catch(() => null) : null,
  ]);

  const row = await prisma.$transaction(async (tx) => {
    // Lock the trip and work from its current distance, revenue, fuel and last
    // sub route: two sub routes at once are added one on top of the other.
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${trip.id} FOR UPDATE`;
    const fresh = await tx.trip.findUnique({ where: { id: trip.id } });
    if (!fresh || fresh.deletedAt) throw ApiError.notFound('Trip not found');
    if (CLOSED.includes(String(fresh.status || '').toUpperCase())) {
      throw ApiError.badRequest('This trip has already offloaded; a sub route can only be recorded before offloading');
    }
    const last = await tx.tripSubRoute.findFirst({ where: { tripId: trip.id }, orderBy: { sequence: 'desc' }, select: { sequence: true } });
    const fromPoint = fresh.offloadingPoint || fresh.destination || null;
    if (fromPoint && fromPoint.trim().toLowerCase() === p.toPoint.trim().toLowerCase()) throw ApiError.badRequest('The new offloading point is the same as the current one');

    const calc = computeSubRoute({
      distanceKm: fresh.standardDistanceKm ?? route?.distanceKm,
      revenue: fresh.expectedRevenue,
      kmPerLitre: vehicle?.kmPerLitre,
    }, p);

    const baseOverstay = fresh.planOverstayDays ?? route?.overstayDays ?? null;
    const fuel = num(fresh.fuelAllocationLitres);
    const sequence = (last?.sequence || 0) + 1;

    const created = await tx.tripSubRoute.create({ data: {
      companyId: trip.companyId, tripId: trip.id, sequence,
      fromPoint, toPoint: p.toPoint, changedAt: p.changedAt || new Date(),
      truckLocation: p.truckLocation ?? null, kmDone: p.kmDone ?? null, kmToNewPoint: p.kmToNewPoint ?? null,
      previousDistanceKm: calc.previousDistanceKm, newDistanceKm: calc.newDistanceKm, extraKm: calc.extraKm,
      chargeMode: calc.chargeMode, ratePerKm: p.ratePerKm ?? null, chargeAmount: calc.chargeAmount,
      previousRevenue: calc.previousRevenue, newRevenue: calc.newRevenue, currency: fresh.currency || 'TZS',
      extraFuelLitres: calc.extraFuelLitres, extraDays: p.extraDays ?? null,
      previousExpectedArrival: fresh.expectedArrival || null, newExpectedArrival: p.newExpectedArrival ?? null,
      clientReference: p.clientReference ?? null, requestedBy: p.requestedBy ?? null, reason: p.reason ?? null,
      createdById: user.id,
    } });
    await tx.trip.update({ where: { id: trip.id }, data: {
      offloadingPoint: p.toPoint,
      destination: p.toPoint,
      standardDistanceKm: calc.newDistanceKm,
      ...(calc.newRevenue != null && calc.chargeMode !== 'NONE' ? { expectedRevenue: calc.newRevenue } : {}),
      ...(calc.extraFuelLitres != null && fuel != null ? { fuelAllocationLitres: Math.max(0, fuel + calc.extraFuelLitres) } : {}),
      ...(calc.extraFuelLitres != null && fuel == null && calc.extraFuelLitres > 0 ? { fuelAllocationLitres: calc.extraFuelLitres } : {}),
      ...(p.extraDays && baseOverstay != null ? { planOverstayDays: baseOverstay + p.extraDays } : {}),
      ...(p.newExpectedArrival ? { expectedArrival: p.newExpectedArrival } : {}),
      planUpdatedAt: new Date(), planUpdatedById: user.id,
    } });
    return created;
  });

  // Tell the managers and the driver; never fail the save over a notification.
  notifySubRoute(trip, row, vehicle, user).catch(() => {});
  return row;
}

async function notifySubRoute(trip, row, vehicle, user) {
  const who = [user.firstName, user.lastName].filter(Boolean).join(' ') || 'A coordinator';
  const truck = vehicle?.registrationNumber || 'A truck';
  const km = row.extraKm == null ? '' : ` (${Number(row.extraKm) >= 0 ? '+' : ''}${Number(row.extraKm)} km)`;
  const managers = await prisma.user.findMany({ where: { companyId: trip.companyId, role: { in: TEAM_ROLES }, isActive: true }, select: { id: true } }).catch(() => []);
  for (const m of managers) {
    if (m.id === user.id) continue;
    await notify({ userId: m.id, type: 'FLEET', title: `Sub route: ${truck}`, message: `${who} changed the offloading point of ${trip.number}: ${row.fromPoint || '—'} → ${row.toPoint}${km}.`, link: '/fleet/trips' }).catch(() => {});
  }
  const driver = trip.driverId ? await prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { employeeId: true } }).catch(() => null) : null;
  const driverUser = driver?.employeeId ? await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } }).catch(() => null) : null;
  if (driverUser?.userId) {
    await notify({ userId: driverUser.userId, type: 'FLEET', title: 'New offloading point', message: `Your trip ${trip.number} now offloads at ${row.toPoint}. Check the trip plan for the new distance and fuel.`, link: '/fleet/driver' }).catch(() => {});
  }
}

/** A trip's sub routes, oldest first ([] before the table exists). */
export async function listSubRoutes(tripId) {
  if (!prisma.tripSubRoute?.findMany) return [];
  const rows = await prisma.tripSubRoute.findMany({ where: { tripId }, orderBy: { sequence: 'asc' } }).catch(() => []);
  return rows.map((r) => ({
    ...r,
    kmDone: num(r.kmDone), kmToNewPoint: num(r.kmToNewPoint), previousDistanceKm: num(r.previousDistanceKm), newDistanceKm: num(r.newDistanceKm), extraKm: num(r.extraKm),
    ratePerKm: num(r.ratePerKm), chargeAmount: num(r.chargeAmount), previousRevenue: num(r.previousRevenue), newRevenue: num(r.newRevenue), extraFuelLitres: num(r.extraFuelLitres),
  }));
}
