import { describe, it, expect } from 'vitest';
import { tyreNeedsReplacement, canFitTyre, canCheckOutTool, isPartResolved, tyreCostPerKm, MIN_TREAD_MM } from '../src/services/workshop/registers.service.js';

describe('tyre tread + fitment (§30)', () => {
  it('flags replacement at or below the legal minimum', () => {
    expect(tyreNeedsReplacement(MIN_TREAD_MM)).toBe(true);
    expect(tyreNeedsReplacement(1.5)).toBe(true);
    expect(tyreNeedsReplacement(5)).toBe(false);
    expect(tyreNeedsReplacement(null)).toBe(false);
  });
  it('only new/spare/retread tyres can be fitted', () => {
    expect(canFitTyre('NEW')).toBe(true);
    expect(canFitTyre('SPARE')).toBe(true);
    expect(canFitTyre('RETREAD')).toBe(true);
    expect(canFitTyre('IN_USE')).toBe(false);
    expect(canFitTyre('SCRAP')).toBe(false);
  });
});

describe('tool check-out (§23)', () => {
  it('only available tools can be checked out', () => {
    expect(canCheckOutTool('AVAILABLE')).toBe(true);
    expect(canCheckOutTool('CHECKED_OUT')).toBe(false);
    expect(canCheckOutTool('LOST')).toBe(false);
  });
});

describe('removed-part control (§15)', () => {
  it('a part is resolved only once it has a real disposition', () => {
    expect(isPartResolved('AWAITING_DECISION')).toBe(false);
    expect(isPartResolved(null)).toBe(false);
    expect(isPartResolved('SCRAPPED')).toBe(true);
    expect(isPartResolved('WARRANTY_RETURN')).toBe(true);
  });
});

describe('tyre cost per km (§30)', () => {
  it('divides cost by km run', () => {
    expect(tyreCostPerKm(800000, 40000)).toBe(20);
    expect(tyreCostPerKm(500000, 25000)).toBe(20);
  });
  it('is null when km is unknown or zero', () => {
    expect(tyreCostPerKm(800000, null)).toBeNull();
    expect(tyreCostPerKm(800000, 0)).toBeNull();
    expect(tyreCostPerKm(null, 40000)).toBeNull();
  });
});
