import { describe, it, expect } from 'vitest';
import { normalizeCurrency, revenueOrNull, revenueVariance } from '../src/utils/revenue.js';

describe('revenue currency', () => {
  it('normalises codes and common spreadsheet spellings', () => {
    expect(normalizeCurrency('usd')).toBe('USD');
    expect(normalizeCurrency('$')).toBe('USD');
    expect(normalizeCurrency('Tsh')).toBe('TZS');
    expect(normalizeCurrency('', 'USD')).toBe('USD');
    expect(() => normalizeCurrency('dollars please')).toThrow(/3-letter/);
  });
});

describe('revenue without a rate', () => {
  it('is null, never 0', () => {
    expect(revenueOrNull({ rate: null, quantity: 30, rateBasis: 'PER_TON' })).toBeNull();
    expect(Number(revenueOrNull({ rate: 95, quantity: 30, rateBasis: 'PER_TON' }))).toBe(2850);
  });
});

describe('expected vs actual revenue at offload', () => {
  it('explains a tonnage shortage', () => {
    const r = revenueVariance({ expectedRevenue: 3040, actualRevenue: 2992.5, loadedTonnage: 32, deliveredTonnage: 31.5 });
    expect(r.revenueVariance).toBe(-47.5);
    expect(r.revenueVariancePercent).toBe(-1.56);
    expect(r.revenueVarianceReason).toBe('TONNAGE_SHORTAGE');
  });

  it('puts a rate change ahead of tonnage', () => {
    expect(revenueVariance({ expectedRevenue: 3000, actualRevenue: 3200, loadedTonnage: 30, deliveredTonnage: 30, rateChanged: true }).revenueVarianceReason).toBe('RATE_CHANGE');
  });

  it('flags a delivery with no rate and one with no expected revenue', () => {
    expect(revenueVariance({ expectedRevenue: 3000, actualRevenue: null }).revenueVarianceReason).toBe('NO_RATE');
    expect(revenueVariance({ expectedRevenue: null, actualRevenue: 3000 }).revenueVarianceReason).toBe('NO_EXPECTED');
  });

  it('reports a match', () => {
    expect(revenueVariance({ expectedRevenue: 3000, actualRevenue: 3000, loadedTonnage: 30, deliveredTonnage: 30 }).revenueVarianceReason).toBe('MATCH');
  });
});
