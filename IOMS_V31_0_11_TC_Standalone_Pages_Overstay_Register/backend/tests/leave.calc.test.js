import { describe, it, expect, vi } from 'vitest';

// Service imports pull in the prisma singleton at module load; mock it so these
// stay pure (the functions under test don't touch the DB).
vi.mock('../src/config/prisma.js', () => ({ default: {} }));

import { computeLeaveDays } from '../src/services/leaveCalc.service.js';

// Reference week: 2026-01-05 is a Monday.
const MON = '2026-01-05';
const FRI = '2026-01-09';
const SAT = '2026-01-10';
const nextMON = '2026-01-12';

describe('computeLeaveDays — working-day calculation', () => {
  it('counts a full Mon–Fri week as 5 days', () => {
    const { totalDays } = computeLeaveDays({ start: MON, end: FRI });
    expect(totalDays).toBe(5);
  });

  it('excludes weekends across a Fri–Mon span (counts 2)', () => {
    const { totalDays, days } = computeLeaveDays({ start: FRI, end: nextMON });
    expect(totalDays).toBe(2);
    const sat = days.find((d) => d.date.toISOString().slice(0, 10) === SAT);
    expect(sat.counted).toBe(false);
  });

  it('includes weekends when the policy says so', () => {
    const { totalDays } = computeLeaveDays({ start: FRI, end: nextMON, includeWeekends: true });
    expect(totalDays).toBe(4); // Fri, Sat, Sun, Mon
  });

  it('excludes a public holiday mid-week (counts 4)', () => {
    const holidays = new Map([['2026-01-07', 'Mid-week Holiday']]);
    const { totalDays, days } = computeLeaveDays({ start: MON, end: FRI, holidays });
    expect(totalDays).toBe(4);
    expect(days.find((d) => d.isHoliday).holidayName).toBe('Mid-week Holiday');
  });

  it('counts the holiday when the policy includes public holidays', () => {
    const holidays = new Map([['2026-01-07', 'Mid-week Holiday']]);
    const { totalDays } = computeLeaveDays({ start: MON, end: FRI, holidays, includePublicHolidays: true });
    expect(totalDays).toBe(5);
  });
});

describe('computeLeaveDays — half days', () => {
  it('treats a single first-half day as 0.5', () => {
    const { totalDays } = computeLeaveDays({ start: MON, end: MON, startPeriod: 'FIRST_HALF' });
    expect(totalDays).toBe(0.5);
  });

  it('applies a half day only to the first day of a multi-day request', () => {
    const { totalDays, days } = computeLeaveDays({ start: MON, end: FRI, startPeriod: 'SECOND_HALF' });
    expect(totalDays).toBe(4.5);
    expect(days[0].dayValue).toBe(0.5);
    expect(days[1].dayValue).toBe(1);
  });
});
