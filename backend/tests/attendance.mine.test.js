import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    employee: { findFirst: vi.fn() },
    attendanceRecord: { findUnique: vi.fn(), findMany: vi.fn() },
    attendanceCorrectionRequest: { findMany: vi.fn() },
    workCalendar: { findFirst: vi.fn() },
    holiday: { findMany: vi.fn() },
  },
}));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/attendance/attendance.service.js', () => ({
  computeAndUpsert: vi.fn(), startOfDay: (d) => { const x = new Date(d); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate())); },
  resolveShift: vi.fn(async () => null),
}));
vi.mock('../src/services/attendance/correction.service.js', () => ({ createCorrection: vi.fn(async () => ({ id: 'cr1' })), decideCorrection: vi.fn() }));
vi.mock('../src/services/attendance/payrollSync.service.js', () => ({ syncAttendanceToPayroll: vi.fn(), buildTimesheet: vi.fn() }));

import prisma from '../src/config/prisma.js';
import * as corr from '../src/services/attendance/correction.service.js';
import { resolveShift } from '../src/services/attendance/attendance.service.js';
import { workingDaysInMonth, monthRange, mySummary, myCorrections, createCorrection } from '../src/controllers/attendance/attendanceController.js';

const call = (handler, req) => new Promise((resolve) => {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ body: b }); return this; } };
  handler({ user: { id: 'u1', role: 'EMPLOYEE' }, params: {}, body: {}, query: {}, ...req }, res, (err) => resolve({ err }));
});

beforeEach(() => {
  vi.clearAllMocks();
  prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1', userId: 'u1', firstName: 'Test', lastName: 'Person' });
  prisma.holiday.findMany.mockResolvedValue([]);
  prisma.workCalendar.findFirst.mockResolvedValue(null);
});

describe('working days in a month', () => {
  it('counts Monday to Friday and leaves out public holidays', () => {
    expect(workingDaysInMonth('2026-12')).toBe(23);
    expect(workingDaysInMonth('2026-12', [1, 2, 3, 4, 5], [{ date: '2019-12-25', isRecurring: true }, { date: '2026-12-26', isRecurring: false }])).toBe(22);
    expect(workingDaysInMonth('2026-12', [1, 2, 3, 4, 5, 6])).toBe(27);
  });

  it('falls back to this month in East Africa for a bad month', () => {
    expect(monthRange('nope', new Date('2026-11-30T22:00:00Z')).month).toBe('2026-12');
  });

  it('uses the employee schedule when there is one', async () => {
    resolveShift.mockResolvedValueOnce({ schedule: { workDays: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, isWorking: true })).concat([{ weekday: 7, isWorking: false }]) } });
    const { body } = await call(mySummary, { query: { month: '2026-12' } });
    expect(body.data).toEqual({ month: '2026-12', workingDays: 27 });
  });
});

describe('my correction requests', () => {
  it('lists only my own requests', async () => {
    prisma.attendanceCorrectionRequest.findMany.mockResolvedValue([{ id: 'cr1' }]);
    const { body } = await call(myCorrections, {});
    expect(body.data).toEqual([{ id: 'cr1' }]);
    expect(prisma.attendanceCorrectionRequest.findMany.mock.calls[0][0].where).toEqual({ employeeId: 'e1' });
  });

  it('refuses a correction on someone else’s day', async () => {
    prisma.attendanceRecord.findUnique.mockResolvedValue({ employeeId: 'e2' });
    const { err } = await call(createCorrection, { params: { id: 'rec9' }, body: { reason: 'Forgot to clock out' } });
    expect(err.statusCode || err.status).toBe(403);
    expect(corr.createCorrection).not.toHaveBeenCalled();
  });

  it('accepts a correction on my own day, and asks for a reason', async () => {
    prisma.attendanceRecord.findUnique.mockResolvedValue({ employeeId: 'e1' });
    expect((await call(createCorrection, { params: { id: 'rec1' }, body: {} })).err.message).toMatch(/reason/);
    const { body } = await call(createCorrection, { params: { id: 'rec1' }, body: { reason: 'Forgot to clock out' } });
    expect(body.data).toEqual({ id: 'cr1' });
  });
});
