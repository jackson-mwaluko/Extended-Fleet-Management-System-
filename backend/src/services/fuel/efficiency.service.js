/*
 * Fuel efficiency per truck, driver and route over a period: km, litres
 * issued, litres expected, L/100km, km/L and the over-ratio (issued ÷
 * expected), with each driver's fuel loss cases beside it.
 */
import prisma from '../../config/prisma.js';
import { D, round2 } from '../finance/money.js';
import { resolveFuelProfile, fallbackRate } from '../finance/fuelPlan.service.js';
import { driverNames } from '../finance/tripFinance.service.js';
import { FINISHED_STATUSES, OPEN_LOSS_STATUSES } from './constants.js';

const num = (v) => (v == null ? null : Number(v));

/** Add one trip to a group's running totals. */
export function addTrip(group, { km, litres, expected }) {
  group.trips += 1;
  group.km = group.km.plus(D(km || 0));
  group.litres = group.litres.plus(D(litres || 0));
  if (expected != null) {
    group.expected = group.expected.plus(D(expected));
    group.litresWithExpected = group.litresWithExpected.plus(D(litres || 0));
  }
  return group;
}

/** Final figures for a group. Over-ratio compares only trips that have an expected figure. */
export function finishGroup(g) {
  const km = Number(g.km);
  const litres = Number(g.litres);
  const expected = Number(g.expected);
  return {
    key: g.key, label: g.label, trips: g.trips,
    km: round2(km), litres: round2(litres), expectedLitres: round2(expected),
    lPer100: km > 0 && litres > 0 ? round2(D(litres).div(D(km)).mul(100)) : null,
    kmPerL: km > 0 && litres > 0 ? round2(D(km).div(D(litres))) : null,
    overRatio: expected > 0 ? Number(g.litresWithExpected.div(g.expected).toDecimalPlaces(3)) : null,
    excessLitres: expected > 0 ? round2(g.litresWithExpected.minus(g.expected)) : null,
  };
}

const newGroup = (key, label) => ({ key, label, trips: 0, km: D(0), litres: D(0), expected: D(0), litresWithExpected: D(0) });

export async function efficiency(companyId, { from, to, groupBy = 'vehicle' } = {}) {
  const end = to ? new Date(to) : new Date();
  const start = from ? new Date(from) : new Date(end.getTime() - 90 * 864e5);
  const trips = await prisma.trip.findMany({
    where: {
      companyId, deletedAt: null, status: { in: FINISHED_STATUSES },
      OR: [{ offloadedAt: { gte: start, lte: end } }, { actualArrival: { gte: start, lte: end } }, { closedAt: { gte: start, lte: end } }],
    },
    select: { id: true, number: true, vehicleId: true, driverId: true, routeId: true, standardDistanceKm: true, complianceOperation: true },
    take: 3000,
  });
  const ids = trips.map((t) => t.id);
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const driverIds = [...new Set(trips.map((t) => t.driverId).filter(Boolean))];
  const [fills, compliance, vehicles, routes, profiles, names, loss] = await Promise.all([
    ids.length ? prisma.fuelTransaction.groupBy({ by: ['tripId'], where: { tripId: { in: ids } }, _sum: { litres: true } }) : [],
    ids.length ? prisma.tripCompliance.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, distanceKm: true } }).catch(() => []) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, kmPerLitre: true, fuelType: true } }) : [],
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, name: true, distanceKm: true, fuelStandardKmPerL: true, isCrossBorder: true, complianceOperation: true } }) : [],
    prisma.fuelProfile.findMany({ where: { companyId, isActive: true } }),
    driverNames(driverIds),
    groupBy === 'driver' && driverIds.length ? prisma.fuelLossCase.findMany({ where: { companyId, driverId: { in: driverIds } }, select: { driverId: true, status: true, excessAmount: true, recoveredAmount: true, currency: true } }) : [],
  ]);
  const litresBy = new Map(fills.map((f) => [f.tripId, Number(f._sum.litres || 0)]));
  const kmBy = new Map(compliance.filter((c) => Number(c.distanceKm) > 0).map((c) => [c.tripId, Number(c.distanceKm)]));
  const vehicleBy = new Map(vehicles.map((v) => [v.id, v]));
  const routeBy = new Map(routes.map((r) => [r.id, r]));
  const groups = new Map();
  for (const t of trips) {
    const litres = litresBy.get(t.id);
    if (!(litres > 0)) continue;
    const vehicle = vehicleBy.get(t.vehicleId);
    const route = routeBy.get(t.routeId);
    const km = kmBy.get(t.id) ?? num(t.standardDistanceKm) ?? num(route?.distanceKm);
    if (!(km > 0)) continue;
    const operation = route?.isCrossBorder || t.complianceOperation === 'TRANSIT' || route?.complianceOperation === 'TRANSIT' ? 'TRANSIT' : 'LOCAL';
    const profile = resolveFuelProfile(profiles, { vehicleId: t.vehicleId, routeId: t.routeId, operation, loadState: 'LOADED', fuelType: vehicle?.fuelType });
    const rate = profile ? Number(profile.litresPer100Km) : fallbackRate(vehicle, route)?.litresPer100Km;
    const expected = rate ? Number(D(km).mul(D(rate)).div(100)) : null;
    const [key, label] = groupBy === 'driver' ? [t.driverId || 'none', names.get(t.driverId) || 'No driver']
      : groupBy === 'route' ? [t.routeId || 'none', route?.name || 'No route']
        : [t.vehicleId || 'none', vehicle?.registrationNumber || 'No truck'];
    if (!groups.has(key)) groups.set(key, newGroup(key, label));
    addTrip(groups.get(key), { km, litres, expected });
  }
  const lossBy = new Map();
  for (const c of loss) {
    const cur = lossBy.get(c.driverId) || { cases: 0, open: 0, amount: 0, recovered: 0, currency: c.currency };
    cur.cases += 1;
    if (OPEN_LOSS_STATUSES.includes(c.status) || ['READY_FOR_HR', 'RECOVERING'].includes(c.status)) cur.open += 1;
    if (!['WAIVED', 'SENT_TO_WORKSHOP'].includes(c.status)) cur.amount += Number(c.excessAmount || 0);
    cur.recovered += Number(c.recoveredAmount || 0);
    lossBy.set(c.driverId, cur);
  }
  const rows = [...groups.values()].map(finishGroup).map((r) => (groupBy === 'driver' ? { ...r, loss: lossBy.get(r.key) || null } : r));
  rows.sort((a, b) => (b.overRatio ?? -1) - (a.overRatio ?? -1));
  const all = [...groups.values()].reduce((acc, g) => {
    acc.trips += g.trips; acc.km = acc.km.plus(g.km); acc.litres = acc.litres.plus(g.litres); acc.expected = acc.expected.plus(g.expected); acc.litresWithExpected = acc.litresWithExpected.plus(g.litresWithExpected);
    return acc;
  }, newGroup('all', 'All'));
  return { period: { from: start, to: end }, groupBy, rows, total: finishGroup(all), basis: 'Fuel issued on finished trips; km from the odometer when recorded, else the planned distance' };
}
