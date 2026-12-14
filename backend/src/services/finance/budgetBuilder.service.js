/*
 * Budget Builder: a draft budget calculated from FleetOps data instead of
 * last year's totals plus one percentage.
 *
 * 1. Baseline. The last 12 complete months before the budget year:
 *    - the journal, by account and calendar month (the reconciliation target),
 *      with months that have no postings, and unusually large months a
 *      reviewer may want to leave out (a one-off repair, say)
 *    - delivered trips by route: trips per month, tonnes and rate (per tonne)
 *      or revenue per trip (per container), km, litres and fuel cost per trip,
 *      and driver, border and loading costs per trip
 *    - the effective fuel price (litre-weighted, last 90 days) and its age
 *    Each route gets a confidence from how many trips it rests on; with too few
 *    it is a data gap and starts switched off.
 *
 * 2. Drivers, all editable: per route the trips each month, tonnes, rate, km
 *    and litres per km (loaded and empty), per-trip costs; the fuel price with
 *    changes from a month on; for every other account a method (last year's
 *    month ±%, by hand, or left out) and months to exclude.
 *
 * 3. Calculation (pure, also run on the server when applying, never trusted
 *    from the browser): monthly amounts per account, each line noting the
 *    formula behind it, and base / downside / upside totals by month. The
 *    scenarios move route volumes, fuel price and rates; accounts set from last
 *    year or by hand stay as they are in every scenario.
 *
 * Route-modelled accounts: REVENUE, COST:FUEL, COST:DRIVER, COST:BORDER,
 * COST:LOADING. The baseline shows how much of each account's journal total
 * the routes explain, so fuel bought off-trip (a depot, a generator) is not
 * silently lost: switch that account to last year's months instead.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { D, round2 } from './money.js';
import { converterFor, loadCostLines, loadRevenueLines } from './ledger.service.js';
import { loadBooks } from './statements.service.js';
import { budgetAccounts } from './budgets.service.js';

export const ROUTE_ACCOUNTS = { revenue: 'REVENUE', fuel: 'COST:FUEL', driver: 'COST:DRIVER', border: 'COST:BORDER', loading: 'COST:LOADING' };
const ROUTE_KEYS = new Set(Object.values(ROUTE_ACCOUNTS));
export const METHODS = ['ROUTES', 'BASELINE', 'MANUAL', 'NONE'];
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const UNUSUAL_FACTOR = 2.5;
const FUEL_PRICE_DAYS = 90;
const zeros = () => Array(12).fill(0);
const r1 = (n) => Math.round(Number(n || 0) * 10) / 10;
const r3 = (n) => Math.round(Number(n || 0) * 1000) / 1000;
const num = (v) => (v == null || v === '' ? 0 : Number(v));

/** The 12 complete months the baseline reads: up to the end of last month, never into the budget year. */
export function baselineWindow(year, now = new Date()) {
  const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
  const yearBefore = new Date(year - 1, 11, 31, 23, 59, 59, 999);
  const to = lastMonthEnd < yearBefore ? lastMonthEnd : yearBefore;
  const from = new Date(to.getFullYear(), to.getMonth() - 11, 1);
  return { from, to };
}

