import { describe, expect, it } from 'vitest';
import { buildTripTimeline, parseRouteBorders, routeBorders, tripMilestoneDefs, withBorderFields, borderCrossingSlot } from '../src/services/fleet/tripStages.service.js';
import { milestoneOrderProblem } from '../src/controllers/fleet/tripTimelineController.js';

const dar = { isCrossBorder: true, borders: [{ borderIn: 'Tunduma', borderOut: 'Nakonde' }] };
const lubumbashi = { isCrossBorder: true, borders: [{ borderIn: 'Tunduma', borderOut: 'Nakonde' }, { borderIn: 'Kasumbalesa (ZM)', borderOut: 'Kasumbalesa (DRC)' }] };
const d = (day) => new Date(Date.UTC(2026, 10, day, 8)).toISOString();

describe('border crossings on a route', () => {
  it('tidies what the route form sends', () => {
    expect(parseRouteBorders([{ borderIn: ' Tunduma ', borderOut: 'Nakonde' }, { borderIn: '', borderOut: '' }])).toEqual([{ borderIn: 'Tunduma', borderOut: 'Nakonde' }]);
    expect(parseRouteBorders([])).toBeNull();
    expect(() => parseRouteBorders('Tunduma')).toThrow(/list/);
    expect(routeBorders(null)).toEqual([]);
  });

  it('names the border dates after the route (Dar → Ndola)', () => {
    const labels = tripMilestoneDefs(dar, {}, true).map((m) => m.label);
    expect(labels).toEqual(['Allocated', 'Loaded', 'Journey started', 'Border in · Tunduma', 'Border out · Nakonde', 'Arrived at offloading site', 'Offloaded']);
  });

  it('adds a Border in / out pair and legs for every further crossing', () => {
    const defs = tripMilestoneDefs(lubumbashi, {}, true);
    expect(defs.map((m) => m.key)).toEqual(['ALLOCATED', 'LOADED', 'DEPARTED', 'BORDER_IN', 'BORDER_OUT', 'BORDER_IN_2', 'BORDER_OUT_2', 'AT_OFFLOADING', 'OFFLOADED']);
    expect(defs[5].label).toBe('Border in · Kasumbalesa (ZM)');
    const trip = { status: 'IN_TRANSIT', allocationDate: d(1), loadedAt: d(2), actualDeparture: d(2), borderArrivalAt: d(4), borderExitAt: d(5), borderCrossings: [{ inAt: d(7), outAt: null }] };
    const t = buildTripTimeline(trip, lubumbashi, [], new Date(d(9)));
    const legs = Object.fromEntries(t.stages.map((s) => [s.stage, s]));
    expect(legs.TO_BORDER.label).toBe('To Tunduma');
    expect(legs.BORDER.label).toBe('Crossing Tunduma → Nakonde');
    expect(legs.TO_BORDER_2.actualDays).toBe(2);
    expect(legs.BORDER_2.running).toBe(true);
    // The leg to offloading starts at the last border exit, not the first.
    expect(legs.TO_OFFLOADING.status).toBe('NOT_STARTED');
  });

  it('keeps later crossings in the trip list and checks their order', () => {
    expect(borderCrossingSlot('border2OutAt')).toEqual({ index: 0, key: 'outAt' });
    expect(borderCrossingSlot('borderExitAt')).toBeNull();
    expect(withBorderFields({ borderCrossings: [{ inAt: d(7), outAt: d(8) }] }).border2OutAt).toBe(d(8));
    const defs = tripMilestoneDefs(lubumbashi, {}, true);
    const trip = { borderExitAt: d(5), borderCrossings: [] };
    const problem = milestoneOrderProblem(trip, defs.find((m) => m.key === 'BORDER_IN_2'), new Date(d(4)), defs);
    expect(problem).toMatch(/Border in · Kasumbalesa \(ZM\) cannot be before Border out · Nakonde/);
  });

  it('leaves a local route alone', () => {
    expect(tripMilestoneDefs({ isCrossBorder: false }, {}, false).map((m) => m.key)).toEqual(['ALLOCATED', 'LOADED', 'DEPARTED', 'AT_OFFLOADING', 'OFFLOADED']);
  });
});
