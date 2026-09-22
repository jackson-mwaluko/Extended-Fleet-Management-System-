import { describe, it, expect } from 'vitest';
import { dayDiff, computeCargoDurations } from '../src/services/fleet/cargoDurations.js';
import { normalizeMasterText } from '../src/services/fleet/cargoNormalize.js';

describe('cargoDurations', () => {
  it('computes calendar day differences', () => {
    expect(dayDiff('2026-09-20', '2026-09-21')).toBe(1);
    expect(dayDiff('2026-09-21', '2026-09-24')).toBe(3);
  });

  it('derives operational durations from trip timestamps', () => {
    const trip = { allocationDate: new Date('2026-09-20'), inTransitAt: new Date('2026-09-22') };
    const loadingRec = { loadedAt: new Date('2026-09-21') };
    const offloadRec = { offloadedDate: new Date('2026-09-24') };
    const d = computeCargoDurations(trip, loadingRec, offloadRec);
    expect(d.waitingForLoadingDays).toBe(1);
    expect(d.loadingToOffloadingDays).toBe(3);
    expect(d.transitDays).toBe(2);
  });
});

describe('cargoNormalize', () => {
  it('uppercases and collapses whitespace', () => {
    expect(normalizeMasterText('  insight   freight ')).toBe('INSIGHT FREIGHT');
    expect(normalizeMasterText('copper concentrate')).toBe('COPPER CONCENTRATE');
  });
});
