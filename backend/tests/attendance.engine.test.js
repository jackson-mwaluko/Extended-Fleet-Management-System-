import { describe, it, expect } from 'vitest';
import { computeAttendance, payrollFields, hhmmToMin, nightMinutes, overlapMinutes } from '../src/services/attendance/attendanceCalc.service.js';

const P = {
  graceInMinutes: 10, graceOutMinutes: 10, minHoursHalfDay: 4, overtimeThresholdDailyHours: 8,
  roundingMinutes: 0, nightStartMin: hhmmToMin('22:00'), nightEndMin: hhmmToMin('06:00'),
};
// A standard 08:00–17:00 day shift with a 60-minute break (8 scheduled hours).
const DAY = { shiftStartMin: 480, shiftEndMin: 1020, scheduledBreakMin: 60, dayType: 'WORKING', policy: P };

describe('time helpers', () => {
  it('parses HH:MM to minutes', () => { expect(hhmmToMin('22:00')).toBe(1320); expect(hhmmToMin('06:30')).toBe(390); expect(hhmmToMin(null)).toBeNull(); });
  it('computes interval overlap', () => { expect(overlapMinutes(0, 100, 50, 200)).toBe(50); expect(overlapMinutes(0, 40, 50, 90)).toBe(0); });
});

describe('overnight / night shift', () => {
  it('handles a 22:00→06:00 shift crossing midnight', () => {
    // clock-in 21:55 (1315), clock-out 06:10 next day (1810), no break
    const r = computeAttendance({ shiftStartMin: 1320, shiftEndMin: 1800, scheduledBreakMin: 0, clockInMin: 1315, clockOutMin: 1810, dayType: 'WORKING', policy: P });
    expect(r.status).toBe('PRESENT');
    expect(r.workedHours).toBeCloseTo(8.25, 2);
    expect(r.nightHours).toBeCloseTo(8, 2); // the full 22:00–06:00 window
  });
  it('counts only the night portion of a mixed shift', () => {
    // 18:00 (1080) → 00:00 (1440): night window from 22:00 = 2h
    expect(nightMinutes(1080, 1440, 1320, 360)).toBe(120);
  });
});

describe('missing punches', () => {
  it('flags a missing clock-out without fabricating worked hours', () => {
    const r = computeAttendance({ ...DAY, clockInMin: 485, clockOutMin: null });
    expect(r.missingPunch).toBe(true);
    expect(r.workedHours).toBe(0);
  });
});

describe('public holiday', () => {
  it('does not mark absent on a holiday with no work', () => {
    const r = computeAttendance({ dayType: 'HOLIDAY', policy: P });
    expect(r.status).toBe('HOLIDAY');
    expect(r.absenceHours).toBe(0);
  });
  it('books holiday work as holiday overtime', () => {
    const r = computeAttendance({ clockInMin: 540, clockOutMin: 840, dayType: 'HOLIDAY', policy: P }); // 5h
    expect(r.holidayOvertimeHours).toBeCloseTo(5, 2);
    expect(r.status).toBe('HOLIDAY');
  });
});

describe('approved leave', () => {
  it('shows the leave status and no absence', () => {
    const r = computeAttendance({ ...DAY, leaveStatus: 'ON_LEAVE' });
    expect(r.status).toBe('ON_LEAVE');
    expect(r.absenceHours).toBe(0);
  });
  it('maps sick leave', () => {
    const r = computeAttendance({ ...DAY, leaveStatus: 'SICK' });
    expect(r.status).toBe('SICK');
  });
});

describe('overtime calculations', () => {
  it('computes normal overtime beyond the daily threshold', () => {
    const r = computeAttendance({ ...DAY, clockInMin: 480, clockOutMin: 1200 }); // 11h worked
    expect(r.workedHours).toBeCloseTo(11, 2);
    expect(r.overtimeHours).toBeCloseTo(3, 2);
  });
  it('books all weekend work as weekend overtime', () => {
    const r = computeAttendance({ clockInMin: 600, clockOutMin: 960, dayType: 'WEEKEND', policy: P }); // 6h
    expect(r.weekendOvertimeHours).toBeCloseTo(6, 2);
    expect(r.status).toBe('WEEKEND');
  });
});

describe('lateness / early departure / half-day / absence', () => {
  it('detects lateness beyond grace', () => {
    const r = computeAttendance({ ...DAY, clockInMin: 520, clockOutMin: 1020 }); // 08:40 in
    expect(r.status).toBe('LATE');
    expect(r.lateMinutes).toBe(30);
  });
  it('detects early departure', () => {
    const r = computeAttendance({ ...DAY, scheduledBreakMin: 0, clockInMin: 480, clockOutMin: 900 }); // out 15:00
    expect(r.earlyDepartureMinutes).toBe(110);
  });
  it('marks a short day as half-day with partial absence', () => {
    const r = computeAttendance({ ...DAY, scheduledBreakMin: 0, clockInMin: 480, clockOutMin: 600 }); // 2h
    expect(r.status).toBe('HALF_DAY');
    expect(r.absenceHours).toBeCloseTo(7, 2);
  });
  it('marks a scheduled working day with no punches as absent', () => {
    const r = computeAttendance({ ...DAY });
    expect(r.status).toBe('ABSENT');
    expect(r.absenceHours).toBeCloseTo(8, 2);
  });
});

describe('payroll fields', () => {
  it('derives payable regular hours, unpaid absence and late-deduction minutes', () => {
    const computed = computeAttendance({ ...DAY, clockInMin: 520, clockOutMin: 1080 }); // late, 60-min break, 8.33h worked
    const pay = payrollFields(computed, { lateDeductionPerMinute: 100 });
    expect(pay.payableRegularHours).toBeCloseTo(8, 2); // capped at scheduled
    expect(pay.lateDeductionMinutes).toBe(30);
    expect(pay.lateDeductionAmount).toBeCloseTo(3000, 2);
  });
  it('reports unpaid absence for a half day', () => {
    const computed = computeAttendance({ ...DAY, scheduledBreakMin: 0, clockInMin: 480, clockOutMin: 600 });
    const pay = payrollFields(computed);
    expect(pay.unpaidAbsenceHours).toBeCloseTo(7, 2);
  });
});
