import { describe, it, expect } from 'vitest';
import { closureRate, averageDays, trir, ltifr, severityRate } from '../src/services/sheq/metrics.service.js';

describe('closure rate', () => {
  it('is a percentage of closed / total', () => {
    expect(closureRate(3, 4)).toBe(75);
    expect(closureRate(0, 5)).toBe(0);
  });
  it('is null when there are no actions (no fabricated 0%)', () => {
    expect(closureRate(0, 0)).toBeNull();
  });
});

describe('average days', () => {
  it('rounds to one decimal', () => { expect(averageDays(10, 4)).toBe(2.5); });
  it('is null with no samples', () => { expect(averageDays(10, 0)).toBeNull(); });
});

describe('rate metrics require a reliable hours denominator (§36)', () => {
  it('TRIR computes with hours and is null without', () => {
    expect(trir(2, 200000)).toBe(2);
    expect(trir(2, 0)).toBeNull();
    expect(trir(2, null)).toBeNull();
  });
  it('LTIFR computes per million hours', () => {
    expect(ltifr(1, 1000000)).toBe(1);
    expect(ltifr(1, undefined)).toBeNull();
  });
  it('severity rate computes per 200k hours', () => {
    expect(severityRate(10, 200000)).toBe(10);
    expect(severityRate(10, 0)).toBeNull();
  });
});
