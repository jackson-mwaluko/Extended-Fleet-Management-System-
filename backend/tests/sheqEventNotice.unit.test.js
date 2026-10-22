import { describe, it, expect } from 'vitest';
import { tomorrowWindow, eventWhen } from '../src/services/sheq/sheqEventNotice.service.js';

describe('SHEQ day-before reminder window', () => {
  it('is tomorrow midnight to midnight in East Africa time', () => {
    // 23:30 EAT on 21 Oct → window is all of 22 Oct EAT (21:00Z → 21:00Z).
    const w = tomorrowWindow(new Date('2026-10-21T20:30:00Z'));
    expect(w.start.toISOString()).toBe('2026-10-21T21:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-10-22T21:00:00.000Z');
  });

  it('rolls to the next day just after EAT midnight', () => {
    // 00:30 EAT on 22 Oct (21:30Z on the 21st) → tomorrow is 23 Oct EAT.
    const w = tomorrowWindow(new Date('2026-10-21T21:30:00Z'));
    expect(w.start.toISOString()).toBe('2026-10-22T21:00:00.000Z');
  });

  it('formats times in East Africa time', () => {
    expect(eventWhen('2026-10-22T06:00:00Z')).toBe('Thu 22 Oct, 09:00');
  });
});
