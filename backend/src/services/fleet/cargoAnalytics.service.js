import prisma from '../../config/prisma.js';
import { CARGO_KIND, CARGO_RECORD_SOURCE } from './cargoMovement.service.js';
import { getFleetCargoSettings } from './cargoSettings.service.js';
import { convertAmount } from '../../utils/displayCurrency.js';

const num = (v) => (v == null ? null : Number(v));
const round = (v, dp = 2) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** dp) / 10 ** dp);

/** "2026-10" -> { start, end } in UTC, end exclusive. */
export function monthBounds(month) {
  const [y, m] = String(month).split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return null;
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

export function monthKey(date) {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return monthKey(d);
}

/** Trip filter shared by every query: scope + client / place / truck filters. */
async function buildTripWhere(scope, q) {
  const where = { ...scope, tripKind: CARGO_KIND, deletedAt: null, status: { not: 'CANCELLED' } };
  if (q.clientId) where.clientId = q.clientId;
  if (q.loadingPoint) where.loadingPoint = { equals: q.loadingPoint, mode: 'insensitive' };
  if (q.offloadingPoint) where.offloadingPoint = { equals: q.offloadingPoint, mode: 'insensitive' };
  if (q.truckNumber) {
    const trucks = await prisma.vehicle.findMany({
      where: { ...scope, registrationNumber: { contains: q.truckNumber.trim(), mode: 'insensitive' } },
      select: { id: true },
    });
    where.vehicleId = { in: trucks.map((t) => t.id) };
  }
  return where;
}

const tripSelect = {
  id: true, companyId: true, shipmentNumber: true, number: true, clientId: true, vehicleId: true,
  loadingPoint: true, offloadingPoint: true, currency: true, status: true,
  expectedRevenue: true, actualRevenue: true, loadedTonnes: true, offloadedTonnes: true,
  loadedTonnesEnteredById: true, offloadedTonnesEnteredById: true,
};

/**
 * Everything the Cargo Analytics page shows for one month:
 * totals, daily trend, cumulative revenue vs target, 12-month history,
 * revenue by client, and tonnage variance by loading / offloading officer.
 *
 * Revenue is counted on the OFFLOADED date (actual revenue), loading figures
 * on the LOADED date. Variance only looks at shipments that have both numbers.
 */
export async function buildCargoAnalytics(scope, q) {
  const month = q.month || monthKey(new Date());
  const bounds = monthBounds(month);
  const historyStart = monthBounds(shiftMonth(month, -11)).start;
  const tripWhere = await buildTripWhere(scope, q);

  const [loadings, offloadings, history, targets, settings] = await Promise.all([
    prisma.loadingRecord.findMany({
      where: { recordSource: CARGO_RECORD_SOURCE, loadedAt: { gte: bounds.start, lt: bounds.end }, trip: tripWhere },
      select: { tripId: true, loadedAt: true, loadedById: true, actualTonnage: true, expectedRevenue: true, trip: { select: tripSelect } },
    }),
    prisma.offloadingRecord.findMany({
      where: { recordSource: CARGO_RECORD_SOURCE, offloadedDate: { gte: bounds.start, lt: bounds.end }, trip: tripWhere },
      select: {
        tripId: true, offloadedDate: true, offloadedById: true, offloadedTonnes: true, actualRevenue: true,
        trip: { select: { ...tripSelect, loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1, select: { loadedById: true, actualTonnage: true } } } },
      },
    }),
    prisma.offloadingRecord.findMany({
      where: { recordSource: CARGO_RECORD_SOURCE, offloadedDate: { gte: historyStart, lt: bounds.end }, trip: tripWhere },
      select: { offloadedDate: true, actualRevenue: true, offloadedTonnes: true, trip: { select: { actualRevenue: true, offloadedTonnes: true, currency: true } } },
    }),
    prisma.cargoMonthlyTarget.findMany({
      where: { ...(scope.companyId ? { companyId: scope.companyId } : {}), month: { gte: shiftMonth(month, -11), lte: month } },
    }),
    scope.companyId && typeof scope.companyId === 'string' ? getFleetCargoSettings(scope.companyId) : null,
  ]);

  // Revenue is reported in one currency: the viewer's chosen display currency
  // (converted with their rate), else the most common one this month.
  const display = q.display || null;
  const currencyCount = new Map();
  for (const r of [...offloadings, ...loadings]) currencyCount.set(r.trip.currency, (currencyCount.get(r.trip.currency) || 0) + 1);
  const recordedCurrency = [...currencyCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    || settings?.defaultCurrency || targets[0]?.currency || 'USD';
  const currency = display?.currency || recordedCurrency;
  // Amount in the reported currency, or null when it can't be expressed in it.
  const money = (amount, from) => {
    if (amount == null) return 0;
    const source = from || recordedCurrency;
    if (display) return convertAmount(amount, source, display);
    return source === currency ? num(amount) : null;
  };
  const sameCurrency = (trip) => money(1, trip.currency) != null;

  // ---- Totals ----
  const loadedTonnes = loadings.reduce((s, r) => s + (num(r.actualTonnage ?? r.trip.loadedTonnes) || 0), 0);
  const expectedRevenue = loadings.reduce((s, r) => s + (money(r.expectedRevenue ?? r.trip.expectedRevenue, r.trip.currency) || 0), 0);
  const deliveredTonnes = offloadings.reduce((s, r) => s + (num(r.offloadedTonnes ?? r.trip.offloadedTonnes) || 0), 0);
  const actualRevenue = offloadings.reduce((s, r) => s + (money(r.actualRevenue ?? r.trip.actualRevenue, r.trip.currency) || 0), 0);
  const otherCurrency = offloadings.filter((r) => !sameCurrency(r.trip)).length;

  // ---- Daily trend + cumulative revenue ----
  const daysInMonth = Math.round((bounds.end - bounds.start) / 86400000);
  const days = Array.from({ length: daysInMonth }, (_, i) => ({ day: i + 1, loadedTonnes: 0, deliveredTonnes: 0, loads: 0, offloads: 0, revenue: 0 }));
  for (const r of loadings) {
    const d = days[new Date(r.loadedAt).getUTCDate() - 1];
    d.loads += 1;
    d.loadedTonnes += num(r.actualTonnage ?? r.trip.loadedTonnes) || 0;
  }
  for (const r of offloadings) {
    const d = days[new Date(r.offloadedDate).getUTCDate() - 1];
    d.offloads += 1;
    d.deliveredTonnes += num(r.offloadedTonnes ?? r.trip.offloadedTonnes) || 0;
    d.revenue += money(r.actualRevenue ?? r.trip.actualRevenue, r.trip.currency) || 0;
  }
  const targetByMonth = new Map();
  for (const t of targets) {
    const value = display ? convertAmount(t.revenueTarget, t.currency || recordedCurrency, display) : Number(t.revenueTarget);
    if (value != null) targetByMonth.set(t.month, (targetByMonth.get(t.month) || 0) + value);
  }
  const target = targetByMonth.get(month) ?? null;
  let running = 0;
  const trend = days.map((d) => {
    running += d.revenue;
    return {
      ...d,
      loadedTonnes: round(d.loadedTonnes),
      deliveredTonnes: round(d.deliveredTonnes),
      revenue: round(d.revenue),
      cumulativeRevenue: round(running),
      targetPace: target != null ? round((target * d.day) / daysInMonth) : null,
    };
  });

  // ---- Days left (only meaningful for the current month) ----
  const now = new Date();
  const isCurrent = now >= bounds.start && now < bounds.end;
  const daysLeft = isCurrent ? daysInMonth - now.getUTCDate() : (now < bounds.start ? daysInMonth : 0);

  // ---- 12-month history ----
  const historyMap = new Map();
  for (let i = 11; i >= 0; i -= 1) historyMap.set(shiftMonth(month, -i), { revenue: 0, deliveredTonnes: 0, offloads: 0 });
  for (const r of history) {
    const h = historyMap.get(monthKey(r.offloadedDate));
    if (!h) continue;
    h.offloads += 1;
    h.deliveredTonnes += num(r.offloadedTonnes ?? r.trip.offloadedTonnes) || 0;
    h.revenue += money(r.actualRevenue ?? r.trip.actualRevenue, r.trip.currency) || 0;
  }
  const months = [...historyMap.entries()].map(([m, h]) => ({
    month: m,
    revenue: round(h.revenue),
    deliveredTonnes: round(h.deliveredTonnes),
    offloads: h.offloads,
    target: targetByMonth.get(m) ?? null,
  }));

  // ---- Revenue by client ----
  const byClient = new Map();
  for (const r of offloadings) {
    const k = r.trip.clientId || 'none';
    const c = byClient.get(k) || { clientId: r.trip.clientId, revenue: 0, deliveredTonnes: 0, shipments: 0 };
    c.shipments += 1;
    c.deliveredTonnes += num(r.offloadedTonnes ?? r.trip.offloadedTonnes) || 0;
    c.revenue += money(r.actualRevenue ?? r.trip.actualRevenue, r.trip.currency) || 0;
    byClient.set(k, c);
  }

  // ---- Variance: loaded vs delivered, attributed to both officers ----
  const tonThreshold = Number(settings?.varianceTonnageThreshold ?? 0.5);
  const pctThreshold = Number(settings?.variancePercentThreshold ?? 2);
  const variances = [];
  for (const r of offloadings) {
    const lr = r.trip.loadingRecords?.[0];
    const loaded = num(lr?.actualTonnage ?? r.trip.loadedTonnes);
    const delivered = num(r.offloadedTonnes ?? r.trip.offloadedTonnes);
    if (loaded == null || delivered == null) continue;
    const variance = loaded - delivered;
    const pct = loaded > 0 ? (variance / loaded) * 100 : 0;
    variances.push({
      tripId: r.tripId,
      shipment: r.trip.shipmentNumber || r.trip.number,
      vehicleId: r.trip.vehicleId,
      clientId: r.trip.clientId,
      route: [r.trip.loadingPoint, r.trip.offloadingPoint].filter(Boolean).join(' → '),
      loaded: round(loaded),
      delivered: round(delivered),
      variance: round(variance),
      variancePct: round(pct),
      flagged: Math.abs(variance) > tonThreshold || Math.abs(pct) > pctThreshold,
      loaderId: lr?.loadedById || r.trip.loadedTonnesEnteredById || null,
      offloaderId: r.offloadedById || r.trip.offloadedTonnesEnteredById || null,
      offloadedDate: r.offloadedDate,
    });
  }

  const officerStats = (key, counterpartKey) => {
    const map = new Map();
    for (const v of variances) {
      const id = v[key] || 'unknown';
      const o = map.get(id) || { userId: v[key], shipments: 0, flagged: 0, varianceSum: 0, shortTonnes: 0, counterparts: new Set(), flaggedCounterparts: new Set() };
      o.shipments += 1;
      o.varianceSum += v.variance;
      if (v.variance > 0) o.shortTonnes += v.variance;
      o.counterparts.add(v[counterpartKey] || 'unknown');
      if (v.flagged) { o.flagged += 1; o.flaggedCounterparts.add(v[counterpartKey] || 'unknown'); }
      map.set(id, o);
    }
    return [...map.values()].map((o) => ({
      userId: o.userId,
      shipments: o.shipments,
      flagged: o.flagged,
      flaggedPct: round((o.flagged / o.shipments) * 100, 1),
      avgVariance: round(o.varianceSum / o.shipments),
      shortTonnes: round(o.shortTonnes),
      // Flags spread across several different counterparts point at this officer, not the other side.
      flaggedWithDifferentCounterparts: o.flaggedCounterparts.size,
    })).sort((a, b) => b.flagged - a.flagged || b.shipments - a.shipments);
  };

  // ---- Names for ids ----
  const userIds = [...new Set(variances.flatMap((v) => [v.loaderId, v.offloaderId]).filter(Boolean))];
  const clientIds = [...new Set([...byClient.values()].map((c) => c.clientId).concat(variances.map((v) => v.clientId)).filter(Boolean))];
  const vehicleIds = [...new Set(variances.map((v) => v.vehicleId).filter(Boolean))];
  const [users, clients, vehicles] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
  ]);
  const userName = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const truck = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const nameOf = (id) => (id ? userName.get(id) || 'Unknown user' : 'Not recorded (import)');

  const flaggedCount = variances.filter((v) => v.flagged).length;
  const varianceTonnes = variances.reduce((s, v) => s + v.variance, 0);

  return {
    month,
    currency,
    exchangeRate: display ? { usdTzs: display.rate } : null,
    otherCurrencyShipments: otherCurrency,
    thresholds: { tonnes: tonThreshold, percent: pctThreshold },
    totals: {
      loads: loadings.length,
      offloads: offloadings.length,
      loadedTonnes: round(loadedTonnes),
      deliveredTonnes: round(deliveredTonnes),
      expectedRevenue: round(expectedRevenue),
      actualRevenue: round(actualRevenue),
      varianceTonnes: round(varianceTonnes),
      comparedShipments: variances.length,
      flagged: flaggedCount,
      flaggedPct: variances.length ? round((flaggedCount / variances.length) * 100, 1) : 0,
    },
    target: {
      revenue: target,
      achieved: round(actualRevenue),
      pct: target ? round((actualRevenue / target) * 100, 1) : null,
      remaining: target != null ? round(Math.max(0, target - actualRevenue)) : null,
      daysInMonth,
      daysLeft,
      neededPerDay: target != null && daysLeft > 0 ? round(Math.max(0, target - actualRevenue) / daysLeft) : null,
    },
    trend,
    months,
    byClient: [...byClient.values()]
      .map((c) => ({ ...c, name: c.clientId ? clientName.get(c.clientId) || 'Unknown client' : 'No client', revenue: round(c.revenue), deliveredTonnes: round(c.deliveredTonnes) }))
      .sort((a, b) => b.revenue - a.revenue),
    loadingOfficers: officerStats('loaderId', 'offloaderId').map((o) => ({ ...o, name: nameOf(o.userId) })),
    offloadingOfficers: officerStats('offloaderId', 'loaderId').map((o) => ({ ...o, name: nameOf(o.userId) })),
    flaggedShipments: variances
      .filter((v) => v.flagged)
      .sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance))
      .slice(0, 50)
      .map((v) => ({
        ...v,
        truck: truck.get(v.vehicleId) || null,
        client: clientName.get(v.clientId) || null,
        loader: nameOf(v.loaderId),
        offloader: nameOf(v.offloaderId),
      })),
  };
}
