import { describe, it, expect } from 'vitest';
import { REPAYMENT_TERMS, termLabel, termsUpTo, termOptions, fitTerm } from './repaymentTerms.js';
import { todayEat, isPastDay } from './leaveDates.js';

describe('repayment terms', () => {
  it('offers next payroll, 3/6/9 months and 1–5 years', () => {
    expect(REPAYMENT_TERMS).toEqual([1, 3, 6, 9, 12, 24, 36, 48, 60]);
    expect(termOptions().map((t) => t.label)).toEqual(['Next payroll', '3 months', '6 months', '9 months', '1 year', '2 years', '3 years', '4 years', '5 years']);
  });

  it('respects a ceiling and prefers the server list', () => {
    expect(termsUpTo(9)).toEqual([1, 3, 6, 9]);
    const server = [{ months: 1, label: 'Next payroll' }, { months: 3, label: '3 months' }];
    expect(termOptions(60, server)).toBe(server);
  });

  it('keeps a chosen term only while it is on the list', () => {
    const opts = termOptions(6);
    expect(fitTerm(6, opts)).toBe(6);
    expect(fitTerm(24, opts)).toBe(1);
    expect(termLabel(48)).toBe('4 years');
  });
});

describe('leave dates', () => {
  it('uses the East Africa calendar day and flags past starts', () => {
    const now = new Date('2026-12-09T22:00:00Z'); // 01:00 on the 10th in Dar es Salaam
    expect(todayEat(now)).toBe('2026-12-10');
    expect(isPastDay('2026-12-09', now)).toBe(true);
    expect(isPastDay('2026-12-10', now)).toBe(false);
    expect(isPastDay('', now)).toBe(false);
  });
});
