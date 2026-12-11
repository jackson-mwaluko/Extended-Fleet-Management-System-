import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));

import { shiftData, scheduleData } from '../src/controllers/attendance/configController.js';

describe('working hours', () => {
  it('keeps only the known fields and works out a night that crosses midnight', () => {
    expect(shiftData({ name: 'Day shift', startTime: '08:00', endTime: '17:00', id: 'x', companyId: 'evil' }))
      .toEqual({ name: 'Day shift', code: 'DAY-SHIFT', startTime: '08:00', endTime: '17:00', breakMinutes: 60, graceInMinutes: 10, graceOutMinutes: 10, crossesMidnight: false });
    expect(shiftData({ name: 'Night', startTime: '22:00', endTime: '06:00' }).crossesMidnight).toBe(true);
  });

  it('refuses bad times and missing names', () => {
    expect(() => shiftData({ name: 'X', startTime: '8am', endTime: '17:00' })).toThrow(/time like 08:00/);
    expect(() => shiftData({ startTime: '08:00', endTime: '17:00' })).toThrow(/name/);
    expect(() => shiftData({ name: 'X', startTime: '08:00', endTime: '17:00', breakMinutes: 500 })).toThrow(/Break/);
  });
});

describe('work week', () => {
  const week = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, isWorking: weekday <= 5, startTime: '08:00', endTime: '17:00', breakMinutes: 60 }));

  it('saves the days and the weekly hours', () => {
    const { data, workDays } = scheduleData({ name: 'Monday to Friday', dailyHours: 8, workDays: week });
    expect(data).toMatchObject({ name: 'Monday to Friday', dailyHours: 8, weeklyHours: 40 });
    expect(workDays.filter((d) => d.isWorking)).toHaveLength(5);
    expect(workDays[6]).toMatchObject({ weekday: 7, isWorking: false, startTime: null, breakMinutes: 0 });
  });

  it('needs at least one working day and no repeated days', () => {
    expect(() => scheduleData({ name: 'None', workDays: week.map((d) => ({ ...d, isWorking: false })) })).toThrow(/at least one/);
    expect(() => scheduleData({ name: 'Twice', workDays: [week[0], week[0]] })).toThrow(/once/);
  });
});
