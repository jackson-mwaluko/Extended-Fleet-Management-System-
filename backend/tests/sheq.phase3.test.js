import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {
  riskAssessment: { findFirst: vi.fn(), findMany: vi.fn() },
  inspection: { findFirst: vi.fn() },
} }));

import prisma from '../src/config/prisma.js';
import { sequenceRaw, thisYear } from './helpers/sheqSequence.js';
import { riskScore, riskRating, assessRisk, tallyInspection, nextAssessmentNumber } from '../src/services/sheq/risk.service.js';

beforeEach(() => vi.clearAllMocks());

describe('risk score = likelihood × impact (§17)', () => {
  it('multiplies', () => {
    expect(riskScore(3, 4)).toBe(12);
    expect(riskScore(1, 1)).toBe(1);
    expect(riskScore(5, 5)).toBe(25);
  });
  it('rejects non-positive / non-integer inputs', () => {
    expect(() => riskScore(0, 3)).toThrow();
    expect(() => riskScore(2.5, 3)).toThrow();
  });
});

describe('rating bands scale with the matrix', () => {
  it('5×5: LOW/MEDIUM/HIGH/EXTREME by quartile of 25', () => {
    expect(riskRating(4, 5)).toBe('LOW');      // ≤6.25
    expect(riskRating(12, 5)).toBe('MEDIUM');  // ≤12.5
    expect(riskRating(18, 5)).toBe('HIGH');    // ≤18.75
    expect(riskRating(25, 5)).toBe('EXTREME');
  });
  it('3×3: quartiles of 9', () => {
    expect(riskRating(2, 3)).toBe('LOW');      // ≤2.25
    expect(riskRating(4, 3)).toBe('MEDIUM');   // ≤4.5
    expect(riskRating(6, 3)).toBe('HIGH');     // ≤6.75
    expect(riskRating(9, 3)).toBe('EXTREME');
  });
});

describe('assessRisk guards matrix size', () => {
  it('computes score + rating together', () => {
    expect(assessRisk(4, 4, 5)).toEqual({ score: 16, rating: 'HIGH' });
  });
  it('rejects an invalid matrix or out-of-range inputs', () => {
    expect(() => assessRisk(3, 3, 4)).toThrow();
    expect(() => assessRisk(4, 4, 3)).toThrow(); // exceeds 3×3
  });
});

describe('inspection tally (§19)', () => {
  it('scores % pass of applicable (non-NA) items', () => {
    const t = tallyInspection([
      { result: 'PASS' }, { result: 'PASS' }, { result: 'FAIL' }, { result: 'NOT_APPLICABLE' },
    ]);
    expect(t).toEqual({ passCount: 2, failCount: 1, naCount: 1, score: 67 });
  });
  it('score is null when nothing is applicable', () => {
    expect(tallyInspection([{ result: 'NOT_APPLICABLE' }]).score).toBeNull();
  });
});

describe('numbering', () => {
  it('assessment number starts at 000001', async () => {
    prisma.$queryRaw = sequenceRaw();
    prisma.riskAssessment.findMany.mockResolvedValue([]);
    expect(await nextAssessmentNumber()).toBe(`RA-${thisYear()}-000001`);
  });
});
