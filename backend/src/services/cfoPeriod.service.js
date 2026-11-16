/*
 * The pure sums behind the GCFO dashboard's period view. Kept apart from the
 * database so each can be tested with plain rows.
 */
import { DONE_TRIPS, finishedAt } from './executivePeriod.service.js';

const within = (d, from, to) => d && new Date(d) >= from && new Date(d) < to;

/**
 * Money spent per 100 km from fuel fills: per truck, the odometer distance
 * between its first and last fill, and the money spent after the first fill.
 */
export function fuelCostPer100(fills) {
  const byTruck = new Map();
  for (const f of fills) {
    if (!f.vehicleId || f.odometer == null) continue;
    if (!byTruck.has(f.vehicleId)) byTruck.set(f.vehicleId, []);
    byTruck.get(f.vehicleId).push({ km: Number(f.odometer), amount: Number(f.totalAmount || 0) });
  }
  let km = 0;
  let amount = 0;
  for (const rows of byTruck.values()) {
    if (rows.length < 2) continue;
    rows.sort((a, b) => a.km - b.km);
    const distance = rows[rows.length - 1].km - rows[0].km;
    if (distance <= 0 || distance > 50000) continue;
    km += distance;
    amount += rows.slice(1).reduce((s, r) => s + r.amount, 0);
  }
  return km ? Math.round((amount / km) * 100) : null;
}

/**
 * The trips finished in a period, with what each earned: its billing record if
 * it has one, else the revenue on the trip itself. `conv(amount, currency)`
 * turns an amount into the dashboard currency, or null when it cannot.
 */
export function deliveredTrips(trips, billings, from, to, conv) {
  const bill = new Map(billings.map((b) => [b.tripId, b]));
  return trips
    .filter((t) => DONE_TRIPS.includes(t.status) && within(finishedAt(t), from, to))
    .map((t) => {
      const b = bill.get(t.id);
      const raw = b ? b.revenue : t.actualRevenue;
      const revenue = raw == null ? null : conv(Number(raw), b ? b.currency : t.currency);
      return {
        id: t.id, clientId: t.clientId || null, tonnes: t.offloadedTonnes == null ? null : Number(t.offloadedTonnes),
        revenue, billed: Boolean(b), invoiced: Boolean(b?.invoiceNumber), priced: raw != null,
      };
    });
}

/** Revenue by client from delivered trips, biggest first, the rest summed as "Other clients". */
export function topClients(delivered, names, limit = 4) {
  const by = new Map();
  for (const t of delivered) {
    if (t.revenue == null) continue;
    const key = t.clientId || '__none__';
    const row = by.get(key) || { id: key, name: key === '__none__' ? 'No client on the trip' : names.get(key) || 'Unknown client', revenue: 0, trips: 0 };
    row.revenue += t.revenue;
    row.trips += 1;
    by.set(key, row);
  }
  const rows = [...by.values()].sort((a, b) => b.revenue - a.revenue);
  const total = rows.reduce((s, r) => s + r.revenue, 0);
  const top = rows.slice(0, limit);
  const rest = rows.slice(limit);
  if (rest.length) top.push({ id: '__other__', name: 'Other clients', revenue: rest.reduce((s, r) => s + r.revenue, 0), trips: rest.reduce((s, r) => s + r.trips, 0) });
  return { total, clients: rows.length, rows: top.map((r) => ({ ...r, share: total ? Math.round((r.revenue / total) * 1000) / 10 : 0 })) };
}

/** Where the delivered trips stand on billing: invoiced, waiting for an invoice, or with no price at all. */
export function billingStatus(delivered) {
  const sum = (rows) => rows.reduce((s, t) => s + (t.revenue || 0), 0);
  const invoiced = delivered.filter((t) => t.invoiced);
  const toInvoice = delivered.filter((t) => t.priced && !t.invoiced);
  const unpriced = delivered.filter((t) => !t.priced);
  return {
    invoiced: { amount: sum(invoiced), trips: invoiced.length },
    toInvoice: { amount: sum(toInvoice), trips: toInvoice.length },
    unpriced: { trips: unpriced.length },
  };
}

/** Change in percent (null when there is nothing to compare with). */
export const pctChange = (now, before) => (now == null || before == null || !before ? null : Math.round(((now - before) / Math.abs(before)) * 1000) / 10);
/** Change in percentage points. */
export const ppChange = (now, before) => (now == null || before == null ? null : Math.round((now - before) * 10) / 10);
