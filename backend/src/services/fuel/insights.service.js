/*
 * The Fuel Dashboard for any date range: litres, spend, average price and
 * fleet km/L against the same length of time just before; the consumption
 * trend by day, week or month; spend against the monthly fuel budget; fuel
 * requests by status; efficiency; station performance with what is still
 * owed on account; alerts; the heaviest and lightest trucks; drivers; and the
 * latest fills.
 *
 * Days, weeks and months are counted in East Africa Time.
 */
import prisma from '../../config/prisma.js';
import { D, round2 } from '../finance/money.js';
import { converterFor } from '../finance/ledger.service.js';
import { driverNames } from '../finance/tripFinance.service.js';
import { efficiency } from './efficiency.service.js';
import { creditPositions } from './station.service.js';
import { getFuelSettings } from './settings.service.js';

const EAT_MS = 3 * 3600e3;
const DAY_MS = 864e5;
export const GRANULARITIES = ['daily', 'weekly', 'monthly'];
// A truck is flagged when its km/L is this far below the fleet's.
const EXCESSIVE_BELOW = 0.15;
// A fill is unusual at this multiple of the truck's average fill (3+ fills).
const UNUSUAL_TIMES = 1.75;

const eat = (d) => new Date(new Date(d).getTime() + EAT_MS);
const eatDay = (d) => eat(d).toISOString().slice(0, 10);
const midnight = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) - EAT_MS);
const validDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** The chosen range (EAT days, both ends included) and the same length just before. */
export function insightWindows({ from, to, now = new Date() } = {}) {
  const today = eatDay(now);
  const toDay = validDay(to) ? to : today;
  const fromDay = validDay(from) ? from : `${toDay.slice(0, 7)}-01`;
  const [a, b] = fromDay <= toDay ? [fromDay, toDay] : [toDay, fromDay];
  const start = midnight(a);
  const end = new Date(midnight(b).getTime() + DAY_MS);
  const span = end - start;
  return { from: a, to: b, start, end, prevStart: new Date(start.getTime() - span), prevEnd: start, days: Math.round(span / DAY_MS) };
}

/** The bucket a day falls in: the day, the Monday of its week, or its month. */
export function bucketOf(day, granularity) {
  if (granularity === 'monthly') return day.slice(0, 7);
  if (granularity === 'weekly') {
    const t = Date.parse(`${day}T00:00:00Z`);
    const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
    return new Date(t - dow * DAY_MS).toISOString().slice(0, 10);
  }
  return day;
}

/** Every bucket in the range, in order, so empty ones show as zero. */
export function bucketsBetween(fromDay, toDay, granularity) {
  const out = [];
  for (let t = Date.parse(`${fromDay}T00:00:00Z`); t <= Date.parse(`${toDay}T00:00:00Z`); t += DAY_MS) {
    const k = bucketOf(new Date(t).toISOString().slice(0, 10), granularity);
    if (out[out.length - 1] !== k) out.push(k);
  }
  return out;
}

/** The monthly budget spread over the range by days (a whole month gets all of it). */
export function budgetFor(monthly, fromDay, toDay) {
  if (!(monthly > 0)) return null;
  let total = D(0);
  for (let t = Date.parse(`${fromDay}T00:00:00Z`); t <= Date.parse(`${toDay}T00:00:00Z`); t += DAY_MS) {
    const d = new Date(t);
    const inMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    total = total.plus(D(monthly).div(inMonth));
  }
  return round2(total);
}

const pct = (part, whole) => (whole > 0 ? round2((part / whole) * 100) : null);

/** Alerts from the fills and the trucks' efficiency. */
export function fuelAlerts(fills, vehicleRows, fleetKmPerL, plateOf) {
  const out = [];
  if (fleetKmPerL > 0) {
    for (const r of vehicleRows) {
      if (r.kmPerL != null && r.kmPerL < fleetKmPerL * (1 - EXCESSIVE_BELOW)) {
        out.push({ type: 'EXCESSIVE', severity: 'error', vehicleId: r.key, truck: r.label, count: r.trips, detail: `${r.kmPerL} km/L, below the fleet's ${fleetKmPerL}` });
      }
    }
  }
  const byTruck = new Map();
  for (const f of fills) {
    if (!f.vehicleId) continue;
    if (!byTruck.has(f.vehicleId)) byTruck.set(f.vehicleId, []);
    byTruck.get(f.vehicleId).push(f);
  }
  for (const [vehicleId, list] of byTruck) {
    const perDay = new Map();
    for (const f of list) perDay.set(eatDay(f.filledAt), (perDay.get(eatDay(f.filledAt)) || 0) + 1);
    const repeated = [...perDay.values()].filter((n) => n > 1);
    if (repeated.length) {
      out.push({ type: 'DUPLICATE', severity: 'warning', vehicleId, truck: plateOf(vehicleId), count: repeated.length, detail: `same day, ${Math.max(...repeated)} fills` });
    }
    if (list.length >= 3) {
      const avg = list.reduce((s, f) => s + Number(f.litres || 0), 0) / list.length;
      const big = list.filter((f) => Number(f.litres) > avg * UNUSUAL_TIMES);
      if (big.length) {
        const max = Math.max(...big.map((f) => Number(f.litres)));
        out.push({ type: 'UNUSUAL', severity: 'warning', vehicleId, truck: plateOf(vehicleId), count: big.length, detail: `${round2(max)} L, above the usual ${round2(avg)} L` });
      }
    }
  }
  const order = { EXCESSIVE: 0, DUPLICATE: 1, UNUSUAL: 2 };
  return out.sort((x, y) => order[x.type] - order[y.type] || y.count - x.count);
}

