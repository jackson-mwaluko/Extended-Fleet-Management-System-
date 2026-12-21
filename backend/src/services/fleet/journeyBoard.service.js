/*
 * Shaping the journey board.
 *
 * The dashboard asks a different question from the TAT report: not "how did
 * last month go" but "where is everything standing right now". The arithmetic
 * for that — which phase a journey is in, whether it is losing days, which one
 * deserves the big picture at the top of the screen, how this month compares
 * with last — lives here, pure, so it can be tested without a database and so
 * the controller stays a wiring job.
 *
 * Every measurement still comes from tripStages.service.js. Nothing here
 * re-derives whether a leg is late.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const round1 = (n) => Math.round(n * 10) / 10;
export const average = (list) => (list.length ? round1(list.reduce((a, b) => a + b, 0) / list.length) : null);

/*
 * Where a journey is, in the four words the board uses.
 *
 * Trip status comes first because a coordinator sets it deliberately; the
 * measured leg is the fallback for a trip whose status has not been moved on
 * yet, so a truck that reached the border before anyone updated the screen
 * still shows up at the border.
 */
const STATUS_PHASES = {
  ACCEPTED: 'LOADING', PRE_TRIP_INSPECTION: 'LOADING', READY_FOR_LOADING: 'LOADING',
  ALLOCATED: 'LOADING', LOADING: 'LOADING', LOADED: 'LOADING',
  DEPARTED: 'TRANSIT', IN_TRANSIT: 'TRANSIT', DELAYED: 'TRANSIT', RETURN_JOURNEY: 'TRANSIT',
  AT_BORDER: 'BORDER',
  ARRIVED: 'OFFLOADING', OFFLOADING: 'OFFLOADING', OFFLOADED: 'OFFLOADING', DELIVERED: 'OFFLOADING',
};
const STAGE_PHASES = {
  LOADING: 'LOADING', DEPARTURE: 'LOADING', TO_BORDER: 'TRANSIT', BORDER: 'BORDER',
  TO_OFFLOADING: 'TRANSIT', OFFLOADING: 'OFFLOADING', RETURN: 'OFFLOADING',
};

/*
 * The statuses that mean "this journey is still ours".
 *
 * It runs from acceptance to the last state before a trip is closed, and
 * includes the Cargo Movement states (ALLOCATED, OFFLOADED, DELIVERED) as well
 * as the dispatch ones — a cargo fleet's work is just as live, and leaving
 * those out is what makes a busy board read empty. A truck is only released
 * at COMPLETED, CLOSED, CANCELLED or DECLINED, so those are the ones missing.
 */
export const ACTIVE_STATUSES = [
  'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'ALLOCATED', 'LOADING', 'LOADED',
  'DEPARTED', 'IN_TRANSIT', 'AT_BORDER', 'DELAYED', 'ARRIVED', 'OFFLOADING',
  'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY',
];

export function phaseOf(trip, timeline) {
  return STATUS_PHASES[String(trip?.status || '').toUpperCase()]
    || STAGE_PHASES[timeline?.currentStage]
    || 'LOADING';
}

/**
 * One row of the board.
 *
 * `late` is deliberately generous: a trip a coordinator has marked DELAYED is
 * losing days whether or not its route has leg allowances configured, a trip
 * past a leg allowance is losing days whether or not anyone has marked it, and
 * so is a trip past its route's (or trip plan's) overall overstay limit — the
 * same check that sends the "Trip overstay" alert, so the two never disagree.
 * `overstay` is computeTripOverstay(trip, route) from overstay.service.js.
 */
export function shapeJourney(trip, timeline, { route, truck, trailer, driver, overstay } = {}) {
  const overstayed = overstay?.status === 'OVERSTAY';
  const planned = timeline.plannedTatDays;
  const elapsed = timeline.actualTatDays;

  return {
    id: trip.id,
    number: trip.number,
    status: trip.status,
    phase: phaseOf(trip, timeline),
    late: String(trip.status || '').toUpperCase() === 'DELAYED' || timeline.breachedStages.length > 0 || overstayed,
    overstay: overstay?.configured
      ? {
        status: overstay.status, limitDays: overstay.overstayDays, daysOver: overstay.daysOverstay, deadline: overstay.overstayDeadline || null,
        // The driver's delay explanation and the coordinator's review, when there is one.
        reason: overstay.reason || null, explanation: overstay.explanation || null, reviewStatus: overstay.reviewStatus || null,
      }
      : null,
    truck: truck || null,
    trailer: trailer || null,
    driver: driver || null,
    vehicleId: trip.vehicleId || null,
    route: route?.name || null,
    origin: trip.origin || trip.loadingPoint || null,
    destination: trip.destination || trip.offloadingPoint || null,
    crossBorder: timeline.crossBorder,
    startedAt: timeline.startedAt,
    plannedTatDays: planned,
    elapsedDays: elapsed,
    // Remaining is allowed to read negative, and should: a journey eight days
    // past its allowance is more useful on screen than a floor of zero.
    remainingDays: planned != null && elapsed != null ? round1(planned - elapsed) : null,
    varianceDays: timeline.varianceDays,
    etaAt: planned != null && timeline.startedAt
      ? new Date(new Date(timeline.startedAt).getTime() + planned * DAY_MS).toISOString()
      : (trip.expectedArrival ? new Date(trip.expectedArrival).toISOString() : (overstay?.overstayDeadline || null)),
    progressPct: planned && elapsed != null ? Math.min(100, Math.round((elapsed / planned) * 100)) : null,
    currentStage: timeline.currentStage,
    currentStatus: timeline.currentStatus,
    breachedStages: timeline.breachedStages,
    worstStage: timeline.worstStage,
    configured: timeline.configuredStages > 0,
    stages: timeline.stages.map((s) => ({
      stage: s.stage,
      label: s.label,
      actualDays: s.actualDays,
      targetDays: s.targetDays,
      overDays: s.overDays,
      status: s.status,
      running: Boolean(s.running),
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      dueAt: s.dueAt,
    })),
  };
}

