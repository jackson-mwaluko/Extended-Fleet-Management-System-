import { describe, expect, it } from 'vitest';
import { buildTripTimeline, stageTargetMap, describeStageDelay, TRIP_STAGE_KEYS, TRIP_MILESTONES } from '../src/services/fleet/tripStages.service.js';

const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date('2026-11-01T06:00:00Z');
const day = (n) => new Date(t0.getTime() + n * DAY);

/* The example configuration: Dar to the border 3 days, the crossing 3,
 * the run to offloading 5, offloading 3. */
const CROSS_BORDER_TARGETS = {
  TO_BORDER: 3, BORDER: 3, TO_OFFLOADING: 5, OFFLOADING: 3,
};
const route = (over = {}) => ({ isCrossBorder: true, ...over });
const trip = (over = {}) => ({ status: 'IN_TRANSIT', createdAt: t0, actualDeparture: t0, ...over });

const stageOf = (timeline, key) => timeline.stages.find((s) => s.stage === key);

describe('a journey measured leg by leg', () => {
  it('tracks every configured leg of a cross-border run', () => {
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(3), borderExitAt: day(6), offloadingSiteArrivalAt: day(11), actualArrival: day(14), status: 'COMPLETED' }),
      route(), CROSS_BORDER_TARGETS, day(14),
    );
    expect(stageOf(timeline, 'TO_BORDER')).toMatchObject({ actualDays: 3, overDays: 0, status: 'ON_TIME' });
    expect(stageOf(timeline, 'BORDER')).toMatchObject({ actualDays: 3, status: 'ON_TIME' });
    expect(stageOf(timeline, 'TO_OFFLOADING')).toMatchObject({ actualDays: 5, status: 'ON_TIME' });
    expect(stageOf(timeline, 'OFFLOADING')).toMatchObject({ actualDays: 3, status: 'ON_TIME' });
    expect(timeline.plannedTatDays).toBe(14);
    expect(timeline.actualTatDays).toBe(14);
    expect(timeline.varianceDays).toBe(0);
    expect(timeline.breachedStages).toEqual([]);
  });

  it('attributes the delay to the leg that caused it, not the whole trip', () => {
    // Four days stuck at the border; everything else on time.
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(3), borderExitAt: day(10), offloadingSiteArrivalAt: day(15), actualArrival: day(18), status: 'COMPLETED' }),
      route(), CROSS_BORDER_TARGETS, day(18),
    );
    expect(stageOf(timeline, 'TO_BORDER').status).toBe('ON_TIME');
    expect(stageOf(timeline, 'BORDER')).toMatchObject({ actualDays: 7, overDays: 4, status: 'LATE' });
    expect(timeline.worstStage).toBe('BORDER');
    expect(timeline.breachedStages).toEqual(['BORDER']);
    expect(timeline.varianceDays).toBe(4);
  });

  it('raises a breach while the truck is still sitting there', () => {
    // Day 8, arrived at the border on day 3, allowance 3 days.
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(3), status: 'AT_BORDER' }), route(), CROSS_BORDER_TARGETS, day(8),
    );
    const border = stageOf(timeline, 'BORDER');
    expect(border).toMatchObject({ status: 'BREACHED', actualDays: 5, overDays: 2, running: true });
    expect(timeline.activeBreach?.stage).toBe('BORDER');
    expect(timeline.currentStage).toBe('BORDER');
  });

  it('warns before the allowance runs out, not after', () => {
    // 2.5 of 3 days = past the 80% default warning line.
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(3), status: 'AT_BORDER' }), route(), CROSS_BORDER_TARGETS, day(5.5),
    );
    expect(stageOf(timeline, 'BORDER').status).toBe('APPROACHING');
    expect(timeline.activeWarning?.stage).toBe('BORDER');
    expect(timeline.activeBreach).toBeNull();
  });

  it('honours a warning line the route configured itself', () => {
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(3), status: 'AT_BORDER' }), route(),
      [{ stage: 'BORDER', targetDays: 3, warnDays: 1 }], day(4.5),
    );
    expect(stageOf(timeline, 'BORDER').status).toBe('APPROACHING');
  });
});

