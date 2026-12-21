import { describe, expect, it } from 'vitest';
import { buildTripTimeline } from '../src/services/fleet/tripStages.service.js';
import {
  ACTIVE_STATUSES, compare, performance, phaseOf, pickFeatured, shapeJourney, summariseCounts,
} from '../src/services/fleet/journeyBoard.service.js';

const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date('2026-11-01T06:00:00Z');
const day = (n) => new Date(t0.getTime() + n * DAY);

/* The example configuration: to the border 3 days, the crossing 3,
 * the run to offloading 5, offloading 3. Fourteen days planned. */
const TARGETS = { TO_BORDER: 3, BORDER: 3, TO_OFFLOADING: 5, OFFLOADING: 3 };
const route = (over = {}) => ({ id: 'r1', name: 'DAR → TUNDUMA', isCrossBorder: true, ...over });
const trip = (over = {}) => ({ id: 't1', number: 'TR-001', status: 'IN_TRANSIT', createdAt: t0, actualDeparture: t0, ...over });

const board = (tripOver, { at = day(6), routeOver, targets = TARGETS } = {}) => {
  const t = trip(tripOver);
  const r = route(routeOver);
  return shapeJourney(t, buildTripTimeline(t, r, targets, at), { route: r, truck: 'T 123 DXX', driver: 'A. Mwaluko' });
};

describe('a journey on the board', () => {
  it('carries the planned, elapsed and remaining days a coordinator reads off the screen', () => {
    const journey = board({ borderArrivalAt: day(3) }, { at: day(4) });
    expect(journey).toMatchObject({
      truck: 'T 123 DXX',
      plannedTatDays: 14,
      elapsedDays: 4,
      remainingDays: 10,
      progressPct: 29,
      late: false,
      currentStage: 'BORDER',
    });
    expect(journey.etaAt).toBe(day(14).toISOString());
  });

  it('shows how far past the allowance a late journey is, rather than flooring at zero', () => {
    // Departed, reached the border on day 3, and has sat there ever since.
    const journey = board({ borderArrivalAt: day(3) }, { at: day(18) });
    expect(journey.late).toBe(true);
    expect(journey.remainingDays).toBe(-4);
    expect(journey.currentStage).toBe('BORDER');
    expect(journey.breachedStages.length).toBeGreaterThan(0);
  });

  it('says plainly when a route has no leg allowances instead of inventing a plan', () => {
    const journey = board({}, { targets: {} });
    expect(journey.configured).toBe(false);
    expect(journey.plannedTatDays).toBeNull();
    expect(journey.remainingDays).toBeNull();
    expect(journey.progressPct).toBeNull();
  });

  it('believes a coordinator who has marked a trip delayed, allowances or not', () => {
    const journey = board({ status: 'DELAYED' }, { targets: {} });
    expect(journey.late).toBe(true);
  });
});

describe('where a journey is standing', () => {
  const timelineFor = (over) => buildTripTimeline(trip(over), route(), TARGETS, day(6));

  it('takes the phase from the status a coordinator set', () => {
    expect(phaseOf({ status: 'AT_BORDER' }, timelineFor({ borderArrivalAt: day(3) }))).toBe('BORDER');
    expect(phaseOf({ status: 'LOADING' }, timelineFor({}))).toBe('LOADING');
    expect(phaseOf({ status: 'OFFLOADING' }, timelineFor({}))).toBe('OFFLOADING');
  });

  it('falls back to the measured leg when the status has not been moved on', () => {
    // The truck reached the border on day 3; nobody changed the trip status.
    expect(phaseOf({ status: 'SOMETHING_ELSE' }, timelineFor({ borderArrivalAt: day(3) }))).toBe('BORDER');
  });

  it('places a cargo-movement journey, not only a dispatch one', () => {
    expect(phaseOf({ status: 'ALLOCATED' }, timelineFor({}))).toBe('LOADING');
    expect(phaseOf({ status: 'OFFLOADED' }, timelineFor({}))).toBe('OFFLOADING');
    expect(phaseOf({ status: 'DELIVERED' }, timelineFor({}))).toBe('OFFLOADING');
    expect(phaseOf({ status: 'RETURN_JOURNEY' }, timelineFor({}))).toBe('TRANSIT');
    for (const status of ['ALLOCATED', 'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY']) {
      expect(ACTIVE_STATUSES).toContain(status);
    }
  });

  it('leaves out the statuses that release a truck', () => {
    for (const status of ['COMPLETED', 'CLOSED', 'CANCELLED', 'DECLINED', 'DRAFT']) {
      expect(ACTIVE_STATUSES).not.toContain(status);
    }
  });
});

describe('the tiles above the board', () => {
  const journeys = [
    { phase: 'LOADING', late: false },
    { phase: 'TRANSIT', late: false },
    { phase: 'TRANSIT', late: true },
    { phase: 'BORDER', late: true },
    { phase: 'OFFLOADING', late: false },
  ];

  it('counts off the same rows the board draws', () => {
    expect(summariseCounts(journeys, { trucks: 20, underMaintenance: 3 })).toMatchObject({
      trucks: 20, underMaintenance: 3, journeys: 5,
      loading: 1, inTransit: 2, atBorder: 1, offloading: 1,
      delayed: 2, onTime: 3, onTimePct: 60, delayedPct: 40,
    });
  });

  it('reports no percentage rather than zero when nothing is on the road', () => {
    expect(summariseCounts([], { trucks: 20 })).toMatchObject({ journeys: 0, onTime: 0, onTimePct: null, delayedPct: null });
  });
});

