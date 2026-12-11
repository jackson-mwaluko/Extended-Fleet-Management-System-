// HR dashboard: headcount vs last month, today, leave by type, departments, events, payroll.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  return {
    default: {
      employee: { findMany: fn(), groupBy: fn() },
      onboardingWorkflow: { count: fn() },
      offboardingWorkflow: { count: fn() },
      driverProfile: { count: fn() },
      leaveRequest: { count: fn(), findMany: fn() },
      attendanceRecord: { groupBy: fn() },
      holiday: { findMany: fn() },
      payrollRun: { findMany: fn() },
      payrollPeriod: { findMany: fn() },
    },
  };
});
vi.mock('../src/utils/hrScope.js', () => ({ employeeScopeWhere: vi.fn(async () => ({})), hrCompanyScopeWhere: vi.fn(async () => ({})) }));
const access = vi.hoisted(() => ({ ids: 'ALL' }));
vi.mock('../src/utils/payrollAccess.js', () => ({ accessiblePayrollCompanyIds: vi.fn(async () => access.ids), payrollScopeWhere: vi.fn(async () => ({})) }));
vi.mock('../src/services/payroll/names.service.js', () => ({
  namesFor: vi.fn(async (ids) => new Map(ids.map((id, i) => [id, { accountName: 'X', same: i !== 0, accepted: false }]))),
  needsReview: (n) => Boolean(n && n.accountName && !n.same && !n.accepted),
}));

import prisma from '../src/config/prisma.js';
import { buildHrDashboard, payrollStage, employedOn, topWithOther, eatDay } from '../src/services/hr/dashboard.service.js';

const NOW = new Date('2026-12-10T07:00:00Z');
const emp = (id, o = {}) => ({ id, status: 'ACTIVE', staffType: 'STAFF', employmentStartDate: new Date('2025-01-01'), createdAt: new Date('2025-01-01'), terminationDate: null, departmentId: 'd1', department: { name: 'Administration' }, ...o });

function seed() {
  prisma.employee.findMany.mockResolvedValue([
    emp('e1', { staffType: 'DRIVER', departmentId: 'd2', department: { name: 'Fleet Operations' } }),
    emp('e2', { staffType: 'DRIVER', departmentId: 'd2', department: { name: 'Fleet Operations' } }),
    emp('e3'),
    emp('e4', { employmentStartDate: new Date('2026-12-03') }), // joined this month
    emp('e5', { status: 'TERMINATED', terminationDate: new Date('2026-12-05') }), // left this month
  ]);
  prisma.employee.groupBy.mockResolvedValue([{ status: 'ACTIVE', _count: { _all: 4 } }]);
  prisma.onboardingWorkflow.count.mockResolvedValue(1);
  prisma.offboardingWorkflow.count.mockResolvedValue(0);
  prisma.driverProfile.count.mockResolvedValue(2);
  prisma.leaveRequest.count.mockResolvedValue(3);
  prisma.attendanceRecord.groupBy.mockResolvedValue([{ status: 'PRESENT', _count: { _all: 2 } }, { status: 'LATE', _count: { _all: 1 } }]);
  prisma.leaveRequest.findMany.mockImplementation(async ({ where }) => {
    const w = Object.assign({}, ...where.AND);
    if (w.endDate && w.status.in.includes('APPROVED') && !w.status.in.includes('SUBMITTED')) return [{ employeeId: 'e4' }]; // on leave today
    if (w.endDate) return [
      { leaveTypeId: 'al', leaveType: { name: 'Annual Leave', colorHex: '#2563eb' } },
      { leaveTypeId: 'al', leaveType: { name: 'Annual Leave', colorHex: '#2563eb' } },
      { leaveTypeId: 'sl', leaveType: { name: 'Sick Leave' } },
      { leaveTypeId: 'ml', leaveType: { name: 'Maternity Leave' } },
      { leaveTypeId: 'cl', leaveType: { name: 'Compassionate' } },
    ];
    return [{ id: 'lr1', startDate: new Date('2026-12-15'), employee: { firstName: 'Sample', lastName: 'Driver' } }];
  });
  prisma.holiday.findMany.mockResolvedValue([{ id: 'h1', name: 'Christmas', date: new Date('2020-12-25'), isRecurring: true }, { id: 'h2', name: 'Old', date: new Date('2026-01-01'), isRecurring: false }]);
  prisma.payrollRun.findMany.mockResolvedValue([
    { id: 'r3', periodId: 'p12', category: 'STAFF', status: 'PENDING_FINAL_APPROVAL', currency: 'TZS', totalGross: 600, totalNet: 500 },
    { id: 'r2', periodId: 'p12', category: 'DRIVER', status: 'APPROVED', currency: 'TZS', totalGross: 450, totalNet: 400 },
    { id: 'r1', periodId: 'p11', category: 'STAFF', status: 'PAID', currency: 'TZS', totalGross: 1000, totalNet: 800 },
  ]);
  prisma.payrollPeriod.findMany.mockImplementation(async ({ where }) => (where.id
    ? [{ id: 'p12', name: 'December 2026', periodCode: '2026-12' }, { id: 'p11', name: 'November 2026', periodCode: '2026-11' }]
    : [{ id: 'p12', name: 'December 2026', payDate: new Date('2026-12-12') }]));
}

