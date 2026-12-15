/*
 * Pure money helpers for the Finance module: currency conversion with company
 * rates, rounding, ageing buckets, period maths and budget-vs-actual rollups.
 * No database access here, so everything is unit-testable.
 */
import Decimal from 'decimal.js';
import { COST_GROUP_KEYS } from './constants.js';

export const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
export const round2 = (n) => Number(D(n).toDecimalPlaces(2));

/**
 * Build a converter into `target` from rates quoted as TZS per 1 unit
 * ({ TZS: 1, USD: 2650 }). Returns null for a currency with no rate, so
 * callers can leave the amount out and say so instead of guessing.
 *
 * With `history` ({ USD: [{ at, rate }] newest first }), an amount given a
 * date converts at the rate in force that day: the newest rate that took
 * effect on or before it, or the earliest rate for amounts older than every
 * rate on file. Without a date the latest rate applies.
 */
export function makeConverter(target = 'TZS', toTzs = { TZS: 1 }, history = null) {
  const to = String(target || 'TZS').toUpperCase();
  const rates = { TZS: 1, ...(toTzs || {}) };
  const rateOn = (ccy, date) => {
    if (ccy === 'TZS') return 1;
    const list = history?.[ccy];
    if (date && list?.length) {
      const t = new Date(date).getTime();
      if (Number.isFinite(t)) return (list.find((r) => r.at <= t) || list[list.length - 1]).rate;
    }
    return rates[ccy];
  };
  return (amount, from, date = null) => {
    if (amount == null) return 0;
    const value = Number(amount);
    if (!Number.isFinite(value)) return 0;
    const source = String(from || to).toUpperCase();
    if (source === to) return value;
    const fromRate = rateOn(source, date);
    const toRate = rateOn(to, date);
    if (!(fromRate > 0) || !(toRate > 0)) return null;
    return (value * fromRate) / toRate;
  };
}

/** Sum amounts through a converter; amounts that cannot convert are reported, not guessed. */
export function convertedSum(rows, convert, amountKey = 'amount', currencyKey = 'currency', dateKey = 'date') {
  let total = D(0);
  const unconverted = {};
  for (const row of rows) {
    const value = convert(row[amountKey], row[currencyKey], row[dateKey]);
    if (value == null) {
      const ccy = String(row[currencyKey] || '?').toUpperCase();
      unconverted[ccy] = round2(D(unconverted[ccy] || 0).plus(D(row[amountKey])));
    } else total = total.plus(D(value));
  }
  return { total: round2(total), unconverted };
}

/** Inclusive month range for a YYYY-MM string (UTC). */
export function monthRange(period) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  const from = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  const to = new Date(Date.UTC(Number(m[1]), Number(m[2]), 1) - 1);
  return { from, to };
}

export const periodOf = (date) => {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** The reporting window from ?from&to (default: this month so far). */
export function rangeFromQuery(query = {}, now = new Date()) {
  const parse = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
  const end = (date, input) => /^\d{4}-\d{2}-\d{2}$/.test(String(input)) ? new Date(date.getTime() + 864e5 - 1) : date;
  const to = parse(query.to) || now;
  const from = parse(query.from) || new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  return from <= end(to, query.to) ? { from, to: end(to, query.to) } : { from: to, to: end(from, query.from) };
}

/** Months (YYYY-MM) covered by a range, oldest first. */
export function monthsBetween(from, to) {
  const out = [];
  const cur = new Date(Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), 1));
  const end = new Date(to);
  while (cur <= end && out.length < 60) {
    out.push(periodOf(cur));
    cur.setUTCMonth(cur.getUTCMonth() + 1);
  }
  return out;
}

/** Days past due, 0 when not yet due. */
export const daysOverdue = (dueDate, now = new Date()) => Math.max(0, Math.floor((now - new Date(dueDate)) / 864e5));

export const AGEING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90_plus'];
export function ageingBucket(dueDate, now = new Date()) {
  const days = daysOverdue(dueDate, now);
  if (days === 0) return 'current';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90_plus';
}

/** Ageing of open documents [{ dueDate, outstanding, currency }] in the reporting currency. */
export function ageing(docs, convert, now = new Date()) {
  const buckets = Object.fromEntries(AGEING_BUCKETS.map((b) => [b, 0]));
  const unconverted = {};
  for (const doc of docs) {
    const value = convert(doc.outstanding, doc.currency, doc.date || doc.issueDate);
    if (value == null) { unconverted[doc.currency] = round2(D(unconverted[doc.currency] || 0).plus(D(doc.outstanding))); continue; }
    const b = ageingBucket(doc.dueDate, now);
    buckets[b] = round2(D(buckets[b]).plus(D(value)));
  }
  const total = round2(AGEING_BUCKETS.reduce((s, b) => s.plus(D(buckets[b])), D(0)));
  return { ...buckets, total, unconverted };
}

/** Status after a payment change on an invoice or bill. */
export function settledStatus(total, paid, { openStatus, partStatus, paidStatus }) {
  const t = D(total);
  const p = D(paid);
  if (p.lte(0)) return openStatus;
  if (p.gte(t)) return paidStatus;
  return partStatus;
}

/** Empty { FUEL: 0, DRIVER: 0, ... } */
export const emptyGroups = () => Object.fromEntries(COST_GROUP_KEYS.map((k) => [k, 0]));

