/*
 * The Fuel dashboard (Overview tab): this month against the same days of last
 * month, the daily consumption trend, fuel by route, how many active trucks
 * took fuel, and the latest fuel requests.
 *
 * Days and months are counted in East Africa Time, so a fill at 01:00 belongs
 * to the day the station saw it, whatever the server clock's zone.
 */
import prisma from '../../config/prisma.js';
import { round2 } from '../finance/money.js';
import { converterFor } from '../finance/ledger.service.js';
import { driverNames } from '../finance/tripFinance.service.js';

const EAT_MS = 3 * 3600e3;
const DAY_MS = 864e5;
export const TREND_DAYS = [7, 30, 90];
const OPEN_REQUEST = ['REQUESTED', 'APPROVED'];
const TOP_ROUTES = 4;

const eat = (d) => new Date(new Date(d).getTime() + EAT_MS);
export const eatDay = (d) => eat(d).toISOString().slice(0, 10);
const eatMidnight = (y, m, day) => new Date(Date.UTC(y, m, day) - EAT_MS);

/** Month-to-date and the same stretch of last month, plus the trend window. */
export function dashboardWindows(now = new Date(), days = 30) {
  const e = eat(now);
  const y = e.getUTCFullYear();
  const m = e.getUTCMonth();
  const monthStart = eatMidnight(y, m, 1);
  const prevStart = eatMidnight(y, m - 1, 1);
  const prevEnd = new Date(Math.min(prevStart.getTime() + (now - monthStart), monthStart.getTime()));
  const span = TREND_DAYS.includes(Number(days)) ? Number(days) : 30;
  const trendStart = new Date(eatMidnight(y, m, e.getUTCDate()).getTime() - (span - 1) * DAY_MS);
  return { monthStart, prevStart, prevEnd, trendStart, days: span };
}

