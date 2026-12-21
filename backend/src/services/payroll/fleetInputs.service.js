/*
 * What the fleet module feeds into payroll:
 *  - days each driver spent on each truck in a period (VehicleDriverAssignment),
 *    used to share a driver's payroll cost across trucks;
 *  - approved driver earnings marked "pay via payroll" (FleetEarning), copied
 *    into DriverTripPayrollInput so a payroll run pays them once.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

const DAY = 864e5;
const utcDay = (d) => Date.UTC(new Date(d).getUTCFullYear(), new Date(d).getUTCMonth(), new Date(d).getUTCDate());

/** Calendar days in the period, counting both ends. */
export function periodDayCount(start, end) {
  return Math.max(0, Math.round((utcDay(end) - utcDay(start)) / DAY) + 1);
}

/**
 * Days per truck for one driver (pure). Each day goes to the truck the driver
 * was on that day; when two assignments overlap, the later one wins. Days on
 * no truck are counted under vehicleId null.
 * assignments: [{ vehicleId, assignedAt, unassignedAt }]
 */
export function daysByVehicle(assignments, start, end) {
  const first = utcDay(start);
  const last = utcDay(end);
  const sorted = [...assignments].sort((a, b) => new Date(a.assignedAt) - new Date(b.assignedAt));
  const counts = new Map();
  for (let day = first; day <= last; day += DAY) {
    let vehicleId = null;
    for (const a of sorted) {
      const from = utcDay(a.assignedAt);
      const to = a.unassignedAt ? utcDay(a.unassignedAt) : Infinity;
      if (from <= day && day <= to) vehicleId = a.vehicleId;
    }
    counts.set(vehicleId, (counts.get(vehicleId) || 0) + 1);
  }
  return [...counts.entries()].map(([vehicleId, days]) => ({ vehicleId, days }));
}

/** Days on each truck in a period for many drivers: Map(driverProfileId → [{vehicleId, days}]). */
export async function driverDays(companyId, driverIds, start, end) {
  if (!driverIds.length) return new Map();
  const rows = await prisma.vehicleDriverAssignment.findMany({
    where: { companyId, driverId: { in: driverIds }, assignedAt: { lte: end }, OR: [{ unassignedAt: null }, { unassignedAt: { gte: start } }] },
    select: { driverId: true, vehicleId: true, assignedAt: true, unassignedAt: true },
  });
  const out = new Map();
  for (const id of driverIds) out.set(id, daysByVehicle(rows.filter((r) => r.driverId === id), start, end));
  return out;
}

/**
 * Split an amount by days (pure). The last share takes the rounding
 * difference so the parts always add up to the amount.
 */
export function splitByDays(amount, parts) {
  const total = parts.reduce((s, p) => s + p.days, 0);
  if (!total) return [];
  const cents = Math.round(Number(amount) * 100);
  let given = 0;
  return parts.map((p, i) => {
    const share = i === parts.length - 1 ? cents - given : Math.round((cents * p.days) / total);
    given += share;
    return { ...p, amount: share / 100 };
  });
}

// Fleet earning kind → payroll trip input rate type.
const RATE_TYPE = {
  ONGOING_MILEAGE: 'MILEAGE', RETURN_MILEAGE: 'MILEAGE', ADDITIONAL_MILEAGE: 'MILEAGE',
  NIGHT_OUT: 'NIGHT_OUT', ROUTE_ALLOWANCE: 'ROUTE',
};
export const rateTypeFor = (kind) => RATE_TYPE[kind] || 'ALLOWANCE';

// Earnings Finance has approved and nobody has paid yet.
const IMPORTABLE = ['FINANCE_APPROVED', 'APPROVED'];
export const FLEET_SOURCE = 'FLEET_EARNING:';

/** Earning ids carried on a trip input that came from fleet earnings. */
export const earningIdsOf = (input) => (String(input?.sourceRecord || '').startsWith(FLEET_SOURCE) ? input.sourceRecord.slice(FLEET_SOURCE.length).split(',').filter(Boolean) : []);

/**
 * Copy approved "pay via payroll" fleet earnings dated up to the period end
 * into payroll trip inputs, one row per trip and rate type. Each earning is
 * flagged payrollExported so it is never imported, or paid by Finance, twice.
 */