/** Roll cost lines up by group in the reporting currency. */
export function sumByGroup(lines, convert) {
  const out = emptyGroups();
  const unconverted = {};
  for (const line of lines) {
    const value = convert(line.amount, line.currency, line.date);
    if (value == null) { unconverted[line.currency] = round2(D(unconverted[line.currency] || 0).plus(D(line.amount))); continue; }
    const g = out[line.group] != null ? line.group : 'OTHER';
    out[g] = round2(D(out[g]).plus(D(value)));
  }
  const total = round2(Object.values(out).reduce((s, v) => s.plus(D(v)), D(0)));
  return { groups: out, total, unconverted };
}

/**
 * Budget vs actual per cost group (proposal §6.2). Variance is actual − budget:
 * positive means overspent. `over` flags groups past the tolerance.
 */
export function budgetVariance(budgetLines, actualLines, convert, tolerancePct = 0) {
  const budget = sumByGroup(budgetLines, convert);
  const actual = sumByGroup(actualLines, convert);
  const rows = COST_GROUP_KEYS
    .filter((g) => budget.groups[g] || actual.groups[g])
    .map((g) => {
      const b = budget.groups[g];
      const a = actual.groups[g];
      const variance = round2(D(a).minus(D(b)));
      const variancePct = b > 0 ? round2(D(variance).div(D(b)).mul(100)) : (a > 0 ? null : 0);
      return { group: g, budget: b, actual: a, variance, variancePct, over: b > 0 ? variancePct > tolerancePct : a > 0 };
    });
  const variance = round2(D(actual.total).minus(D(budget.total)));
  const variancePct = budget.total > 0 ? round2(D(variance).div(D(budget.total)).mul(100)) : null;
  return {
    rows,
    budget: budget.total,
    actual: actual.total,
    variance,
    variancePct,
    overBudget: budget.total > 0 ? variancePct > tolerancePct : false,
    unconverted: { ...budget.unconverted, ...actual.unconverted },
  };
}

/**
 * Truck financial statements (proposal §7): revenue, costs by group,
 * operating contribution and the per-trip / per-km indicators.
 */
export function truckStatements(vehicles, revenueLines, costLines, convert) {
  const byVehicle = new Map(vehicles.map((v) => [v.id, {
    vehicleId: v.id,
    registrationNumber: v.registrationNumber,
    make: v.make || null,
    model: v.model || null,
    revenue: 0,
    trips: new Set(),
    distanceKm: 0,
    costLines: [],
  }]));
  const unassigned = { revenue: 0, cost: 0 };
  for (const r of revenueLines) {
    const value = convert(r.amount, r.currency, r.date);
    if (value == null) continue;
    const row = byVehicle.get(r.vehicleId);
    if (!row) { unassigned.revenue = round2(D(unassigned.revenue).plus(D(value))); continue; }
    row.revenue = round2(D(row.revenue).plus(D(value)));
    if (r.tripId && !row.trips.has(r.tripId)) {
      row.trips.add(r.tripId);
      row.distanceKm = round2(D(row.distanceKm).plus(D(r.distanceKm || 0)));
    }
  }
  for (const c of costLines) {
    const row = byVehicle.get(c.vehicleId);
    if (row) row.costLines.push(c);
    else {
      const value = convert(c.amount, c.currency, c.date);
      if (value != null) unassigned.cost = round2(D(unassigned.cost).plus(D(value)));
    }
  }
  const rows = [...byVehicle.values()].map((row) => {
    const { groups, total } = sumByGroup(row.costLines, convert);
    const trips = row.trips.size;
    const contribution = round2(D(row.revenue).minus(D(total)));
    const km = row.distanceKm;
    return {
      vehicleId: row.vehicleId,
      registrationNumber: row.registrationNumber,
      make: row.make,
      model: row.model,
      revenue: row.revenue,
      costs: groups,
      totalCost: total,
      contribution,
      marginPct: row.revenue > 0 ? round2(D(contribution).div(D(row.revenue)).mul(100)) : null,
      completedTrips: trips,
      distanceKm: km,
      avgRevenuePerTrip: trips ? round2(D(row.revenue).div(trips)) : 0,
      avgCostPerTrip: trips ? round2(D(total).div(trips)) : 0,
      fuelCostPerKm: km > 0 ? round2(D(groups.FUEL).div(D(km))) : null,
      revenuePerKm: km > 0 ? round2(D(row.revenue).div(D(km))) : null,
      contributionPerKm: km > 0 ? round2(D(contribution).div(D(km))) : null,
      maintenanceCost: groups.WORKSHOP,
      profitable: contribution >= 0,
    };
  });
  rows.sort((a, b) => b.contribution - a.contribution || String(a.registrationNumber).localeCompare(String(b.registrationNumber)));
  return { rows, unassigned };
}

/**
 * An invoice discount: { type: 'PERCENT' | 'AMOUNT', value }. Returns the
 * amount taken off the subtotal and each line's share of it, in proportion to
 * the line (the last line takes the rounding), so every trip's revenue is
 * what the customer actually pays for it.
 */
export function applyDiscount(lineAmounts, { type = null, value = 0 } = {}) {
  const subtotal = round2(lineAmounts.reduce((s, a) => s.plus(D(a)), D(0)));
  const v = Number(value || 0);
  let discount = 0;
  if (type === 'PERCENT' && v > 0) discount = round2(D(subtotal).mul(D(Math.min(v, 100))).div(100));
  else if (type === 'AMOUNT' && v > 0) discount = round2(Math.min(v, subtotal));
  const shares = [];
  let left = D(discount);
  lineAmounts.forEach((a, i) => {
    const share = i === lineAmounts.length - 1 ? round2(left) : (subtotal > 0 ? round2(D(discount).mul(D(a)).div(D(subtotal))) : 0);
    shares.push(share);
    left = left.minus(D(share));
  });
  return { subtotal, discount, shares, net: round2(D(subtotal).minus(D(discount))) };
}