/** `currency` (optional) shows money in that currency instead of the company's reporting one. */
export async function dashboard(companyId, { days = 30, now = new Date(), currency } = {}) {
  const w = dashboardWindows(now, days);
  const since = new Date(Math.min(w.prevStart.getTime(), w.trendStart.getTime()));
  const [fills, activeTrucks, openRequests, raisedNow, raisedBefore, recentRows, fx] = await Promise.all([
    prisma.fuelTransaction.findMany({
      where: { companyId, filledAt: { gte: since, lte: now } },
      select: { litres: true, totalAmount: true, currency: true, filledAt: true, vehicleId: true, tripId: true, fuelRequestId: true },
    }),
    prisma.vehicle.count({ where: { companyId, deletedAt: null, isActive: true } }),
    prisma.fuelRequest.groupBy({ by: ['status'], where: { companyId, status: { in: OPEN_REQUEST } }, _count: { _all: true } }),
    prisma.fuelRequest.count({ where: { companyId, createdAt: { gte: w.monthStart, lte: now } } }),
    prisma.fuelRequest.count({ where: { companyId, createdAt: { gte: w.prevStart, lt: w.prevEnd } } }),
    prisma.fuelRequest.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: { id: true, vehicleId: true, driverId: true, routeId: true, tripId: true, requestedLitres: true, approvedLitres: true, status: true, isEmergency: true, createdAt: true },
    }),
    converterFor(companyId, currency),
  ]);

  const at = (f) => new Date(f.filledAt).getTime();
  const month = fills.filter((f) => at(f) >= w.monthStart.getTime());
  const before = fills.filter((f) => at(f) >= w.prevStart.getTime() && at(f) < w.prevEnd.getTime());
  const totals = (rows) => {
    let litres = 0; let cost = 0; const unconverted = {};
    for (const f of rows) {
      litres += Number(f.litres || 0);
      const value = fx.convert(f.totalAmount, f.currency, f.filledAt);
      if (value == null) unconverted[f.currency] = round2((unconverted[f.currency] || 0) + Number(f.totalAmount || 0));
      else cost += value;
    }
    return { litres: round2(litres), cost: round2(cost), fills: rows.length, unconverted };
  };

  // Daily litres over the trend window, with empty days kept as zero.
  const byDay = new Map();
  for (let i = 0; i < w.days; i += 1) byDay.set(eatDay(new Date(w.trendStart.getTime() + i * DAY_MS)), 0);
  for (const f of fills) {
    const key = eatDay(f.filledAt);
    if (byDay.has(key)) byDay.set(key, byDay.get(key) + Number(f.litres || 0));
  }
  const trend = [...byDay].map(([date, litres]) => ({ date, litres: round2(litres) }));

  // The route of each fill comes from its trip, else from its fuel request.
  const requestIds = [...new Set(month.filter((f) => !f.tripId && f.fuelRequestId).map((f) => f.fuelRequestId))];
  const tripIds = [...new Set([...month.map((f) => f.tripId), ...recentRows.map((r) => r.tripId)].filter(Boolean))];
  const [trips, fillRequests] = await Promise.all([
    tripIds.length ? prisma.trip.findMany({ where: { id: { in: tripIds } }, select: { id: true, number: true, routeId: true } }) : [],
    requestIds.length ? prisma.fuelRequest.findMany({ where: { id: { in: requestIds } }, select: { id: true, routeId: true } }) : [],
  ]);
  const tripBy = new Map(trips.map((t) => [t.id, t]));
  const requestRoute = new Map(fillRequests.map((r) => [r.id, r.routeId]));
  const routeOf = (f) => (f.tripId ? tripBy.get(f.tripId)?.routeId : requestRoute.get(f.fuelRequestId)) || null;

  const routeIds = [...new Set([...month.map(routeOf), ...recentRows.map((r) => r.routeId || tripBy.get(r.tripId)?.routeId)].filter(Boolean))];
  const vehicleIds = [...new Set(recentRows.map((r) => r.vehicleId).filter(Boolean))];
  const [routes, vehicles, drivers] = await Promise.all([
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, name: true, origin: true, destination: true } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
    driverNames(recentRows.map((r) => r.driverId)),
  ]);
  const routeName = new Map(routes.map((r) => [r.id, r.name || [r.origin, r.destination].filter(Boolean).join(' – ') || 'Route']));

  const litresByRoute = new Map();
  for (const f of month) {
    const key = routeOf(f) || 'none';
    litresByRoute.set(key, (litresByRoute.get(key) || 0) + Number(f.litres || 0));
  }
  const monthLitres = month.reduce((s, f) => s + Number(f.litres || 0), 0);
  const named = [...litresByRoute].filter(([k]) => k !== 'none').sort((a, b) => b[1] - a[1]);
  const slices = named.slice(0, TOP_ROUTES).map(([id, litres]) => ({ key: id, name: routeName.get(id) || 'Route', litres }));
  const other = named.slice(TOP_ROUTES).reduce((s, [, l]) => s + l, 0);
  if (other > 0) slices.push({ key: 'other', name: 'Other routes', litres: other });
  if (litresByRoute.get('none')) slices.push({ key: 'none', name: 'No route recorded', litres: litresByRoute.get('none') });
  const byRoute = slices.map((s) => ({ ...s, litres: round2(s.litres), pct: monthLitres ? round2((s.litres / monthLitres) * 100) : 0 }));

  const plate = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const recent = recentRows.map((r) => {
    const routeId = r.routeId || tripBy.get(r.tripId)?.routeId || null;
    return {
      id: r.id,
      truck: plate.get(r.vehicleId) || null,
      driver: r.driverId ? drivers.get(r.driverId) || null : null,
      route: routeId ? routeName.get(routeId) || null : null,
      trip: r.tripId ? tripBy.get(r.tripId)?.number || null : null,
      litres: r.approvedLitres != null ? Number(r.approvedLitres) : r.requestedLitres != null ? Number(r.requestedLitres) : null,
      status: r.status,
      isEmergency: r.isEmergency,
      createdAt: r.createdAt,
    };
  });

  const requested = openRequests.find((r) => r.status === 'REQUESTED')?._count._all || 0;
  const approved = openRequests.find((r) => r.status === 'APPROVED')?._count._all || 0;
  const fuelled = new Set(month.map((f) => f.vehicleId).filter(Boolean)).size;
  return {
    currency: fx.currency,
    period: { from: w.monthStart, to: now, previousFrom: w.prevStart, previousTo: w.prevEnd },
    month: totals(month),
    previous: totals(before),
    trucks: { fuelled, active: activeTrucks, pct: activeTrucks ? round2(Math.min(100, (fuelled / activeTrucks) * 100)) : 0 },
    requests: { open: requested + approved, requested, approved, raised: raisedNow, raisedBefore },
    trend: { days: w.days, points: trend },
    byRoute,
    recent,
  };
}