/** The tiles above the board, counted off the same rows the board draws. */
export function summariseCounts(journeys, { trucks = 0, underMaintenance = 0 } = {}) {
  const phase = (name) => journeys.filter((j) => j.phase === name).length;
  const delayed = journeys.filter((j) => j.late).length;
  const open = journeys.length;
  return {
    trucks,
    underMaintenance,
    journeys: open,
    loading: phase('LOADING'),
    inTransit: phase('TRANSIT'),
    atBorder: phase('BORDER'),
    offloading: phase('OFFLOADING'),
    delayed,
    onTime: open - delayed,
    onTimePct: open ? Math.round(((open - delayed) / open) * 100) : null,
    delayedPct: open ? Math.round((delayed / open) * 100) : null,
  };
}

/*
 * The journey the hero shows.
 *
 * Not simply the first one: the screen is worth most when it opens on the
 * journey someone should look at — the worst breach — and falls back to the
 * one furthest along when nothing is wrong.
 */
export function pickFeatured(journeys) {
  const measured = journeys.filter((j) => j.elapsedDays != null);
  const worst = measured.filter((j) => j.late).sort((a, b) => (b.varianceDays ?? 0) - (a.varianceDays ?? 0))[0];
  if (worst) return worst;
  const furthest = [...measured].sort((a, b) => (b.progressPct ?? 0) - (a.progressPct ?? 0))[0];
  return furthest || journeys[0] || null;
}

/**
 * A period's turnaround.
 *
 * Only a trip whose route has configured legs or an overall overstay limit
 * can be called late, so the on-time rate is quoted over `measuredTrips`
 * rather than over everything — a fleet that has configured one route out of
 * ten should not read 90% on time.
 */
export function performance(entries) {
  const tats = []; const variances = [];
  let late = 0; let measuredTrips = 0;
  let legs = 0; let legsKept = 0;
  const byRoute = new Map();

  for (const { trip, timeline, route, overstay } of entries) {
    const key = route?.id || 'UNROUTED';
    if (!byRoute.has(key)) byRoute.set(key, { id: route?.id || null, name: route?.name || 'Unrouted', trips: 0 });
    byRoute.get(key).trips++;
    if (timeline.actualTatDays != null) tats.push(timeline.actualTatDays);
    if (timeline.varianceDays != null) variances.push(timeline.varianceDays);
    const limited = Boolean(overstay?.configured && overstay.status !== 'NOT_STARTED');
    if (timeline.configuredStages > 0 || limited) {
      measuredTrips++;
      if (timeline.breachedStages.length || overstay?.status === 'OVERSTAY') late++;
    }
    // Route compliance is counted per leg: a trip that kept three legs and
    // lost one followed its route three-quarters of the way.
    for (const stage of timeline.stages) {
      if (stage.targetDays == null || stage.actualDays == null) continue;
      legs++;
      if (stage.status !== 'LATE' && stage.status !== 'BREACHED') legsKept++;
    }
    void trip;
  }

  return {
    trips: entries.length,
    avgTatDays: average(tats),
    avgVarianceDays: average(variances),
    lateTrips: late,
    measuredTrips,
    onTimeRate: measuredTrips ? Math.round(((measuredTrips - late) / measuredTrips) * 100) : null,
    routeCompliance: legs ? Math.round((legsKept / legs) * 100) : null,
    topRoutes: [...byRoute.values()].sort((a, b) => b.trips - a.trips).slice(0, 5),
  };
}

/** This month beside last month. A missing side means "no comparison", not zero. */
export function compare(current, previous) {
  const delta = (a, b) => (a == null || b == null ? null : round1(a - b));
  return {
    onTimeRate: delta(current.onTimeRate, previous.onTimeRate),
    routeCompliance: delta(current.routeCompliance, previous.routeCompliance),
    avgTatDays: delta(current.avgTatDays, previous.avgTatDays),
    avgVarianceDays: delta(current.avgVarianceDays, previous.avgVarianceDays),
    trips: delta(current.trips, previous.trips),
  };
}

export default { ACTIVE_STATUSES, phaseOf, shapeJourney, summariseCounts, pickFeatured, performance, compare, average };
