/*
 * The moment a trip is loaded, and the gate before it leaves.
 *
 * When Operations marks a trip Loaded (with the tonnes on the truck):
 *   1. the trip's expected costs, revenue and profit are recalculated from its
 *      route plan and the tonnes (tripCalibration),
 *   2. the driver's outbound mileage becomes due and waits for Finance to release it,
 *   3. Finance, the fuel officers and the driver are told what the trip is
 *      planned to cost, earn and burn.
 *
 * The journey cannot start until Finance has released the outbound mileage
 * (assertMileageReleased). A Super Admin may let it go in an emergency, with a
 * reason that is kept in the activity log.
 *
 * Everything after the status change itself is best-effort: a notice that
 * cannot be sent never undoes the loading.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { FINANCE_RECORD_ROLES } from '../finance/constants.js';
import { calibrateTrip } from '../finance/tripCalibration.service.js';
import { syncTripMileage, tripMileageStatus } from '../finance/tripMileage.service.js';

/** Who may release a driver's mileage before departure. */
export const MILEAGE_RELEASE_ROLES = [...new Set([...FINANCE_RECORD_ROLES, 'GCFO'])];
/** Who may let a trip leave without its mileage released (emergency). */
export const MILEAGE_OVERRIDE_ROLES = ['SUPER_ADMIN'];
const FUEL_PERMISSIONS = ['fleet.fuel.allocate', 'fleet.fuel.issue', 'fleet.fuel.approve'];

const money = (n, ccy = 'TZS') => `${ccy} ${Math.round(Number(n || 0)).toLocaleString('en-US')}`;

/** Tonnes as entered: a positive number, in tonnes not kilograms. */
export function checkTonnes(value, { required = true, kind = 'Loaded' } = {}) {
  if (value == null || value === '') {
    if (required) throw ApiError.badRequest(`Enter the tonnes ${kind.toLowerCase()}`);
    return null;
  }
  const t = Number(value);
  const tonnes = Math.round(t * 1000) / 1000;
  if (!Number.isFinite(t) || tonnes <= 0) throw ApiError.badRequest(`${kind} tonnes must be more than zero`);
  if (t > 200) throw ApiError.badRequest(`The ${kind.toLowerCase()} weight is too high. Enter tonnes, not kilograms.`);
  return tonnes;
}

/** The outbound mileage leg and whether it stops the trip from leaving. */
export async function outboundMileage(tripId, client = prisma) {
  const status = await tripMileageStatus(tripId, client);
  const leg = status?.legs.find((l) => l.kind === 'ONGOING_MILEAGE') || null;
  const needed = !!leg && leg.amount > 0 && !!status.trip.driverId;
  return { leg, needed, released: !needed || leg.state === 'PAID', trip: status?.trip || null };
}

/**
 * Refuse to start the journey while the driver's outbound mileage is not
 * released. `override` is a reason given by a Super Admin.
 */
/**
 * The pre-trip safety inspection must be cleared before a truck leaves (unless the
 * company switched the rule off). Shared by every way a journey can start: the staff
 * departure (trip.service transition) and the driver's "started journey" update.
 */
export async function assertSafetyCleared(trip, client = prisma) {
  const setting = await client.fleetSetting.findUnique({ where: { companyId: trip.companyId } }).catch(() => null);
  const mustClear = setting ? setting.requireSafetyBeforeDeparture : true;
  if (mustClear && !trip.safetyCleared) throw ApiError.badRequest('Departure blocked: pre-trip safety inspection not cleared');
}

/** Safety cleared, and nothing holds the truck, trailer or driver (the staff departure's readiness check). */
export async function assertDepartureSafety(trip) {
  await assertSafetyCleared(trip);
  const { assertJourneyReady } = await import('../connectedOperations.service.js');
  await assertJourneyReady({
    companyId: trip.companyId, tripId: trip.id, routeId: trip.routeId, operation: trip.complianceOperation,
    driverId: trip.driverId, vehicleId: trip.vehicleId, trailerId: trip.trailerId,
    expectedArrival: trip.expectedArrival, fuelAllocationLitres: trip.fuelAllocationLitres, standardDistanceKm: trip.standardDistanceKm, gate: 'DEPARTURE',
  });
}