describe('the journey the dashboard opens on', () => {
  it('is the worst breach when something is wrong', () => {
    const journeys = [
      { id: 'a', elapsedDays: 2, late: false, progressPct: 90 },
      { id: 'b', elapsedDays: 9, late: true, varianceDays: 2 },
      { id: 'c', elapsedDays: 9, late: true, varianceDays: 7 },
    ];
    expect(pickFeatured(journeys).id).toBe('c');
  });

  it('is the journey furthest along when nothing is', () => {
    const journeys = [
      { id: 'a', elapsedDays: 2, late: false, progressPct: 20 },
      { id: 'b', elapsedDays: 9, late: false, progressPct: 80 },
    ];
    expect(pickFeatured(journeys).id).toBe('b');
  });

  it('is nothing at all on an empty board', () => {
    expect(pickFeatured([])).toBeNull();
  });
});

describe('the month beside last month', () => {
  const entry = (over, targets = TARGETS) => {
    const t = trip(over);
    return { trip: t, timeline: buildTripTimeline(t, route(), targets, day(20)), route: route() };
  };

  it('quotes the on-time rate over the trips that could be measured, not over everything', () => {
    const result = performance([
      // Configured and on time.
      entry({ id: 'a', borderArrivalAt: day(3), borderExitAt: day(6), offloadingSiteArrivalAt: day(11), actualArrival: day(14), status: 'COMPLETED' }),
      // Configured and four days late at the border.
      entry({ id: 'b', borderArrivalAt: day(3), borderExitAt: day(10), offloadingSiteArrivalAt: day(15), actualArrival: day(18), status: 'COMPLETED' }),
      // No allowances — counted, but not judged.
      entry({ id: 'c', actualArrival: day(9), status: 'COMPLETED' }, {}),
    ]);
    expect(result.trips).toBe(3);
    expect(result.measuredTrips).toBe(2);
    expect(result.lateTrips).toBe(1);
    expect(result.onTimeRate).toBe(50);
    // Eight measured legs across the two configured trips; only the border
    // crossing on the second one broke its allowance.
    expect(result.routeCompliance).toBe(88);
    expect(result.topRoutes[0]).toMatchObject({ name: 'DAR → TUNDUMA', trips: 3 });
  });

  it('has no on-time rate at all when no route has allowances', () => {
    expect(performance([entry({ actualArrival: day(9), status: 'COMPLETED' }, {})]).onTimeRate).toBeNull();
  });

  it('compares with last month, and says nothing where there is nothing to compare', () => {
    expect(compare(
      { onTimeRate: 79, avgTatDays: 13.4, avgVarianceDays: 0.6, trips: 24 },
      { onTimeRate: 74, avgTatDays: 15, avgVarianceDays: 1.2, trips: 20 },
    )).toEqual({ onTimeRate: 5, routeCompliance: null, avgTatDays: -1.6, avgVarianceDays: -0.6, trips: 4 });

    expect(compare(
      { onTimeRate: 79, avgTatDays: null, avgVarianceDays: null, trips: 24 },
      { onTimeRate: null, avgTatDays: 15, avgVarianceDays: 1.2, trips: 0 },
    )).toEqual({ onTimeRate: null, routeCompliance: null, avgTatDays: null, avgVarianceDays: null, trips: 24 });
  });
});

// A route with only an overall overstay limit (no leg allowances): the
// "Trip overstay" alert and the dashboard's Delayed tile must agree.
describe('a journey past its route overstay limit', async () => {
  const { computeTripOverstay } = await import('../src/services/fleet/overstay.service.js');
  const at = day(7);
  const r = route({ overstayDays: 2 });
  const shape = (tripOver = {}) => {
    const t = trip({ status: 'OFFLOADING', ...tripOver });
    return shapeJourney(t, buildTripTimeline(t, r, {}, at), { route: r, overstay: computeTripOverstay(t, r, at) });
  };

  it('counts as delayed even with no leg allowances', () => {
    const journey = shape();
    expect(journey.configured).toBe(false);
    expect(journey.late).toBe(true);
    expect(journey.overstay).toMatchObject({ status: 'OVERSTAY', limitDays: 2, daysOver: 5 });
    expect(journey.etaAt).toBe(day(2).toISOString());
    expect(summariseCounts([journey])).toMatchObject({ delayed: 1, onTime: 0, delayedPct: 100 });
  });

  it('stays on time inside the limit', () => {
    const t = trip({ status: 'IN_TRANSIT' });
    const early = day(1);
    const journey = shapeJourney(t, buildTripTimeline(t, r, {}, early), { route: r, overstay: computeTripOverstay(t, r, early) });
    expect(journey.late).toBe(false);
  });

  it('a route with no limit at all is not delayed and carries no overstay', () => {
    const t = trip({ status: 'IN_TRANSIT' });
    const plain = route();
    const journey = shapeJourney(t, buildTripTimeline(t, plain, {}, at), { route: plain, overstay: computeTripOverstay(t, plain, at) });
    expect(journey.late).toBe(false);
    expect(journey.overstay).toBeNull();
  });

  it('counts the month: an overstayed trip is measured and late', () => {
    const t = trip({ status: 'COMPLETED', actualArrival: day(6) });
    const month = performance([{ trip: t, timeline: buildTripTimeline(t, r, {}, at), route: r, overstay: computeTripOverstay(t, r, at) }]);
    expect(month).toMatchObject({ measuredTrips: 1, lateTrips: 1, onTimeRate: 0 });
  });
});