export async function importFleetEarnings(companyId, period, userId) {
  const end = new Date(period.endDate);
  const earnings = await prisma.fleetEarning.findMany({
    where: { companyId, payVia: 'PAYROLL', status: { in: IMPORTABLE }, payrollExported: false, paymentRequestId: null, createdAt: { lte: end } },
    orderBy: { createdAt: 'asc' },
  });
  if (!earnings.length) return { imported: 0, rows: 0, skipped: [] };

  const drivers = await prisma.driverProfile.findMany({ where: { id: { in: [...new Set(earnings.map((e) => e.driverId))] } }, select: { id: true, employeeId: true } });
  const employeeOf = new Map(drivers.map((d) => [d.id, d.employeeId]));
  const trips = await prisma.trip.findMany({
    where: { id: { in: [...new Set(earnings.map((e) => e.tripId).filter(Boolean))] } },
    select: { id: true, number: true, origin: true, destination: true, actualDeparture: true, closedAt: true, vehicleId: true },
  }).catch(() => []);
  const vehicles = await prisma.vehicle.findMany({ where: { id: { in: [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))] } }, select: { id: true, registrationNumber: true } }).catch(() => []);
  const regOf = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const tripOf = new Map(trips.map((t) => [t.id, { ...t, registration: regOf.get(t.vehicleId) || null }]));

  const skipped = [];
  const groups = new Map();
  for (const e of earnings) {
    const employeeId = employeeOf.get(e.driverId);
    if (!employeeId) { skipped.push({ earningId: e.id, reason: 'Driver is not linked to an employee' }); continue; }
    if (String(e.currency || 'TZS').toUpperCase() !== 'TZS') { skipped.push({ earningId: e.id, reason: `Paid in ${e.currency}; payroll pays TZS` }); continue; }
    const trip = e.tripId ? tripOf.get(e.tripId) : null;
    const tripNumber = trip?.number || `EARN-${e.id.slice(-8)}`;
    const rateType = rateTypeFor(e.kind);
    const key = `${employeeId}|${tripNumber}|${rateType}`;
    const g = groups.get(key) || { employeeId, tripNumber, rateType, trip, amount: 0, km: 0, ids: [] };
    // Cash already advanced on the trip is not paid again through payroll.
    g.amount += Math.max(0, Number(e.amount) - Number(e.advanceDeducted || 0));
    g.km += Number(e.distanceKm || 0);
    g.ids.push(e.id);
    groups.set(key, g);
  }

  let rows = 0;
  let imported = 0;
  await prisma.$transaction(async (tx) => {
    for (const g of groups.values()) {
      // Claim the earnings first: a second import running at the same time gets none.
      // eslint-disable-next-line no-await-in-loop
      const claimed = await tx.fleetEarning.updateMany({ where: { id: { in: g.ids }, payrollExported: false }, data: { payrollExported: true } });
      if (claimed.count !== g.ids.length) throw ApiError.conflict('Some earnings were imported by someone else just now. Try again.');
      // eslint-disable-next-line no-await-in-loop
      const existing = await tx.driverTripPayrollInput.findMany({ where: { companyId, tripNumber: { startsWith: g.tripNumber }, rateType: g.rateType } });
      const open = existing.find((x) => x.tripNumber === g.tripNumber && !x.consumed && x.employeeId === g.employeeId && x.sourceRecord?.startsWith(FLEET_SOURCE));
      if (open) {
        // eslint-disable-next-line no-await-in-loop
        await tx.driverTripPayrollInput.update({
          where: { id: open.id },
          data: { grossAmount: (Number(open.grossAmount) + g.amount).toFixed(2), rate: (Number(open.grossAmount) + g.amount).toFixed(2), distanceKm: (Number(open.distanceKm) + g.km).toFixed(2), sourceRecord: `${open.sourceRecord},${g.ids.join(',')}` },
        });
      } else {
        // The (trip, rate type) pair is unique: a later batch for an already
        // paid trip gets a numbered suffix.
        const taken = new Set(existing.map((x) => x.tripNumber));
        let tripNumber = g.tripNumber;
        for (let n = 2; taken.has(tripNumber); n += 1) tripNumber = `${g.tripNumber}#${n}`;
        // eslint-disable-next-line no-await-in-loop
        await tx.driverTripPayrollInput.create({
          data: {
            companyId, employeeId: g.employeeId, period: period.periodCode, tripNumber, rateType: g.rateType,
            vehicle: g.trip?.registration || null, origin: g.trip?.origin || null, destination: g.trip?.destination || null,
            tripStart: g.trip?.actualDeparture || null, tripEnd: g.trip?.closedAt || null,
            distanceKm: g.km.toFixed(2), rate: g.amount.toFixed(2), quantity: 1, grossAmount: g.amount.toFixed(2), isTaxable: true,
            approved: true, approvedById: userId, sourceRecord: `${FLEET_SOURCE}${g.ids.join(',')}`, createdById: userId,
          },
        });
      }
      rows += 1;
      imported += g.ids.length;
    }
  });
  return { imported, rows, skipped };
}

export default { periodDayCount, daysByVehicle, driverDays, splitByDays, rateTypeFor, earningIdsOf, importFleetEarnings };