export async function insights(companyId, { from, to, granularity = 'daily', currency, now = new Date() } = {}) {
  const w = insightWindows({ from, to, now });
  const g = GRANULARITIES.includes(granularity) ? granularity : 'daily';
  const [fills, requestGroups, fx, settings, vehEff, drvEff, prevEff] = await Promise.all([
    prisma.fuelTransaction.findMany({
      where: { companyId, filledAt: { gte: w.prevStart, lt: w.end } },
      select: { id: true, litres: true, totalAmount: true, currency: true, filledAt: true, vehicleId: true, driverId: true, stationId: true, stationName: true, reconciled: true },
      orderBy: { filledAt: 'desc' },
    }),
    prisma.fuelRequest.groupBy({ by: ['status'], where: { companyId, createdAt: { gte: w.start, lt: w.end } }, _count: { _all: true } }),
    converterFor(companyId, currency || undefined),
    getFuelSettings(companyId).catch(() => ({})),
    efficiency(companyId, { from: w.start, to: w.end, groupBy: 'vehicle' }).catch(() => null),
    efficiency(companyId, { from: w.start, to: w.end, groupBy: 'driver' }).catch(() => null),
    efficiency(companyId, { from: w.prevStart, to: w.prevEnd, groupBy: 'vehicle' }).catch(() => null),
  ]);

  const inRange = fills.filter((f) => new Date(f.filledAt) >= w.start);
  const before = fills.filter((f) => new Date(f.filledAt) < w.start);
  const value = (f) => fx.convert(f.totalAmount, f.currency, f.filledAt);
  const totals = (rows, eff) => {
    let litres = D(0); let priced = D(0); let cost = D(0); const unconverted = {};
    for (const f of rows) {
      litres = litres.plus(D(f.litres || 0));
      const v = value(f);
      if (v == null) unconverted[f.currency] = round2(D(unconverted[f.currency] || 0).plus(D(f.totalAmount || 0)));
      else { cost = cost.plus(D(v)); priced = priced.plus(D(f.litres || 0)); }
    }
    // The average price leaves out fills whose cost could not be converted.
    return { litres: round2(litres), cost: round2(cost), avgPrice: Number(priced) > 0 ? round2(cost.div(priced)) : null, kmPerL: eff?.total?.kmPerL ?? null, fills: rows.length, unconverted };
  };
  const now_ = totals(inRange, vehEff);
  const prev = totals(before, prevEff);

  // Trend by day, week or month.
  const keys = bucketsBetween(w.from, w.to, g);
  const trendMap = new Map(keys.map((k) => [k, { litres: D(0), cost: D(0) }]));
  for (const f of inRange) {
    const b = trendMap.get(bucketOf(eatDay(f.filledAt), g));
    if (!b) continue;
    b.litres = b.litres.plus(D(f.litres || 0));
    const v = value(f);
    if (v != null) b.cost = b.cost.plus(D(v));
  }
  const trend = keys.map((k) => ({ key: k, litres: round2(trendMap.get(k).litres), cost: round2(trendMap.get(k).cost) }));

  // Budget: the monthly figure in its own currency, shown in the report currency.
  let budget = null;
  if (settings.monthlyFuelBudget > 0) {
    const bccy = settings.fuelBudgetCurrency || fx.currency;
    const monthly = bccy === fx.currency ? settings.monthlyFuelBudget : fx.convert(settings.monthlyFuelBudget, bccy, now);
    const allocated = monthly == null ? null : budgetFor(monthly, w.from, w.to);
    budget = allocated == null
      ? { missingRate: bccy, monthly: settings.monthlyFuelBudget, currency: bccy }
      : { allocated, spent: now_.cost, remaining: round2(D(allocated).minus(D(now_.cost))), usedPct: pct(now_.cost, allocated), monthly: settings.monthlyFuelBudget, currency: bccy };
  }

  const count = (...s) => requestGroups.filter((r) => s.includes(r.status)).reduce((n, r) => n + r._count._all, 0);
  const requests = { pending: count('REQUESTED'), approved: count('APPROVED'), rejected: count('REJECTED'), fulfilled: count('ISSUED', 'RECONCILED') };

  // Names.
  const vehicleIds = [...new Set(inRange.map((f) => f.vehicleId).filter(Boolean))];
  const driverIds = [...new Set(inRange.map((f) => f.driverId).filter(Boolean))];
  const stationIds = [...new Set(inRange.map((f) => f.stationId).filter(Boolean))];
  const [vehicles, names, stations, credit] = await Promise.all([
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
    driverNames(driverIds),
    stationIds.length ? prisma.fuelStation.findMany({ where: { id: { in: stationIds } }, select: { id: true, name: true } }) : [],
    creditPositions(companyId, stationIds).catch(() => new Map()),
  ]);
  const plate = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const plateOf = (id) => plate.get(id) || null;
  const stationName = new Map(stations.map((s) => [s.id, s.name]));

  // Efficiency overview.
  const vrows = (vehEff?.rows || []).filter((r) => r.kmPerL != null);
  const fleetKmPerL = vehEff?.total?.kmPerL ?? null;
  const efficiencyOut = {
    kmPerL: fleetKmPerL,
    costPerKm: fleetKmPerL > 0 && now_.avgPrice != null ? round2(now_.avgPrice / fleetKmPerL) : null,
    range: vrows.length ? { min: Math.min(...vrows.map((r) => r.kmPerL)), max: Math.max(...vrows.map((r) => r.kmPerL)) } : null,
    trips: vehEff?.total?.trips || 0,
  };

  // Stations: litres and spend in the range, what is still owed on account now.
  const st = new Map();
  for (const f of inRange) {
    const key = f.stationId || (f.stationName ? `name:${f.stationName.trim().toLowerCase()}` : null);
    if (!key) continue;
    const cur = st.get(key) || { key, stationId: f.stationId || null, name: stationName.get(f.stationId) || f.stationName || 'Station', litres: D(0), spend: D(0) };
    cur.litres = cur.litres.plus(D(f.litres || 0));
    const v = value(f);
    if (v != null) cur.spend = cur.spend.plus(D(v));
    st.set(key, cur);
  }
  const stationsOut = [...st.values()].map((s) => {
    const pos = s.stationId ? credit.get(s.stationId) : null;
    const owed = pos ? (pos.currency === fx.currency ? pos.used : fx.convert(pos.used, pos.currency, now)) : 0;
    return { key: s.key, stationId: s.stationId, name: s.name, litres: round2(s.litres), spend: round2(s.spend), outstanding: owed == null ? null : round2(owed) };
  }).sort((a, b) => b.litres - a.litres);

  // Trucks and drivers by litres.
  const sumBy = (field) => {
    const m = new Map();
    for (const f of inRange) if (f[field]) m.set(f[field], (m.get(f[field]) || 0) + Number(f.litres || 0));
    return [...m].map(([id, l]) => ({ id, litres: round2(l) })).sort((a, b) => b.litres - a.litres);
  };
  const trucks = sumBy('vehicleId').map((t) => ({ ...t, truck: plateOf(t.id) }));
  const drvKm = new Map((drvEff?.rows || []).map((r) => [r.key, r.kmPerL]));
  const drivers = sumBy('driverId').slice(0, 5).map((d) => ({ ...d, name: names.get(d.id) || 'Driver', kmPerL: drvKm.get(d.id) ?? null }));

  const alerts = fuelAlerts(inRange, vrows, fleetKmPerL, plateOf);

  const recent = inRange.slice(0, 6).map((f) => ({
    id: f.id, filledAt: f.filledAt, truck: plateOf(f.vehicleId), driver: f.driverId ? names.get(f.driverId) || null : null,
    station: stationName.get(f.stationId) || f.stationName || null, litres: round2(f.litres), amount: round2(f.totalAmount), currency: f.currency,
    status: f.reconciled ? 'RECONCILED' : 'COMPLETED',
  }));

  return {
    currency: fx.currency,
    period: { from: w.from, to: w.to, days: w.days, previousFrom: eatDay(w.prevStart), previousTo: eatDay(new Date(w.prevEnd.getTime() - 1)) },
    granularity: g,
    totals: now_,
    previous: prev,
    trend,
    budget,
    requests,
    efficiency: efficiencyOut,
    stations: stationsOut.slice(0, 6),
    alerts: alerts.slice(0, 8),
    alertCount: alerts.length,
    vehicles: { highest: trucks[0] || null, lowest: trucks.length > 1 ? trucks[trucks.length - 1] : null, count: trucks.length },
    drivers,
    recent,
  };
}
