import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));

import { computeAvailable } from '../src/services/leaveBalance.service.js';

describe('computeAvailable — balance formula', () => {
  it('applies opening + accrued + adjustments + carried − approved − taken − expired', () => {
    const available = computeAvailable({
      openingBalance: 5, accrued: 10, adjustments: 2, carriedForward: 3,
      approvedDays: 4, takenDays: 1, expiredDays: 1,
    });
    expect(available).toBe(14); // 5+10+2+3-4-1-1
  });

  it('treats missing components as zero', () => {
    expect(computeAvailable({ accrued: 12 })).toBe(12);
  });

  it('can go negative when more is taken than granted', () => {
    expect(computeAvailable({ openingBalance: 1, takenDays: 3 })).toBe(-2);
  });

  it('rounds to two decimals', () => {
    expect(computeAvailable({ accrued: 5, takenDays: 1.333333 })).toBe(3.67);
  });
});
