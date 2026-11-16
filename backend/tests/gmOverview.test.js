import { describe, expect, it } from 'vitest';
import { costChange, costOverview, expenseBucket, monthlyJourneyTrend } from '../src/services/gmOverview.service.js';

describe('what the fleet cost this month', () => {
  it('splits the spend by bucket and says what share each is', () => {
    const overview = costOverview([
      { bucket: 'FUEL', amount: 620, currency: 'TZS' },
      { bucket: 'MAINTENANCE', amount: 248, currency: 'TZS' },
      { bucket: 'TOLLS', amount: 186, currency: 'TZS' },
      { bucket: 'OTHER', amount: 186, currency: 'TZS' },
    ]);
    expect(overview.total).toBe(1240);
    expect(overview.parts.map((p) => [p.label, p.percent])).toEqual([
      ['Fuel', 50], ['Maintenance', 20], ['Tolls & Permits', 15], ['Other Operating', 15],
    ]);
  });

  it('never adds two currencies together', () => {
    const overview = costOverview([
      { bucket: 'FUEL', amount: 1000000, currency: 'TZS' },
      { bucket: 'FUEL', amount: 300, currency: 'USD' },
    ]);
    expect(overview).toMatchObject({ currency: 'TZS', total: 1000000, otherCurrencies: [{ currency: 'USD', total: 300 }] });
  });

  it('is empty, not broken, when nothing was spent', () => {
    expect(costOverview([])).toMatchObject({ total: 0, parts: [], otherCurrencies: [] });
  });

  it('compares with last month only when there is a like-for-like figure', () => {
    expect(costChange({ total: 930, currency: 'TZS' }, { total: 1000, currency: 'TZS' })).toBe(-7);
    expect(costChange({ total: 930, currency: 'TZS' }, { total: 0, currency: 'TZS' })).toBeNull();
    expect(costChange({ total: 930, currency: 'TZS' }, { total: 10, currency: 'USD' })).toBeNull();
  });

  it('files tolls, permits and border charges together', () => {
    expect(expenseBucket('TOLL')).toBe('TOLLS');
    expect(expenseBucket('BORDER_FEES')).toBe('TOLLS');
    expect(expenseBucket('ROAD_PERMIT')).toBe('TOLLS');
    expect(expenseBucket('DRIVER_ALLOWANCE')).toBe('OTHER');
  });
});

describe('journeys month by month', () => {
  const now = new Date('2026-11-11T12:00:00Z');

  it('keeps every month and counts a journey where it started and where it finished', () => {
    const trend = monthlyJourneyTrend([
      { actualDeparture: '2026-11-02T00:00:00Z', status: 'IN_TRANSIT' },
      { actualDeparture: '2026-10-20T00:00:00Z', status: 'COMPLETED', closedAt: '2026-11-05T00:00:00Z' },
      { actualDeparture: null, createdAt: '2026-09-15T00:00:00Z', status: 'ACCEPTED' },
      { actualDeparture: '2025-01-01T00:00:00Z', status: 'COMPLETED', closedAt: '2025-01-09T00:00:00Z' }, // outside the window
    ], now, 3);
    expect(trend).toEqual([
      { month: 'Sept', journeys: 1, completed: 0 },
      { month: 'Oct', journeys: 1, completed: 0 },
      { month: 'Nov', journeys: 1, completed: 1 },
    ]);
    expect(monthlyJourneyTrend([], now, 6)).toHaveLength(6);
  });
});