describe('a local route has no border', () => {
  it('skips the border legs instead of counting them overdue', () => {
    const timeline = buildTripTimeline(
      trip({ offloadingSiteArrivalAt: day(2), status: 'ARRIVED' }),
      route({ isCrossBorder: false }),
      { TO_OFFLOADING: 3, OFFLOADING: 2 }, day(2),
    );
    const keys = timeline.stages.map((s) => s.stage);
    expect(keys).not.toContain('TO_BORDER');
    expect(keys).not.toContain('BORDER');
    expect(timeline.crossBorder).toBe(false);
  });

  it('runs the offloading leg from departure, with no branching needed', () => {
    const timeline = buildTripTimeline(
      trip({ offloadingSiteArrivalAt: day(2) }), route({ isCrossBorder: false }), { TO_OFFLOADING: 3 }, day(2),
    );
    expect(stageOf(timeline, 'TO_OFFLOADING')).toMatchObject({ actualDays: 2, startedFrom: 'actualDeparture' });
  });

  it('treats a trip that reached the border as cross-border even if the route does not say so', () => {
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(3) }), route({ isCrossBorder: false }), CROSS_BORDER_TARGETS, day(4),
    );
    expect(timeline.crossBorder).toBe(true);
    expect(timeline.stages.map((s) => s.stage)).toContain('BORDER');
  });
});

describe('legs nobody configured, and clocks that read backwards', () => {
  it('measures an unconfigured leg but never calls it late', () => {
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(9) }), route(), { BORDER: 3 }, day(9),
    );
    expect(stageOf(timeline, 'TO_BORDER')).toMatchObject({ status: 'NO_TARGET', actualDays: 9, overDays: 0 });
  });

  it('counts only configured legs towards planned TAT', () => {
    const timeline = buildTripTimeline(trip(), route(), { TO_BORDER: 3, BORDER: 3 }, day(1));
    expect(timeline.plannedTatDays).toBe(6);
    expect(timeline.configuredStages).toBe(2);
  });

  it('reports a leg that ends before it starts rather than inventing a negative', () => {
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(6), borderExitAt: day(4) }), route(), CROSS_BORDER_TARGETS, day(7),
    );
    const border = stageOf(timeline, 'BORDER');
    expect(border.dataIssue).toMatch(/before it started/i);
    expect(border.actualDays).toBeGreaterThanOrEqual(0);
    expect(border.endedAt).toBeNull();
  });

  it('does not let an abandoned leg accrue days forever on a finished trip', () => {
    // Closed without ever recording a border exit. Measuring to "now" would
    // show months; it must freeze at the trip's own end.
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(3), actualArrival: day(10), closedAt: day(10), status: 'CLOSED' }),
      route(), CROSS_BORDER_TARGETS, day(400),
    );
    expect(stageOf(timeline, 'BORDER').actualDays).toBe(7);
  });

  it('shows a leg not yet reached as NOT_STARTED, with no duration', () => {
    const timeline = buildTripTimeline(trip(), route(), CROSS_BORDER_TARGETS, day(1));
    expect(stageOf(timeline, 'BORDER')).toMatchObject({ status: 'NOT_STARTED', actualDays: null });
  });
});

describe('reading the configuration', () => {
  it('accepts stored rows and a plain object alike', () => {
    expect(stageTargetMap([{ stage: 'BORDER', targetDays: '3.00' }]).get('BORDER')).toMatchObject({ targetDays: 3 });
    expect(stageTargetMap({ BORDER: 3 }).get('BORDER')).toMatchObject({ targetDays: 3 });
  });

  it('ignores a target that is missing or nonsense', () => {
    const map = stageTargetMap([{ stage: 'BORDER' }, { stage: 'LOADING', targetDays: -2 }, { targetDays: 3 }]);
    expect(map.size).toBe(0);
  });

  it('defaults the warning line to 80% of the allowance', () => {
    const timeline = buildTripTimeline(trip({ borderArrivalAt: day(3) }), route(), { BORDER: 5 }, day(4));
    expect(stageOf(timeline, 'BORDER').warnDays).toBe(4);
  });

  it('knows every stage the schema enum declares', () => {
    expect(TRIP_STAGE_KEYS).toEqual(['LOADING', 'DEPARTURE', 'TO_BORDER', 'BORDER', 'TO_OFFLOADING', 'OFFLOADING', 'RETURN']);
  });
});

