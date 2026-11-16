/*
 * The period figures on the executive dashboard: what happened between two
 * dates, set beside the period of the same length just before it.
 *
 * Every figure here is counted from records, never estimated, and each says in
 * its own name what it counts so the page can explain it.
 */

const DAY = 864e5;

/** Trip statuses that mean the job is done (delivered, or closed after it). */
export const DONE_TRIPS = ['OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'COMPLETED', 'CLOSED'];

/** When a trip was finished: off the truck, else arrived, else closed. */
export const finishedAt = (t) => t.offloadedAt || t.actualArrival || t.closedAt || null;

const within = (d, from, to) => d && new Date(d) >= from && new Date(d) < to;

/**
 * Completed trips in a period, and how many arrived on time: by the end of the
 * day they were expected. A trip with no expected arrival is not counted either way.
 */
export function tripFigures(trips, from, to) {
  const done = trips.filter((t) => DONE_TRIPS.includes(t.status) && within(finishedAt(t), from, to));
  const timed = done.filter((t) => t.expectedArrival && t.actualArrival);
  const onTime = timed.filter((t) => {
    const due = new Date(t.expectedArrival);
    return new Date(t.actualArrival) < new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1);
  }).length;
  return {
    completed: done.length,
    onTimePercent: timed.length ? Math.round((onTime / timed.length) * 1000) / 10 : null,
    onTimeOf: timed.length,
  };
}

/**
 * The share of the fleet that worked: trucks with a trip on the road at any
 * point in the period, out of the fleet.
 */
export function utilisation(trips, fleetSize, from, to) {
  if (!fleetSize) return null;
  const used = new Set(trips.filter((t) => {
    const start = t.actualDeparture || t.inTransitAt || t.loadedAt;
    if (!start || new Date(start) >= to) return false;
    const end = finishedAt(t);
    return !end || new Date(end) >= from;
  }).map((t) => t.vehicleId).filter(Boolean));
  return Math.round((used.size / fleetSize) * 1000) / 10;
}

/** Completed trips, running total by day, for the trip chart. At most ~12 points. */
export function completedSeries(trips, from, to) {
  const days = Math.max(1, Math.ceil((to - from) / DAY));
  const step = Math.max(1, Math.ceil(days / 11));
  const ends = [];
  for (let d = step; d < days; d += step) ends.push(new Date(from.getTime() + d * DAY));
  ends.push(to);
  const finished = trips.filter((t) => DONE_TRIPS.includes(t.status)).map(finishedAt).filter(Boolean).map((d) => new Date(d));
  return ends.map((end) => ({
    date: new Date(Math.min(end.getTime(), to.getTime()) - 1).toISOString().slice(0, 10),
    completed: finished.filter((d) => d >= from && d < end).length,
  }));
}

/**
 * Litres per 100 km from fuel fills: for each truck, the distance between its
 * first and last odometer reading in the period, and the litres put in after
 * the first fill (that fill's diesel was burnt before the period).
 */
export function fuelPer100(fills) {
  const byTruck = new Map();
  for (const f of fills) {
    if (!f.vehicleId || f.odometer == null) continue;
    if (!byTruck.has(f.vehicleId)) byTruck.set(f.vehicleId, []);
    byTruck.get(f.vehicleId).push({ km: Number(f.odometer), litres: Number(f.litres || 0) });
  }
  let km = 0;
  let litres = 0;
  for (const rows of byTruck.values()) {
    if (rows.length < 2) continue;
    rows.sort((a, b) => a.km - b.km);
    const distance = rows[rows.length - 1].km - rows[0].km;
    if (distance <= 0 || distance > 50000) continue; // a reset or mistyped odometer
    km += distance;
    litres += rows.slice(1).reduce((s, r) => s + r.litres, 0);
  }
  return km ? Math.round((litres / km) * 1000) / 10 : null;
}

/**
 * Safety score: of the trips finished in the period, the share with no
 * safety case of moderate or worse raised against them.
 */
export function safetyScore(trips, cases, from, to) {
  const done = trips.filter((t) => DONE_TRIPS.includes(t.status) && within(finishedAt(t), from, to));
  if (!done.length) return null;
  const hit = new Set(cases.filter((c) => c.relatedTripId && c.severity !== 'MINOR').map((c) => c.relatedTripId));
  const clean = done.filter((t) => !hit.has(t.id)).length;
  return Math.round((clean / done.length) * 1000) / 10;
}

/** Where the trucks on the road are, by region, from each trip's latest daily update. */
export function regionsFrom(updates) {
  const latest = new Map();
  for (const u of updates) {
    const prev = latest.get(u.tripId);
    if (!prev || new Date(u.updateDate) > new Date(prev.updateDate)) latest.set(u.tripId, u);
  }
  const counts = new Map();
  for (const u of latest.values()) {
    const name = String(u.currentRegion || u.currentLocation || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const row = counts.get(key) || { name, trucks: 0 };
    row.trucks += 1;
    counts.set(key, row);
  }
  return [...counts.values()].sort((a, b) => b.trucks - a.trucks);
}

/** Change from before to now: a percentage for counts and money, points for percentages. */
export function change(now, before, { points = false } = {}) {
  if (now == null || before == null) return null;
  if (points) return Math.round((now - before) * 10) / 10;
  if (!before) return null;
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10;
}
