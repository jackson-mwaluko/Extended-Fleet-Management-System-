import { describe, expect, it } from 'vitest';
import { tripFigures, utilisation, completedSeries, fuelPer100, safetyScore, regionsFrom, change } from '../src/services/executivePeriod.service.js';
import { filterExecutivePeriod } from '../src/controllers/executiveController.js';

const d = (day, h = 12) => new Date(2026, 10, day, h);
const from = d(1, 0);
const to = d(16, 0);

describe('executive period figures', () => {
  const trips = [
    { id: 'a', status: 'COMPLETED', vehicleId: 'v1', actualDeparture: d(2), expectedArrival: d(5, 9), actualArrival: d(5, 20), offloadedAt: d(6) }, // same day → on time
    { id: 'b', status: 'DELIVERED', vehicleId: 'v2', actualDeparture: d(3), expectedArrival: d(4), actualArrival: d(7) }, // late
    { id: 'c', status: 'IN_TRANSIT', vehicleId: 'v3', actualDeparture: d(10) }, // on the road, not finished
    { id: 'd', status: 'COMPLETED', vehicleId: 'v1', actualDeparture: new Date(2026, 9, 20), actualArrival: new Date(2026, 9, 25) }, // previous period
  ];

  it('counts completed trips and on-time arrival by the end of the expected day', () => {
    expect(tripFigures(trips, from, to)).toEqual({ completed: 2, onTimePercent: 50, onTimeOf: 2 });
  });

  it('counts a truck as used when any trip of it was on the road in the period', () => {
    expect(utilisation(trips, 4, from, to)).toBe(75); // v1, v2, v3 of 4
    expect(utilisation(trips, 0, from, to)).toBeNull();
  });

  it('builds a running total of completed trips ending on the last day', () => {
    const s = completedSeries(trips, from, to);
    expect(s.at(-1)).toEqual({ date: '2026-11-15', completed: 2 });
    expect(s.length).toBeLessThanOrEqual(12);
  });

  it('works out litres per 100 km from odometer readings, leaving out the first fill', () => {
    const fills = [
      { vehicleId: 'v1', odometer: 1000, litres: 300 },
      { vehicleId: 'v1', odometer: 1500, litres: 150 },
      { vehicleId: 'v1', odometer: 2000, litres: 150 },
      { vehicleId: 'v2', odometer: 500, litres: 100 }, // one reading: no distance
      { vehicleId: 'v3', odometer: 10, litres: 50 }, { vehicleId: 'v3', odometer: 90000, litres: 50 }, // a reset
    ];
    expect(fuelPer100(fills)).toBe(30); // 300 L over 1 000 km
    expect(fuelPer100([])).toBeNull();
  });

  it('scores safety as the share of finished trips with no moderate-or-worse case', () => {
    expect(safetyScore(trips, [{ relatedTripId: 'b', severity: 'SERIOUS' }, { relatedTripId: 'a', severity: 'MINOR' }], from, to)).toBe(50);
    expect(safetyScore([], [], from, to)).toBeNull();
  });

  it('places each trip once, by its latest update', () => {
    const rows = regionsFrom([
      { tripId: 't1', updateDate: d(1), currentRegion: 'Dodoma' },
      { tripId: 't1', updateDate: d(3), currentRegion: 'Mwanza' },
      { tripId: 't2', updateDate: d(2), currentRegion: 'mwanza' },
      { tripId: 't3', updateDate: d(2), currentLocation: 'Tunduma border' },
    ]);
    expect(rows).toEqual([{ name: 'Mwanza', trucks: 2 }, { name: 'Tunduma border', trucks: 1 }]);
  });

  it('measures change as a percentage, or in points for percentages', () => {
    expect(change(110, 100)).toBe(10);
    expect(change(92.1, 88.7, { points: true })).toBe(3.4);
    expect(change(5, 0)).toBeNull();
  });

  it('hides money and safety from a viewer without those grants', () => {
    const data = { cost: { total: 1 }, safety: { score: 90 }, workshop: {}, fleet: {}, trips: {}, regions: [{}], alerts: [{ kind: 'TRUCK' }, { kind: 'SAFETY' }] };
    const out = filterExecutivePeriod(data, new Set(['workshop.view']), ['fleet.dashboard.view']);
    expect(out.cost).toBeNull();
    expect(out.safety).toBeNull();
    expect(out.workshop).toEqual({});
    expect(out.alerts).toEqual([{ kind: 'TRUCK' }]);
  });
});
