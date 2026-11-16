/*
 * Shaping the General Manager's dashboard.
 *
 * The GM reads the business, not the workflow: what the fleet cost this month
 * and how the journeys have been trending. Both sums live here, pure, so they
 * can be tested without a database. Journey measurement itself stays in
 * tripStages.service.js / journeyBoard.service.js.
 */

const round = (n) => Math.round(Number(n) || 0);
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

export const COST_BUCKETS = [
  { key: 'FUEL', label: 'Fuel' },
  { key: 'MAINTENANCE', label: 'Maintenance' },
  { key: 'TOLLS', label: 'Tolls & Permits' },
  { key: 'FINES', label: 'Fines' },
  { key: 'OTHER', label: 'Other Operating' },
];

/** Which bucket a trip expense belongs to, from its category name. */
export function expenseBucket(category) {
  return /TOLL|PERMIT|BORDER|ROAD|CUSTOM|LEVY/i.test(String(category || '')) ? 'TOLLS' : 'OTHER';
}

/**
 * This month's operating cost by bucket.
 *
 * Money in different currencies cannot honestly be added together, so the
 * overview is stated in the currency that carries the most spend and the rest
 * is reported beside it, not folded in.
 *
 * @param {{ bucket: string, amount: number, currency: string }[]} rows
 */
export function costOverview(rows = []) {
  const byCurrency = new Map();
  for (const row of rows) {
    const currency = row.currency || 'TZS';
    byCurrency.set(currency, (byCurrency.get(currency) || 0) + Number(row.amount || 0));
  }
  const ranked = [...byCurrency.entries()].sort((a, b) => b[1] - a[1]);
  const currency = ranked[0]?.[0] || 'TZS';
  const mine = rows.filter((row) => (row.currency || 'TZS') === currency);
  const total = mine.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const parts = COST_BUCKETS.map((bucket) => {
    const amount = mine.filter((row) => row.bucket === bucket.key).reduce((sum, row) => sum + Number(row.amount || 0), 0);
    return { ...bucket, amount: round(amount), percent: pct(amount, total) };
  }).filter((part) => part.amount > 0);
  return {
    currency,
    total: round(total),
    parts,
    otherCurrencies: ranked.slice(1).map(([code, amount]) => ({ currency: code, total: round(amount) })),
  };
}

/** Percentage change against last month; null when there is nothing to compare with. */
export function costChange(current, previous) {
  if (!previous?.total || current?.currency !== previous?.currency) return null;
  return Math.round(((current.total - previous.total) / previous.total) * 100);
}

/**
 * Journeys started and finished per month, oldest first, every month present.
 * A journey belongs to the month it left in (or was created in, if it has not
 * left yet); it counts as finished in the month it was closed.
 */
export function monthlyJourneyTrend(trips = [], now = new Date(), months = 6) {
  const key = (date) => `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
  const buckets = new Map();
  for (let i = months - 1; i >= 0; i--) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    buckets.set(key(date), { month: date.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }), journeys: 0, completed: 0 });
  }
  for (const trip of trips) {
    const started = trip.actualDeparture || trip.createdAt;
    const startBucket = started ? buckets.get(key(new Date(started))) : null;
    if (startBucket) startBucket.journeys++;
    const done = ['COMPLETED', 'CLOSED'].includes(String(trip.status || '').toUpperCase());
    const finished = done ? trip.closedAt || trip.actualArrival || trip.updatedAt : null;
    const endBucket = finished ? buckets.get(key(new Date(finished))) : null;
    if (endBucket) endBucket.completed++;
  }
  return [...buckets.values()];
}

export default { COST_BUCKETS, expenseBucket, costOverview, costChange, monthlyJourneyTrend };