describe('what the alert says', () => {
  it('names the leg, the days and the allowance', () => {
    const timeline = buildTripTimeline(
      trip({ borderArrivalAt: day(3), status: 'AT_BORDER' }), route(), CROSS_BORDER_TARGETS, day(8),
    );
    const message = describeStageDelay(timeline.activeBreach, { truck: 'T123ABC', tripNumber: 'TRP-001' });
    expect(message).toMatch(/T123ABC/);
    expect(message).toMatch(/Border crossing/);
    expect(message).toMatch(/2 day\(s\) over the 3-day allowance/);
  });
});

describe('loading, waiting to depart and offloading as their own legs', () => {
  it('splits allocation → loaded → journey start, each against its own allowance', () => {
    const timeline = buildTripTimeline(
      trip({ allocationDate: day(0), loadedAt: day(1), actualDeparture: day(4), status: 'IN_TRANSIT' }),
      route({ isCrossBorder: false }), { LOADING: 1, DEPARTURE: 2 }, day(5),
    );
    expect(stageOf(timeline, 'LOADING')).toMatchObject({ actualDays: 1, status: 'ON_TIME' });
    // Loaded on day 1, left on day 4: one day over the two allowed to depart.
    expect(stageOf(timeline, 'DEPARTURE')).toMatchObject({ actualDays: 3, overDays: 1, status: 'LATE' });
  });

  it('shows the wait to depart as running once loaded, and leaves it out for an old trip with no loading date', () => {
    const waiting = buildTripTimeline(trip({ allocationDate: day(0), loadedAt: day(1), actualDeparture: null, status: 'LOADED' }), route(), { DEPARTURE: 1 }, day(3));
    expect(stageOf(waiting, 'DEPARTURE')).toMatchObject({ status: 'BREACHED', running: true });
    const old = buildTripTimeline(trip({ allocationDate: day(0), actualDeparture: day(2) }), route(), {}, day(3));
    expect(stageOf(old, 'DEPARTURE')).toBeUndefined();
    expect(stageOf(old, 'LOADING')).toMatchObject({ actualDays: 2 });
  });

  it('runs offloading from arrival at site to the offloaded date, not to the arrival itself', () => {
    const atSite = buildTripTimeline(
      trip({ offloadingSiteArrivalAt: day(5), actualArrival: day(5), status: 'OFFLOADING' }),
      route({ isCrossBorder: false }), { OFFLOADING: 1 }, day(7),
    );
    expect(stageOf(atSite, 'OFFLOADING')).toMatchObject({ running: true, status: 'BREACHED', actualDays: 2 });
    const done = buildTripTimeline(
      trip({ offloadingSiteArrivalAt: day(5), actualArrival: day(5), offloadedAt: day(5.5), status: 'COMPLETED' }),
      route({ isCrossBorder: false }), { OFFLOADING: 1 }, day(7),
    );
    expect(stageOf(done, 'OFFLOADING')).toMatchObject({ actualDays: 0.5, status: 'ON_TIME' });
  });

  it('lists the seven dates in the order they happen, each closing its leg', () => {
    expect(TRIP_MILESTONES.map((m) => m.key)).toEqual(['ALLOCATED', 'LOADED', 'DEPARTED', 'BORDER_IN', 'BORDER_OUT', 'AT_OFFLOADING', 'OFFLOADED']);
    expect(TRIP_MILESTONES.find((m) => m.key === 'BORDER_IN').closes).toBe('TO_BORDER');
  });
});

describe('one leg at a time', () => {
  it('does not start the run to offloading until the border is crossed', () => {
    const onTheWay = buildTripTimeline(trip({ actualDeparture: day(0), status: 'IN_TRANSIT' }), route(), CROSS_BORDER_TARGETS, day(1));
    expect(onTheWay.stages.filter((s) => s.running).map((s) => s.stage)).toEqual(['TO_BORDER']);
    expect(stageOf(onTheWay, 'TO_OFFLOADING').status).toBe('NOT_STARTED');
    const local = buildTripTimeline(trip({ actualDeparture: day(0), status: 'IN_TRANSIT' }), route({ isCrossBorder: false }), {}, day(1));
    expect(local.stages.filter((s) => s.running).map((s) => s.stage)).toEqual(['TO_OFFLOADING']);
  });
});