export async function assertMileageReleased(trip, actor, { override = null } = {}) {
  const { leg, released } = await outboundMileage(trip.id);
  if (released) return { released: true };
  const reason = String(override || '').trim();
  if (reason && MILEAGE_OVERRIDE_ROLES.includes(actor?.role)) {
    await logActivity({ userId: actor.id, action: 'MILEAGE_GATE_OVERRIDE', entity: 'Trip', entityId: trip.id, metadata: { amount: leg?.amount, reason } }).catch(() => null);
    // Kept as an approved Trip Control exception, so every departure path sees the override
    // and the unreleased mileage stays chased.
    const { recordMileageOverride } = await import('./tripControlGate.service.js');
    await recordMileageOverride(trip, actor, reason);
    return { released: false, overridden: true };
  }
  const err = ApiError.badRequest(`Journey blocked: Finance has not released the driver's mileage (${money(leg?.amount)}) yet. Ask Finance to release it, then start the journey.`, { code: 'MILEAGE_NOT_RELEASED', amount: leg?.amount ?? 0, canOverride: MILEAGE_OVERRIDE_ROLES.includes(actor?.role) });
  err.code = 'MILEAGE_NOT_RELEASED';
  throw err;
}

async function financeUsers(companyId) {
  return prisma.user.findMany({
    where: { isActive: true, role: { in: MILEAGE_RELEASE_ROLES.filter((r) => r !== 'SUPER_ADMIN') }, OR: [{ companyId }, { companyId: null }, { employee: { is: { companyId } } }] },
    select: { id: true },
  }).then((r) => r.map((u) => u.id)).catch(() => []);
}

async function fuelUsers(companyId) {
  const now = new Date();
  const grants = await prisma.fleetAccessGrant.findMany({
    where: {
      permission: { in: FUEL_PERMISSIONS }, isActive: true, effectiveFrom: { lte: now },
      AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] }, { OR: [{ companyId }, { companyId: null }] }],
    },
    select: { userId: true },
  }).catch(() => []);
  return [...new Set(grants.map((g) => g.userId))];
}

async function driverUserId(driverId) {
  if (!driverId) return null;
  const driver = await prisma.driverProfile.findUnique({ where: { id: driverId }, select: { employeeId: true } }).catch(() => null);
  if (!driver?.employeeId) return null;
  const employee = await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } }).catch(() => null);
  return employee?.userId || null;
}

/** The figures a loaded trip is planned at, for the notices and the screens. */
export async function tripBudget(tripId) {
  const [trip, estimate, planned] = await Promise.all([
    prisma.trip.findUnique({ where: { id: tripId }, select: { id: true, number: true, shipmentNumber: true, companyId: true, driverId: true, vehicleId: true, routeId: true, origin: true, destination: true, loadedTonnes: true, fuelAllocationLitres: true, mileageAllowance: true, returnMileageAllowance: true, status: true } }),
    prisma.tripCostEstimate.findUnique({ where: { tripId } }).catch(() => null),
    prisma.tripPlannedCharge.findMany({ where: { tripId }, orderBy: { createdAt: 'asc' } }).catch(() => []),
  ]);
  if (!trip) return null;
  const vehicle = trip.vehicleId ? await prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { registrationNumber: true } }).catch(() => null) : null;
  const ccy = estimate?.currency || 'TZS';
  return {
    trip: { ...trip, registrationNumber: vehicle?.registrationNumber || null },
    currency: ccy,
    revenue: estimate?.revenue == null ? null : Number(estimate.revenue),
    revenueSource: estimate?.revenueSource || null,
    totalCost: estimate ? Number(estimate.totalCost) : null,
    fuelCost: estimate?.fuelCost == null ? null : Number(estimate.fuelCost),
    fuelLitres: estimate?.fuelLitres == null ? (trip.fuelAllocationLitres == null ? null : Number(trip.fuelAllocationLitres)) : Number(estimate.fuelLitres),
    driverCost: estimate?.driverCost == null ? null : Number(estimate.driverCost),
    chargesCost: estimate?.chargesCost == null ? null : Number(estimate.chargesCost),
    contingencyCost: estimate?.contingencyCost == null ? null : Number(estimate.contingencyCost),
    profit: estimate?.contribution == null ? null : Number(estimate.contribution),
    marginPct: estimate?.marginPct == null ? null : Number(estimate.marginPct),
    calibratedAt: estimate?.calibratedAt || null,
    warnings: Array.isArray(estimate?.warnings) ? estimate.warnings : [],
    charges: planned.map((c) => ({ id: c.id, label: c.description || c.categoryCode || c.category, categoryCode: c.categoryCode || c.category, location: c.location, amount: Number(c.plannedAmount), currency: c.currency, basis: c.basis, quantity: c.quantity == null ? null : Number(c.quantity), source: c.source })),
  };
}