const median = (xs) => {
  const s = xs.filter((x) => x > 0).sort((a, b) => a - b);
  if (!s.length) return 0;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** Journal amounts per account by calendar month inside the window (pure); income and costs positive. */
export function journalByMonth(lines, { from, to }, accountTypes) {
  const out = new Map();
  for (const l of lines) {
    const type = accountTypes.get(l.key);
    if (!type) continue;
    const d = new Date(l.date);
    if (d < from || d > to) continue;
    const v = type === 'INCOME' ? D(l.cr).minus(D(l.dr)) : D(l.dr).minus(D(l.cr));
    const row = out.get(l.key) || zeros();
    row[d.getMonth()] = round2(D(row[d.getMonth()]).plus(v));
    out.set(l.key, row);
  }
  return out;
}

/** Months that look one-off: over 2.5× the median of the account's active months (pure). */
export function unusualMonths(months) {
  const active = months.filter((x) => x > 0);
  if (active.length < 3) return [];
  const m = median(months);
  return months.map((v, i) => (v > m * UNUSUAL_FACTOR ? i + 1 : null)).filter(Boolean);
}

export function confidenceOf(trips) {
  if (trips >= 12) return 'HIGH';
  if (trips >= 4) return 'MEDIUM';
  return 'LOW';
}

/** Route figures from trips, fuel and per-trip costs (pure). Amounts already converted. */
export function routeStats(trips, { fuelByTrip, costByTrip, routes, window }) {
  const by = new Map();
  for (const t of trips) {
    if (!t.routeId) continue;
    const r = by.get(t.routeId) || { trips: [], months: zeros() };
    r.trips.push(t);
    r.months[new Date(t.date).getMonth()] += 1;
    by.set(t.routeId, r);
  }
  const routeById = new Map(routes.map((r) => [r.id, r]));
  const spanMonths = (first) => {
    const f = new Date(first);
    const months = (window.to.getFullYear() - f.getFullYear()) * 12 + (window.to.getMonth() - f.getMonth()) + 1;
    return Math.max(1, Math.min(12, months));
  };
  return [...by.entries()].map(([routeId, r]) => {
    const n = r.trips.length;
    const route = routeById.get(routeId);
    const sum = (f) => r.trips.reduce((s, t) => s + (Number(f(t)) || 0), 0);
    const tonneTrips = r.trips.filter((t) => t.tonnes > 0);
    const perTon = r.trips.filter((t) => t.rateBasis === 'PER_TON').length;
    const kmTrips = r.trips.filter((t) => t.km > 0);
    const fuelTrips = r.trips.filter((t) => fuelByTrip.get(t.id)?.litres > 0);
    const km = kmTrips.length ? sum((t) => (t.km > 0 ? t.km : 0)) / kmTrips.length : Number(route?.distanceKm || 0);
    const litres = fuelTrips.reduce((s, t) => s + fuelByTrip.get(t.id).litres, 0);
    const fuelKm = fuelTrips.reduce((s, t) => s + (t.km > 0 ? t.km : Number(route?.distanceKm || 0)), 0);
    const standardLpk = route?.fuelStandardKmPerL ? 1 / Number(route.fuelStandardKmPerL) : null;
    const lpk = fuelKm > 0 && litres > 0 ? litres / fuelKm : standardLpk;
    const revenue = sum((t) => t.revenue);
    const tonnes = tonneTrips.reduce((s, t) => s + t.tonnes, 0);
    const first = r.trips.reduce((a, t) => (new Date(t.date) < new Date(a) ? t.date : a), r.trips[0].date);
    const perTrip = (group) => round2(r.trips.reduce((s, t) => s + (costByTrip.get(t.id)?.[group] || 0), 0) / n);
    return {
      routeId,
      label: route?.name || [route?.origin, route?.destination].filter(Boolean).join(' – ') || 'Route',
      trips: n,
      months: r.months,
      avgTripsPerMonth: r1(n / spanMonths(first)),
      confidence: confidenceOf(n),
      rateBasis: perTon * 2 >= n && tonneTrips.length ? 'PER_TON' : 'PER_TRIP',
      revenuePerTrip: round2(revenue / n),
      tonnesPerTrip: tonneTrips.length ? r1(tonnes / tonneTrips.length) : 0,
      ratePerTonne: tonnes > 0 ? round2(tonneTrips.reduce((s, t) => s + t.revenue, 0) / tonnes) : 0,
      kmPerTrip: Math.round(km),
      litresPerKm: lpk ? r3(lpk) : null,
      litresSource: fuelKm > 0 && litres > 0 ? 'FILLS' : standardLpk ? 'ROUTE_STANDARD' : 'NONE',
      fuelTrips: fuelTrips.length,
      fuelCostPerTrip: fuelTrips.length ? round2(fuelTrips.reduce((s, t) => s + fuelByTrip.get(t.id).cost, 0) / fuelTrips.length) : 0,
      driverPerTrip: perTrip('DRIVER'),
      borderPerTrip: perTrip('BORDER'),
      loadingPerTrip: perTrip('LOADING'),
    };
  }).sort((a, b) => b.trips - a.trips);
}

/** What the last 12 complete months show, for one company and budget year. */
export async function builderBaseline(companyId, year, { now = new Date() } = {}) {
  const window = baselineWindow(year, now);
  const where = { companyId };
  const { convert, currency } = await converterFor(companyId);
  const accounts = budgetAccounts();
  const types = new Map(accounts.map((a) => [a.key, a.type]));
  const [books, revenueLines, priceRows] = await Promise.all([
    loadBooks(where, { to: window.to, convert }),
    loadRevenueLines(where, window.from, window.to),
    prisma.fuelTransaction.findMany({ where: { ...where, filledAt: { gte: new Date(window.to.getTime() - FUEL_PRICE_DAYS * 864e5), lte: now } }, select: { litres: true, pricePerLitre: true, currency: true, filledAt: true }, orderBy: { filledAt: 'desc' }, take: 2000 }),
  ]);
  const journal = journalByMonth(books.lines, window, types);
  const tripIds = revenueLines.map((t) => t.tripId);
  const [tripRows, fills, costLines, routes] = await Promise.all([
    tripIds.length ? prisma.trip.findMany({ where: { id: { in: tripIds } }, select: { id: true, rateBasis: true, loadedTonnes: true, offloadedTonnes: true } }) : [],
    tripIds.length ? prisma.fuelTransaction.findMany({ where: { tripId: { in: tripIds } }, select: { tripId: true, litres: true, totalAmount: true, currency: true, filledAt: true } }) : [],
    tripIds.length ? loadCostLines(where, { tripIds }) : [],
    prisma.route.findMany({ where: { id: { in: [...new Set(revenueLines.map((t) => t.routeId).filter(Boolean))] } }, select: { id: true, name: true, origin: true, destination: true, distanceKm: true, fuelStandardKmPerL: true } }),
  ]);
  const tripBy = new Map(tripRows.map((t) => [t.id, t]));
  const fuelByTrip = new Map();
  for (const f of fills) {
    const cost = convert(Number(f.totalAmount), f.currency, f.filledAt);
    if (cost == null) continue;
    const row = fuelByTrip.get(f.tripId) || { litres: 0, cost: 0 };
    row.litres += Number(f.litres); row.cost += cost;
    fuelByTrip.set(f.tripId, row);
  }
  const costByTrip = new Map();
  for (const c of costLines) {
    if (!c.tripId || !['DRIVER', 'BORDER', 'LOADING'].includes(c.group) || c.pending) continue;
    const v = convert(c.amount, c.currency, c.date);
    if (v == null) continue;
    const row = costByTrip.get(c.tripId) || {};
    row[c.group] = (row[c.group] || 0) + v;
    costByTrip.set(c.tripId, row);
  }
  let unconvertedTrips = 0;
  const trips = revenueLines.map((t) => {
    const revenue = convert(t.amount, t.currency, t.date);
    if (revenue == null) { unconvertedTrips += 1; return null; }
    const row = tripBy.get(t.tripId) || {};
    return { id: t.tripId, routeId: t.routeId, date: t.date, revenue, km: Number(t.distanceKm || 0), rateBasis: row.rateBasis || null, tonnes: Number(row.offloadedTonnes || row.loadedTonnes || 0) };
  }).filter(Boolean);
  const routeRows = routeStats(trips, { fuelByTrip, costByTrip, routes, window });

  // Effective fuel price: litre-weighted over the last 90 days, in the reporting currency.
  let litres = 0; let spend = 0;
  for (const f of priceRows) {
    const v = convert(Number(f.pricePerLitre), f.currency, f.filledAt);
    if (v == null) continue;
    litres += Number(f.litres); spend += v * Number(f.litres);
  }
  const lastFill = priceRows[0]?.filledAt || null;
  const fuelPrice = { price: litres > 0 ? round2(spend / litres) : null, litres: round2(litres), lastFill, ageDays: lastFill ? Math.floor((now - new Date(lastFill)) / 864e5) : null, days: FUEL_PRICE_DAYS };

  // How much of each route-modelled account the routes explain.
  const routed = trips.filter((t) => t.routeId);
  const explained = {
    REVENUE: routed.reduce((s, t) => s + t.revenue, 0),
    'COST:FUEL': routed.reduce((s, t) => s + (fuelByTrip.get(t.id)?.cost || 0), 0),
    'COST:DRIVER': routed.reduce((s, t) => s + (costByTrip.get(t.id)?.DRIVER || 0), 0),
    'COST:BORDER': routed.reduce((s, t) => s + (costByTrip.get(t.id)?.BORDER || 0), 0),
    'COST:LOADING': routed.reduce((s, t) => s + (costByTrip.get(t.id)?.LOADING || 0), 0),
  };
  const accountRows = accounts.map((a) => {
    const months = journal.get(a.key) || zeros();
    const total = round2(months.reduce((s, x) => s + x, 0));
    return {
      key: a.key, label: a.label, type: a.type, group: a.group, months, total,
      monthsWithData: months.filter((x) => x !== 0).length,
      unusual: unusualMonths(months),
      routeModelled: ROUTE_KEYS.has(a.key),
      routeExplained: ROUTE_KEYS.has(a.key) ? round2(explained[a.key]) : null,
      routeShare: ROUTE_KEYS.has(a.key) && total > 0 ? Math.round((explained[a.key] / total) * 100) : null,
    };
  }).filter((a) => a.total !== 0 || a.routeModelled);

  const gaps = [];
  if (!routeRows.length) gaps.push({ code: 'NO_ROUTES', message: 'No delivered trips on a saved route in the baseline: revenue and fuel cannot be built from routes. Use last year\'s months or enter them by hand.' });
  for (const r of routeRows.filter((x) => x.confidence === 'LOW')) gaps.push({ code: 'THIN_ROUTE', routeId: r.routeId, message: `${r.label}: only ${r.trips} trip${r.trips === 1 ? '' : 's'} in the baseline. Enter its volume and rate yourself, or leave it out.` });
  for (const r of routeRows.filter((x) => !x.litresPerKm)) gaps.push({ code: 'NO_FUEL_RATE', routeId: r.routeId, message: `${r.label}: no fuel fills or route standard to work out litres per km.` });
  if (fuelPrice.price == null) gaps.push({ code: 'NO_FUEL_PRICE', message: `No fuel bought in the last ${FUEL_PRICE_DAYS} days: enter the fuel price.` });
  else if (fuelPrice.ageDays > 30) gaps.push({ code: 'OLD_FUEL_PRICE', message: `The latest fuel fill is ${fuelPrice.ageDays} days old: check the fuel price.` });
  const thinAccounts = accountRows.filter((a) => a.total !== 0 && a.monthsWithData < 6);
  if (thinAccounts.length) gaps.push({ code: 'SHORT_HISTORY', message: `${thinAccounts.length} account${thinAccounts.length === 1 ? ' has' : 's have'} postings in fewer than 6 of the 12 months: a month with nothing may be missing data, not a real zero.` });
  if (Object.keys(books.unconverted || {}).length || unconvertedTrips) gaps.push({ code: 'NO_RATE', message: `Some amounts have no exchange rate and are left out${unconvertedTrips ? ` (${unconvertedTrips} trip${unconvertedTrips === 1 ? '' : 's'})` : ''}.` });

  return {
    year, currency,
    window: { from: window.from.toISOString(), to: window.to.toISOString() },
    accounts: accountRows,
    routes: routeRows,
    fuelPrice,
    unroutedTrips: trips.length - routed.length,
    gaps,
  };
}

/** Starting drivers from a baseline (pure). */
export function defaultDrivers(baseline) {
  const routes = baseline.routes.map((r) => ({
    routeId: r.routeId, label: r.label, include: r.confidence !== 'LOW',
    rateBasis: r.rateBasis, tonnesPerTrip: r.tonnesPerTrip, ratePerTonne: r.ratePerTonne, revenuePerTrip: r.revenuePerTrip,
    loadedKm: r.kmPerTrip, emptyKm: 0, litresPerKmLoaded: r.litresPerKm || 0, litresPerKmEmpty: r.litresPerKm ? r3(r.litresPerKm * 0.75) : 0,
    driverPerTrip: r.driverPerTrip, borderPerTrip: r.borderPerTrip, loadingPerTrip: r.loadingPerTrip,
    tripsPerMonth: Array(12).fill(r.avgTripsPerMonth),
  }));
  const anyRoute = routes.some((r) => r.include);
  const accounts = {};
  for (const a of baseline.accounts) {
    accounts[a.key] = { method: a.routeModelled && anyRoute ? 'ROUTES' : a.total !== 0 ? 'BASELINE' : 'NONE', pct: 0 };
  }
  return {
    routes,
    fuel: { price: baseline.fuelPrice.price || 0, changes: [] },
    accounts,
    manual: {},
    exclusions: [],
    scenarios: { downside: { volumePct: -10, fuelPct: 10, ratePct: 0 }, upside: { volumePct: 10, fuelPct: -5, ratePct: 0 } },
  };
}

const bad = (m) => { throw ApiError.badRequest(m); };
const nonNeg = (v, what, max = 1e12) => { const n = num(v); if (!Number.isFinite(n) || n < 0 || n > max) bad(`${what} must be a number from 0`); return n; };
const pct = (v, what) => { const n = num(v); if (!Number.isFinite(n) || n < -100 || n > 500) bad(`${what} must be between -100% and 500%`); return n; };
const twelve = (arr, what) => { if (!Array.isArray(arr) || arr.length !== 12) bad(`${what} needs 12 months`); return arr.map((v, i) => nonNeg(v, `${what} (${MONTH_NAMES[i]})`)); };

/** Validate drivers from the browser (pure): every number, month and method. */
export function cleanDrivers(input = {}) {
  const valid = new Set(budgetAccounts().map((a) => a.key));
  const routes = (Array.isArray(input.routes) ? input.routes : []).slice(0, 100).map((r, i) => {
    const label = String(r?.label || `Route ${i + 1}`).slice(0, 120);
    return {
      routeId: r?.routeId ? String(r.routeId) : null, label, include: !!r?.include,
      rateBasis: r?.rateBasis === 'PER_TON' ? 'PER_TON' : 'PER_TRIP',
      tonnesPerTrip: nonNeg(r?.tonnesPerTrip, `${label}: tonnes per trip`, 1e5),
      ratePerTonne: nonNeg(r?.ratePerTonne, `${label}: rate per tonne`),
      revenuePerTrip: nonNeg(r?.revenuePerTrip, `${label}: revenue per trip`),
      loadedKm: nonNeg(r?.loadedKm, `${label}: loaded km`, 1e5),
      emptyKm: nonNeg(r?.emptyKm, `${label}: empty km`, 1e5),
      litresPerKmLoaded: nonNeg(r?.litresPerKmLoaded, `${label}: litres per km loaded`, 10),
      litresPerKmEmpty: nonNeg(r?.litresPerKmEmpty, `${label}: litres per km empty`, 10),
      driverPerTrip: nonNeg(r?.driverPerTrip, `${label}: driver cost per trip`),
      borderPerTrip: nonNeg(r?.borderPerTrip, `${label}: border cost per trip`),
      loadingPerTrip: nonNeg(r?.loadingPerTrip, `${label}: loading cost per trip`),
      tripsPerMonth: twelve(r?.tripsPerMonth, `${label}: trips`),
    };
  });
  const changes = (Array.isArray(input.fuel?.changes) ? input.fuel.changes : []).slice(0, 12).map((c) => {
    const m = Number(c?.fromMonth);
    if (!MONTHS.includes(m)) bad('A fuel price change needs a month from 1 to 12');
    return { fromMonth: m, pct: pct(c?.pct, 'A fuel price change') };
  });
  const accounts = {};
  for (const [key, a] of Object.entries(input.accounts || {})) {
    if (!valid.has(key)) bad(`${key} cannot be budgeted`);
    const method = METHODS.includes(a?.method) ? a.method : bad(`Unknown method for ${key}`);
    if (method === 'ROUTES' && !ROUTE_KEYS.has(key)) bad(`${key} cannot be built from routes`);
    accounts[key] = { method, pct: pct(a?.pct, `The change for ${key}`) };
  }
  const manual = {};
  for (const [key, months] of Object.entries(input.manual || {})) {
    if (!valid.has(key)) bad(`${key} cannot be budgeted`);
    manual[key] = twelve(months, key);
  }
  const exclusions = (Array.isArray(input.exclusions) ? input.exclusions : []).slice(0, 500).map((e) => {
    if (!valid.has(e?.key) || !MONTHS.includes(Number(e?.month))) bad('An exclusion needs an account and a month');
    return { key: e.key, month: Number(e.month), reason: e.reason ? String(e.reason).slice(0, 200) : null };
  });
  const scen = (s, name) => ({ volumePct: pct(s?.volumePct, `${name} volume`), fuelPct: pct(s?.fuelPct, `${name} fuel price`), ratePct: pct(s?.ratePct, `${name} rate`) });
  return {
    routes,
    fuel: { price: nonNeg(input.fuel?.price, 'Fuel price', 1e6), changes },
    accounts, manual, exclusions,
    scenarios: { downside: scen(input.scenarios?.downside, 'Downside'), upside: scen(input.scenarios?.upside, 'Upside') },
    notes: input.notes ? String(input.notes).slice(0, 4000) : '',
  };
}

/** The draft's assumptions with the builder's note added once (pure). */
export function withBuilderNote(assumptions, note) {
  const cur = assumptions || '';
  const add = (note || '').trim();
  if (!add || cur.includes(add)) return assumptions ?? null;
  return [cur.trim(), add].filter(Boolean).join('\n\n').slice(0, 8000);
}

/** Fuel price for each month after the changes (pure). */
export function fuelPrices(fuel) {
  const changes = [...(fuel.changes || [])].sort((a, b) => a.fromMonth - b.fromMonth);
  return MONTHS.map((m) => changes.filter((c) => c.fromMonth <= m).reduce((p, c) => p * (1 + c.pct / 100), num(fuel.price)));
}

/** Route-built amounts per account and month, under a scenario's multipliers (pure). */
export function routeAmounts(drivers, { volumePct = 0, fuelPct = 0, ratePct = 0 } = {}) {
  const prices = fuelPrices(drivers.fuel).map((p) => p * (1 + fuelPct / 100));
  const out = Object.fromEntries(Object.values(ROUTE_ACCOUNTS).map((k) => [k, zeros()]));
  const trips = zeros();
  for (const r of drivers.routes.filter((x) => x.include)) {
    MONTHS.forEach((m, i) => {
      const n = num(r.tripsPerMonth[i]) * (1 + volumePct / 100);
      if (!n) return;
      trips[i] += n;
      const rev = r.rateBasis === 'PER_TON' ? n * num(r.tonnesPerTrip) * num(r.ratePerTonne) : n * num(r.revenuePerTrip);
      const litres = n * (num(r.loadedKm) * num(r.litresPerKmLoaded) + num(r.emptyKm) * num(r.litresPerKmEmpty));
      out.REVENUE[i] += rev * (1 + ratePct / 100);
      out['COST:FUEL'][i] += litres * prices[i];
      out['COST:DRIVER'][i] += n * num(r.driverPerTrip);
      out['COST:BORDER'][i] += n * num(r.borderPerTrip);
      out['COST:LOADING'][i] += n * num(r.loadingPerTrip);
    });
  }
  for (const k of Object.keys(out)) out[k] = out[k].map(round2);
  return { amounts: out, trips: trips.map(r1), prices: prices.map(round2) };
}

/**
 * Calculate the budget from a baseline and drivers (pure).
 * Returns per-account monthly amounts with their method and a note per line,
 * the lines to save, and base / downside / upside totals by month.
 */
export function calculateBudget(baseline, drivers) {
  const accounts = new Map(budgetAccounts().map((a) => [a.key, a]));
  const base = new Map(baseline.accounts.map((a) => [a.key, a]));
  const excluded = new Map();
  for (const e of drivers.exclusions) excluded.set(`${e.key}|${e.month}`, e);
  const routesIncluded = drivers.routes.filter((r) => r.include);
  const scenarioRoutes = {
    base: routeAmounts(drivers),
    downside: routeAmounts(drivers, drivers.scenarios.downside),
    upside: routeAmounts(drivers, drivers.scenarios.upside),
  };
  const warnings = [];
  const fromBaseline = (key, change) => {
    const months = base.get(key)?.months || zeros();
    const kept = months.filter((_, i) => !excluded.has(`${key}|${i + 1}`));
    const fill = median(kept);
    return months.map((v, i) => round2((excluded.has(`${key}|${i + 1}`) ? fill : v) * (1 + change / 100)));
  };
  const keys = [...new Set([...Object.keys(drivers.accounts), ...Object.keys(drivers.manual)])].filter((k) => accounts.has(k));
  const rows = [];
  for (const key of keys) {
    const a = accounts.get(key);
    const setting = drivers.accounts[key] || { method: drivers.manual[key] ? 'MANUAL' : 'NONE', pct: 0 };
    const amountsFor = (scenario) => {
      if (setting.method === 'ROUTES') return scenarioRoutes[scenario].amounts[key];
      if (setting.method === 'BASELINE') return fromBaseline(key, setting.pct);
      if (setting.method === 'MANUAL') return (drivers.manual[key] || zeros()).map(round2);
      return zeros();
    };
    const months = amountsFor('base');
    const b = base.get(key);
    let note;
    if (setting.method === 'ROUTES') {
      note = `Built from ${routesIncluded.length} route${routesIncluded.length === 1 ? '' : 's'}: ${
        key === 'REVENUE' ? 'trips × tonnes × rate per tonne, or trips × revenue per trip'
          : key === 'COST:FUEL' ? 'trips × (loaded km × L/km + empty km × L/km) × fuel price'
            : 'trips × cost per trip'}`;
      if (b?.routeShare != null && b.routeShare < 80 && b.total > 0) warnings.push({ key, message: `${a.label}: routes explain only ${b.routeShare}% of last year's ${a.label.toLowerCase()} — the rest (off-route items) is not in this budget unless you add it.` });
    } else if (setting.method === 'BASELINE') {
      note = `Last 12 months${setting.pct ? ` ${setting.pct > 0 ? '+' : ''}${setting.pct}%` : ''}`;
      const missing = (b?.months || zeros()).filter((x) => x === 0).length;
      if (b && missing >= 6 && b.total !== 0) warnings.push({ key, message: `${a.label}: ${missing} of the 12 baseline months have no postings.` });
    } else if (setting.method === 'MANUAL') note = 'Entered by hand';
    rows.push({
      key, label: a.label, type: a.type, group: a.group, method: setting.method, pct: setting.pct,
      months, total: round2(months.reduce((s, x) => s + x, 0)), baselineTotal: b?.total || 0,
      downside: amountsFor('downside'), upside: amountsFor('upside'), note,
    });
  }
  const order = { INCOME: 0, EXPENSE: 1 };
  rows.sort((x, y) => order[x.type] - order[y.type] || y.total - x.total);
  const lines = [];
  for (const r of rows) {
    r.months.forEach((v, i) => {
      if (!(v > 0)) return;
      const ex = excluded.get(`${r.key}|${i + 1}`);
      const extra = r.method === 'BASELINE' && ex ? ` (${MONTH_NAMES[i]} replaced by the typical month${ex.reason ? `: ${ex.reason}` : ''})` : '';
      lines.push({ accountKey: r.key, month: i + 1, amount: v, note: `${r.note}${extra}`.slice(0, 300) });
    });
  }
  const totals = (pick) => MONTHS.map((_, i) => {
    const inc = rows.filter((r) => r.type === 'INCOME').reduce((s, r) => s + pick(r)[i], 0);
    const exp = rows.filter((r) => r.type === 'EXPENSE').reduce((s, r) => s + pick(r)[i], 0);
    return { month: i + 1, income: round2(inc), cost: round2(exp), net: round2(inc - exp) };
  });
  const sumUp = (ms) => ms.reduce((t, m) => ({ income: round2(t.income + m.income), cost: round2(t.cost + m.cost), net: round2(t.net + m.net) }), { income: 0, cost: 0, net: 0 });
  const scenarios = {};
  for (const [name, pick] of [['base', (r) => r.months], ['downside', (r) => r.downside], ['upside', (r) => r.upside]]) {
    const months = totals(pick);
    scenarios[name] = { months, total: sumUp(months) };
  }
  return { rows, lines, scenarios, trips: scenarioRoutes.base.trips, fuelPrices: scenarioRoutes.base.prices, warnings };
}

/** Per-account annual change against a budget's current lines (pure). */
export function diffAgainst(rows, currentLines = []) {
  const now = {};
  for (const l of currentLines) now[l.accountKey] = round2(D(now[l.accountKey] || 0).plus(D(l.amount)));
  return rows.map((r) => ({ key: r.key, label: r.label, type: r.type, current: now[r.key] || 0, proposed: r.total, change: round2(r.total - (now[r.key] || 0)) }));
}

/**
 * Apply the builder to a draft: recalculate on the server, replace the lines
 * of the chosen accounts (all calculated ones when none are named), keep every
 * other line, and keep the drivers on the version. baseUpdatedAt guards
 * against overwriting someone else's save.
 */
export async function applyBuild(budget, { drivers, accounts = null, baseUpdatedAt = null }, user, { now = new Date() } = {}) {
  if (budget.status !== 'DRAFT') throw ApiError.conflict('Only a draft can be built into: make a new version instead');
  const clean = cleanDrivers(drivers);
  const baseline = await cachedBaseline(budget.companyId, budget.fiscalYear, { now });
  const calc = calculateBudget(baseline, clean);
  const calculated = new Set(calc.rows.map((r) => r.key));
  const chosen = accounts == null ? [...calculated] : accounts.map(String);
  for (const k of chosen) if (!calculated.has(k)) throw ApiError.badRequest(`${k} is not in the calculation`);
  if (!chosen.length) throw ApiError.badRequest('Choose at least one account to apply');
  const picked = new Set(chosen);
  const base = baseUpdatedAt ? new Date(baseUpdatedAt) : null;
  if (base && Number.isNaN(base.getTime())) throw ApiError.badRequest('baseUpdatedAt is not a valid date');
  const newLines = calc.lines.filter((l) => picked.has(l.accountKey));
  const updated = await prisma.$transaction(async (tx) => {
    const claimed = await tx.finBudget.updateMany({
      where: { id: budget.id, status: 'DRAFT', ...(base ? { updatedAt: base } : {}) },
      data: { updatedAt: new Date(), builderInputs: clean, builtAt: new Date(), builtById: user.id, assumptions: withBuilderNote(budget.assumptions, clean.notes) },
    });
    if (claimed.count !== 1) {
      const cur = await tx.finBudget.findUnique({ where: { id: budget.id }, select: { status: true } });
      if (cur?.status === 'DRAFT' && base) throw ApiError.conflict('Someone else saved this draft after you opened it: reload to see their changes');
      throw ApiError.conflict('This budget is no longer a draft');
    }
    await tx.finBudgetLine.deleteMany({ where: { budgetId: budget.id, accountKey: { in: chosen } } });
    if (newLines.length) await tx.finBudgetLine.createMany({ data: newLines.map((l) => ({ ...l, budgetId: budget.id })) });
    return tx.finBudget.findUnique({ where: { id: budget.id }, include: { lines: true } });
  });
  return { budget: updated, applied: chosen, lines: newLines.length };
}

// The baseline reads a year of books: keep it for 10 minutes per company and
// year while Finance edits drivers. Start passes refresh to read it again.
const BASELINE_TTL = 10 * 60 * 1000;
const baselineCache = new Map();
export async function cachedBaseline(companyId, year, { refresh = false, now = new Date() } = {}) {
  const key = `${companyId}|${year}`;
  const hit = baselineCache.get(key);
  if (!refresh && hit && Date.now() - hit.at < BASELINE_TTL) return hit.value;
  const value = await builderBaseline(companyId, year, { now });
  baselineCache.set(key, { at: Date.now(), value });
  if (baselineCache.size > 200) baselineCache.delete(baselineCache.keys().next().value);
  return value;
}
export const clearBaselineCache = () => baselineCache.clear();
