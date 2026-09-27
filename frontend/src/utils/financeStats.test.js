import { describe, expect, it } from 'vitest';
import { correlationStrength, forecastLinear, linearRegression, median, monthAfter, pearson, summarize } from './financeStats.js';

describe('financeStats', () => {
  it('summarises a series', () => {
    const s = summarize([1, 2, 3, 4, 100]);
    expect(s.total).toBe(110);
    expect(s.median).toBe(3);
    expect(s.q1).toBe(2);
    expect(s.q3).toBe(4);
    expect(median([])).toBe(0);
  });

  it('measures correlation and ignores flat series', () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1);
    expect(pearson([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1);
    expect(pearson([1, 2, 3], [5, 5, 5])).toBeNull();
    expect(correlationStrength(0.82)).toBe('strong positive');
    expect(correlationStrength(-0.5)).toBe('moderate negative');
  });

  it('fits a line and forecasts with a widening, non-negative band', () => {
    const { slope, intercept, r2 } = linearRegression([0, 1, 2, 3], [10, 20, 30, 40]);
    expect(slope).toBeCloseTo(10);
    expect(intercept).toBeCloseTo(10);
    expect(r2).toBeCloseTo(1);
    const f = forecastLinear([100, 110, 95, 120, 130, 125], 3);
    expect(f).toHaveLength(3);
    expect(f[0].low).toBeLessThanOrEqual(f[0].value);
    expect(f[2].high - f[2].low).toBeGreaterThan(f[0].high - f[0].low);
    expect(forecastLinear([30, 20, 10], 3).every((p) => p.value >= 0 && p.low >= 0)).toBe(true);
  });

  it('labels months after a key across a year boundary', () => {
    expect(monthAfter('2026-11', 2).key).toBe('2027-01');
  });
});