/**
 * After a trip is marked Loaded. Never throws: the loading stands even if a
 * recalculation or a notice fails.
 */
export async function onTripLoaded(tripId, actor = null) {
  try {
    await calibrateTrip(tripId, { actorId: actor?.id || null }).catch((err) => logger.warn({ err: err.message, tripId }, 'Calibration at loading failed'));
    await syncTripMileage(tripId, { actorId: actor?.id || null }).catch((err) => logger.warn({ err: err.message, tripId }, 'Mileage at loading failed'));
    const b = await tripBudget(tripId);
    if (!b) return null;
    const { trip } = b;
    const name = `${trip.registrationNumber || 'Truck'} · ${trip.shipmentNumber || trip.number}`;
    const road = [trip.origin, trip.destination].filter(Boolean).join(' → ');
    const tonnes = trip.loadedTonnes ? `${Number(trip.loadedTonnes)} t` : 'tonnes not entered';
    const { leg, needed } = await outboundMileage(tripId);
    const profit = b.profit == null ? 'profit not known yet (no rate)' : `profit ${money(b.profit, b.currency)}${b.marginPct == null ? '' : ` (${b.marginPct}%)`}`;
    const sent = { finance: 0, fuel: 0, driver: 0 };

    for (const userId of await financeUsers(trip.companyId)) {
      await notify({
        userId, type: 'SYSTEM', severity: needed ? 'ACTION_REQUIRED' : 'INFO',
        title: needed ? `Release mileage: ${name}` : `Trip loaded: ${name}`,
        message: `${road ? `${road} · ` : ''}${tonnes} · expected cost ${money(b.totalCost, b.currency)} · revenue ${b.revenue == null ? 'not known' : money(b.revenue, b.currency)} · ${profit}${needed ? ` · driver mileage ${money(leg.amount)} waiting for you before the truck can leave` : ''}`,
        link: needed ? '/finance/trips?tab=mileage' : `/finance/trips?trip=${trip.id}`,
        groupKey: `trip-loaded:${trip.id}:finance`,
      }).catch(() => null);
      sent.finance += 1;
    }
    for (const userId of await fuelUsers(trip.companyId)) {
      await notify({
        userId, type: 'SYSTEM', severity: 'INFO',
        title: `Plan fuel: ${name}`,
        message: `${road ? `${road} · ` : ''}${tonnes} · fuel planned ${b.fuelLitres == null ? 'not set' : `${Math.round(b.fuelLitres).toLocaleString('en-US')} L`}${b.fuelCost == null ? '' : ` (${money(b.fuelCost, b.currency)})`}`,
        link: '/fuel?tab=prep',
        groupKey: `trip-loaded:${trip.id}:fuel`,
      }).catch(() => null);
      sent.fuel += 1;
    }
    const driver = await driverUserId(trip.driverId);
    if (driver) {
      await notify({
        userId: driver, type: 'SYSTEM', severity: 'INFO',
        title: `Loaded: ${trip.shipmentNumber || trip.number}`,
        message: `${road ? `${road} · ` : ''}${tonnes}${b.fuelLitres == null ? '' : ` · fuel ${Math.round(b.fuelLitres).toLocaleString('en-US')} L`}${needed ? ` · your mileage ${money(leg.amount)} is with Finance; you can start once it is released` : ''}. See the trip budget in the app.`,
        link: '/fleet/driver',
        groupKey: `trip-loaded:${trip.id}:driver`,
      }).catch(() => null);
      sent.driver = 1;
    }
    return sent;
  } catch (err) {
    logger.warn({ err: err.message, tripId }, 'Trip loaded notices failed');
    return null;
  }
}