beforeEach(() => { vi.clearAllMocks(); access.ids = 'ALL'; seed(); });

describe('helpers', () => {
  it('maps run statuses to stages', () => {
    expect(payrollStage('CALCULATED')).toBe(0);
    expect(payrollStage('PENDING_HR_REVIEW')).toBe(1);
    expect(payrollStage('PENDING_FINAL_APPROVAL')).toBe(2);
    expect(payrollStage('PAID')).toBe(3);
  });
  it('knows who was employed on a date', () => {
    const first = new Date('2026-12-01');
    expect(employedOn(emp('a'), first)).toBe(true);
    expect(employedOn(emp('a', { employmentStartDate: new Date('2026-12-03') }), first)).toBe(false);
    expect(employedOn(emp('a', { terminationDate: new Date('2026-11-20') }), first)).toBe(false);
    expect(employedOn(emp('a', { status: 'DRAFT' }), first)).toBe(false);
  });
  it('folds the tail into Other', () => {
    expect(topWithOther([{ name: 'a', count: 1 }, { name: 'b', count: 5 }, { name: 'c', count: 2 }], 2)).toEqual([{ name: 'b', count: 5 }, { name: 'c', count: 2 }, { id: null, name: 'Other', count: 1 }]);
  });
  it('uses the East Africa day', () => {
    expect(eatDay(new Date('2026-12-10T22:30:00Z')).toISOString()).toBe('2026-12-11T00:00:00.000Z');
  });
});

describe('HR dashboard', () => {
  it('counts headcount against last month with joiners and leavers', async () => {
    const d = await buildHrDashboard({ id: 'u1' }, null, { now: NOW });
    expect(d.headcount).toEqual({ total: 4, drivers: 2, staff: 2, lastMonth: 4, change: 0, joined: 1, left: 1 });
  });

  it('shows today with percentages of the workforce', async () => {
    const d = await buildHrDashboard({ id: 'u1' }, null, { now: NOW });
    expect(d.today).toMatchObject({ present: 3, absent: 0, onLeave: 1, presentPct: 75, onLeavePct: 25, notRecorded: 0 });
  });

  it('groups leave by type and departments, with the rest as Other', async () => {
    const d = await buildHrDashboard({ id: 'u1' }, null, { now: NOW });
    expect(d.leave.byType.map((t) => [t.name, t.count])).toEqual([['Annual Leave', 2], ['Sick Leave', 1], ['Maternity Leave', 1], ['Other Leave', 1]]);
    expect(d.byDepartment.map((x) => [x.name, x.count])).toEqual([['Fleet Operations', 2], ['Administration', 2]]);
  });

  it('lists upcoming events in date order', async () => {
    const d = await buildHrDashboard({ id: 'u1' }, null, { now: NOW });
    expect(d.events.map((e) => [e.date.toISOString().slice(0, 10), e.kind])).toEqual([['2026-12-12', 'payroll'], ['2026-12-15', 'leave'], ['2026-12-25', 'holiday']]);
    expect(d.events[2].title).toBe('Public holiday – Christmas');
  });

  it('sums the latest payroll month, compares it with last month and finds its stage', async () => {
    const d = await buildHrDashboard({ id: 'u1' }, null, { now: NOW });
    expect(d.payroll.summary).toMatchObject({ periodCode: '2026-12', gross: 1050, previousGross: 1000, change: 5, stage: 2, paid: false });
    expect(d.payroll.awaiting).toBe(1);
    expect(d.payroll.discrepancies).toBe(1);
  });

  it('leaves payroll out for people without payroll access', async () => {
    access.ids = [];
    const d = await buildHrDashboard({ id: 'u1' }, null, { now: NOW });
    expect(d.payroll).toBeNull();
    expect(d.events.some((e) => e.kind === 'payroll')).toBe(false);
    expect(prisma.payrollRun.findMany).not.toHaveBeenCalled();
  });
});
