/*
 * Where a trip's days actually went.
 *
 * The trip-level overstay engine (overstay.service.js) answers one question:
 * has this journey taken longer than the route allows? It cannot say WHERE the
 * time went, so a truck eight days late looks the same whether it sat at the
 * border or at the offloading site.
 *
 * This module breaks the journey into the legs operations talk about and
 * measures each against its own allowance. Every leg is derived from
 * timestamps the Trip already records — actualDeparture, borderArrivalAt,
 * borderExitAt, offloadingSiteArrivalAt, actualArrival, closedAt — so nothing
 * here asks a driver or coordinator to enter anything new.
 *
 * Like the trip-level engine, this is pure. It derives status and never writes,
 * so a driver can never edit their way out of a breach.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DONE_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'CLOSED']);

/* Fraction of the allowance at which a leg is flagged APPROACHING when the
 * route has not configured its own warnDays. */
const DEFAULT_WARN_FRACTION = 0.8;

/**
 * The legs, in order.
 *
 * `start` and `end` are read in order and the first populated one wins, which
 * is what makes a local trip work: TO_OFFLOADING starts at the border exit on
 * a cross-border route and at departure on a local one, with no branching.
 *
 * `crossBorderOnly` legs are skipped entirely unless the route says it crosses
 * a border — a local route must not look instantly overdue at the border.
 */
export const TRIP_STAGES = [
  {
    key: 'LOADING',
    label: 'Loading',
    description: 'Allocation to loaded',
    start: ['allocationDate', 'expectedLoadingAt', 'createdAt'],
    // A trip recorded before the loading date existed ends this leg at departure.
    end: ['loadedAt', 'actualDeparture'],
  },
  {
    key: 'DEPARTURE',
    label: 'Waiting to depart',
    description: 'Loaded to the start of the journey',
    start: ['loadedAt'],
    end: ['actualDeparture'],
    // Only measured when the loading date was recorded; otherwise Loading already covers it.
    needsStart: true,
  },
  {
    key: 'TO_BORDER',
    label: 'To the border',
    description: 'Departure to border arrival',
    start: ['actualDeparture'],
    end: ['borderArrivalAt'],
    crossBorderOnly: true,
  },
  {
    key: 'BORDER',
    label: 'Border crossing',
    description: 'Border arrival to border exit',
    start: ['borderArrivalAt'],
    end: ['borderExitAt'],
    crossBorderOnly: true,
  },
  {
    key: 'TO_OFFLOADING',
    label: 'To offloading',
    description: 'Border exit (or departure) to arrival on site',
    start: ['borderExitAt', 'actualDeparture'],
    end: ['offloadingSiteArrivalAt', 'actualArrival'],
  },
  {
    key: 'OFFLOADING',
    label: 'Offloading',
    description: 'Arrival on site to offloaded',
    start: ['offloadingSiteArrivalAt'],
    end: ['offloadedAt'],
    // A finished trip from before the offloading date existed closes this leg where it always did.
    doneEnd: ['actualArrival', 'closedAt'],
  },
  {
    key: 'RETURN',
    label: 'Return journey',
    description: 'Offloaded to trip closed',
    start: ['offloadedAt', 'actualArrival'],
    end: ['closedAt'],
  },
];

export const TRIP_STAGE_KEYS = TRIP_STAGES.map((s) => s.key);

/**
 * The dates a trip is measured by, in the order they happen. `closes` is the leg
 * that ends when the date is recorded, so a late leg can be reported the moment
 * someone records its end.
 */
export const TRIP_MILESTONES = [
  { key: 'ALLOCATED', field: 'allocationDate', label: 'Allocated', closes: null },
  { key: 'LOADED', field: 'loadedAt', label: 'Loaded', closes: 'LOADING' },
  { key: 'DEPARTED', field: 'actualDeparture', label: 'Journey started', closes: 'DEPARTURE' },
  { key: 'BORDER_IN', field: 'borderArrivalAt', label: 'Border in', closes: 'TO_BORDER', crossBorderOnly: true },
  { key: 'BORDER_OUT', field: 'borderExitAt', label: 'Border out', closes: 'BORDER', crossBorderOnly: true },
  { key: 'AT_OFFLOADING', field: 'offloadingSiteArrivalAt', label: 'Arrived at offloading site', closes: 'TO_OFFLOADING' },
  { key: 'OFFLOADED', field: 'offloadedAt', label: 'Offloaded', closes: 'OFFLOADING' },
];
export const MILESTONE_BY_KEY = Object.fromEntries(TRIP_MILESTONES.map((m) => [m.key, m]));
export const STAGE_LABELS = Object.fromEntries(TRIP_STAGES.map((s) => [s.key, s.label]));

const toDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const firstDate = (trip, fields) => {
  for (const field of fields) {
    const date = toDate(trip?.[field]);
    if (date) return { at: date, field };
  }
  return null;
};
const toNumber = (value) => {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Turn configured targets into a lookup, accepting either RouteStageTarget
 * rows or a plain { STAGE: days } object so callers and tests stay simple.
 */
export function stageTargetMap(targets) {
  const map = new Map();
  if (!targets) return map;
  const rows = Array.isArray(targets)
    ? targets
    : Object.entries(targets).map(([stage, targetDays]) => ({ stage, targetDays }));
  for (const row of rows) {
    const targetDays = toNumber(row?.targetDays);
    if (!row?.stage || targetDays == null || targetDays < 0) continue;
    map.set(String(row.stage), { targetDays, warnDays: toNumber(row.warnDays) });
  }
  return map;
}

/**
 * The timeline for one trip: every applicable leg, what it was allowed, what
 * it actually took, and whether it broke its allowance.
 *
 * Statuses:
 *   NOT_STARTED  the leg's opening timestamp has not been recorded
 *   IN_PROGRESS  running, inside its allowance
 *   APPROACHING  running, past warnDays
 *   BREACHED     running, past targetDays — this is what raises an alert
 *   ON_TIME      finished within its allowance
 *   LATE         finished over its allowance
 *   NO_TARGET    the leg happened but nobody configured an allowance for it
 */
export function buildTripTimeline(trip, route, targets, now = new Date()) {
  const at = now instanceof Date ? now : new Date(now);
  const targetsByStage = stageTargetMap(targets);
  const crossBorder = Boolean(route?.isCrossBorder)
    || Boolean(trip?.borderArrivalAt)
    || String(trip?.complianceOperation || '').toUpperCase() === 'CROSS_BORDER';
  const tripDone = DONE_STATUSES.has(String(trip?.status || '').toUpperCase());

  const stages = [];
  for (const definition of TRIP_STAGES) {
    if (definition.crossBorderOnly && !crossBorder) continue;
    if (definition.needsStart && !firstDate(trip, definition.start)) {
      // Not loaded yet: show the leg ahead. Already departed without a loading date: nothing to measure.
      if (trip?.actualDeparture) continue;
    }

    const target = targetsByStage.get(definition.key) || null;
    // On a cross-border run the leg to offloading begins at the border exit, not at
    // departure — otherwise it would run alongside the leg to the border.
    const startFields = definition.key === 'TO_OFFLOADING' && crossBorder ? ['borderExitAt'] : definition.start;
    const started = firstDate(trip, startFields);
    const ended = firstDate(trip, definition.end);

    // A leg cannot end before it begins; a clock that reads backwards is bad
    // data, not a negative duration, so it is reported rather than averaged in.
    const backwards = Boolean(started && ended && ended.at < started.at);

    const base = {
      stage: definition.key,
      label: definition.label,
      description: definition.description,
      targetDays: target?.targetDays ?? null,
      warnDays: target ? (target.warnDays ?? round2(target.targetDays * DEFAULT_WARN_FRACTION)) : null,
      startedAt: started?.at?.toISOString() || null,
      startedFrom: started?.field || null,
      endedAt: backwards ? null : (ended?.at?.toISOString() || null),
      endedFrom: backwards ? null : (ended?.field || null),
      dataIssue: backwards ? 'This leg is recorded as ending before it started.' : null,
    };

    if (!started) {
      stages.push({ ...base, status: 'NOT_STARTED', actualDays: null, overDays: 0, dueAt: null });
      continue;
    }

    const dueAt = target ? new Date(started.at.getTime() + target.targetDays * DAY_MS) : null;
    const finishedAt = backwards ? null : ended?.at || null;
    // A finished leg freezes; a running one is measured against now. A leg with
    // no end on a finished trip is treated as closed at the trip's own end, so
    // an abandoned timestamp cannot accrue days forever.
    const doneEnd = definition.doneEnd ? firstDate(trip, definition.doneEnd)?.at : null;
    const measureTo = finishedAt
      || (tripDone ? doneEnd || toDate(trip.closedAt) || toDate(trip.actualArrival) || toDate(trip.updatedAt) || at : at);
    const actualDays = round2(Math.max(0, (measureTo.getTime() - started.at.getTime()) / DAY_MS));
    const overDays = target ? round2(Math.max(0, actualDays - target.targetDays)) : 0;

    let status;
    if (!target) status = 'NO_TARGET';
    else if (finishedAt || tripDone) status = overDays > 0 ? 'LATE' : 'ON_TIME';
    else if (actualDays > target.targetDays) status = 'BREACHED';
    else if (actualDays >= (target.warnDays ?? target.targetDays * DEFAULT_WARN_FRACTION)) status = 'APPROACHING';
    else status = 'IN_PROGRESS';

    stages.push({
      ...base,
      status,
      actualDays,
      overDays,
      dueAt: dueAt ? dueAt.toISOString() : null,
      running: !finishedAt && !tripDone,
    });
  }

  return { stages, crossBorder, ...summariseTimeline(stages, trip, at) };
}

/** Headline TAT numbers for a timeline. */
function summariseTimeline(stages, trip, now) {
  const measured = stages.filter((s) => s.actualDays != null);
  const withTarget = stages.filter((s) => s.targetDays != null);
  const breached = stages.filter((s) => s.status === 'BREACHED' || s.status === 'LATE');
  const current = stages.find((s) => s.running) || null;

  const start = firstDate(trip, ['actualDeparture', 'allocationDate', 'expectedDeparture', 'createdAt']);
  const finish = firstDate(trip, ['closedAt', 'offloadedAt', 'actualArrival']);
  const totalActual = start
    ? round2(Math.max(0, ((finish?.at || now).getTime() - start.at.getTime()) / DAY_MS))
    : null;

  return {
    // Planned TAT is the sum of configured legs, so it means "the time this
    // route is supposed to take" rather than a guess at the parts nobody set.
    plannedTatDays: withTarget.length ? round2(withTarget.reduce((sum, s) => sum + s.targetDays, 0)) : null,
    actualTatDays: totalActual,
    varianceDays: withTarget.length && totalActual != null
      ? round2(totalActual - withTarget.reduce((sum, s) => sum + s.targetDays, 0))
      : null,
    measuredStages: measured.length,
    configuredStages: withTarget.length,
    breachedStages: breached.map((s) => s.stage),
    worstStage: breached.length
      ? breached.reduce((worst, s) => (s.overDays > worst.overDays ? s : worst)).stage
      : null,
    currentStage: current?.stage || null,
    currentStatus: current?.status || (finish ? 'FINISHED' : 'NOT_STARTED'),
    // What a sweep acts on: a leg running past its allowance right now.
    activeBreach: current && current.status === 'BREACHED' ? current : null,
    activeWarning: current && current.status === 'APPROACHING' ? current : null,
    startedAt: start?.at?.toISOString() || null,
    finishedAt: finish?.at?.toISOString() || null,
  };
}

/**
 * The sentence an alert carries. Kept here so the sweep, the API and the app
 * all describe a delay the same way.
 */
export function describeStageDelay(stage, { truck, tripNumber }) {
  const who = `${truck || 'Truck'} on trip ${tripNumber || ''}`.trim();
  if (stage.status === 'BREACHED') {
    return `${who} has been in "${stage.label}" for ${stage.actualDays} day(s) — ${stage.overDays} day(s) over the ${stage.targetDays}-day allowance for this leg. Find out what is holding it.`;
  }
  return `${who} has been in "${stage.label}" for ${stage.actualDays} day(s) of its ${stage.targetDays}-day allowance.`;
}

export default { TRIP_STAGES, TRIP_STAGE_KEYS, TRIP_MILESTONES, STAGE_LABELS, buildTripTimeline, stageTargetMap, describeStageDelay };