/** Tell the driver and the trip's coordinator that the mileage is released. */
export async function onMileageReleased(tripId, actor) {
  try {
    const trip = await prisma.trip.findUnique({ where: { id: tripId }, select: { id: true, number: true, shipmentNumber: true, driverId: true, coordinatorId: true } });
    if (!trip) return;
    // coordinatorId is the TC's employee record: tell their login.
    const tc = trip.coordinatorId ? await prisma.employee.findUnique({ where: { id: trip.coordinatorId }, select: { userId: true } }).catch(() => null) : null;
    const driver = await driverUserId(trip.driverId);
    const ids = [driver, tc?.userId].filter(Boolean);
    for (const userId of [...new Set(ids)]) {
      await notify({
        userId, type: 'SYSTEM', severity: 'INFO',
        title: `Mileage released: ${trip.shipmentNumber || trip.number}`,
        message: 'Finance has released the driver\'s mileage. The journey can start.',
        link: userId === driver ? '/fleet/driver' : `/fleet/trips/${trip.id}/updates`,
        groupKey: `mileage-released:${trip.id}`,
      }).catch(() => null);
    }
    await logActivity({ userId: actor?.id || null, action: 'MILEAGE_RELEASED', entity: 'Trip', entityId: tripId }).catch(() => null);
  } catch (err) {
    logger.warn({ err: err.message, tripId }, 'Mileage released notice failed');
  }
}

/** Trips waiting for Finance to release their outbound mileage. */
export async function mileageToRelease(companyWhere = {}) {
  const trips = await prisma.trip.findMany({
    where: { ...companyWhere, deletedAt: null, status: { in: ['LOADED'] }, driverId: { not: null } },
    select: { id: true, number: true, shipmentNumber: true, companyId: true, driverId: true, vehicleId: true, origin: true, destination: true, loadedTonnes: true, loadedAt: true, mileageAllowance: true },
    orderBy: { loadedAt: 'asc' }, take: 200,
  });
  const out = [];
  for (const t of trips) {
    const { leg, needed, released } = await outboundMileage(t.id);
    if (!needed || released) continue;
    out.push({ ...t, loadedTonnes: t.loadedTonnes == null ? null : Number(t.loadedTonnes), amount: leg.amount, advanceDeducted: leg.advanceDeducted, net: leg.net, status: leg.status, withTreasury: leg.status === 'APPROVED', state: leg.state });
  }
  if (!out.length) return out;
  const [vehicles, drivers, estimates] = await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: out.map((t) => t.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }),
    prisma.driverProfile.findMany({ where: { id: { in: out.map((t) => t.driverId) } }, select: { id: true, operationalName: true, licenceName: true, externalName: true } }),
    prisma.tripCostEstimate.findMany({ where: { tripId: { in: out.map((t) => t.id) } }, select: { tripId: true, totalCost: true, revenue: true, contribution: true, marginPct: true, currency: true } }),
  ]);
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const drv = new Map(drivers.map((d) => [d.id, d.operationalName || d.licenceName || d.externalName]));
  const est = new Map(estimates.map((e) => [e.tripId, e]));
  return out.map((t) => {
    const e = est.get(t.id);
    return {
      ...t, registrationNumber: reg.get(t.vehicleId) || null, driverName: drv.get(t.driverId) || null,
      expected: e ? { currency: e.currency, totalCost: Number(e.totalCost), revenue: e.revenue == null ? null : Number(e.revenue), profit: e.contribution == null ? null : Number(e.contribution), marginPct: e.marginPct == null ? null : Number(e.marginPct) } : null,
    };
  });
}
