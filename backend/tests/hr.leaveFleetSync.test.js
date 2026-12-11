import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const db = {
    leaveRequest: { findMany: vi.fn() },
    driverProfile: { findMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
    driverStatusHistory: { findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    employee: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    setting: { findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  };
  db.$transaction = vi.fn(async (fn) => fn(db));
  return { default: db };
});
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => ({ id: 'n1' })) }));
vi.mock('../src/config/logger.js', () => ({ default: { error: vi.fn(), info: vi.fn() } }));

import prisma from '../src/config/prisma.js';
import { notify } from '../src/services/notification.service.js';
import { syncDriverLeave, syncEmployeeLeaveStatus, leaveEventId, LEAVE_STATUS_KEY } from '../src/services/hr/leaveFleetSync.service.js';

const now = new Date('2026-12-09T10:00:00Z');
const leave = (over = {}) => ({
  id: 'L1', number: 'LV-0001', companyId: 'c1', employeeId: 'e1',
  startDate: new Date('2026-12-08'), endDate: new Date('2026-12-12'),
  leaveType: { name: 'Annual' }, employee: { firstName: 'Juma', lastName: 'Ali', companyId: 'c1' }, ...over,
});
let marks = [];
const driver = (over = {}) => ({ id: 'dp1', companyId: 'c1', employeeId: 'e1', opStatus: 'AVAILABLE', assignedCoordinatorId: 'tc1', operationalName: null, driverCode: 'DRV-0001', ...over });

beforeEach(() => {
  vi.clearAllMocks();
  // Module switches for the HR check; leave-status marks (hr.leaveStatus.*) from `marks`.
  marks = [];
  prisma.setting.findMany.mockImplementation(async ({ where } = {}) => {
    const k = where?.key;
    if (typeof k === 'string' || k?.startsWith === LEAVE_STATUS_KEY) return marks.filter((m) => (typeof k === 'string' ? m.key === k : true));
    return [{ key: 'company.c1.module.hr.enabled', value: 'true' }];
  });
  prisma.employee.findMany.mockResolvedValue([]);
  prisma.employee.updateMany.mockResolvedValue({ count: 1 });
  prisma.employee.findUnique.mockResolvedValue({ userId: 'tc-user' });
  prisma.driverStatusHistory.updateMany.mockResolvedValue({ count: 1 });
  prisma.driverProfile.updateMany.mockResolvedValue({ count: 1 });
  // Default: nothing open to end, no leave to start.
  prisma.driverStatusHistory.findMany.mockResolvedValue([]);
  prisma.leaveRequest.findMany.mockResolvedValue([]);
  prisma.driverProfile.findMany.mockResolvedValue([]);
});

/** First findMany on history is the "open rows to end" query; the second is "already applied". */
const historyCalls = (open, applied) => prisma.driverStatusHistory.findMany.mockResolvedValueOnce(open).mockResolvedValueOnce(applied);

describe('approved leave starts', () => {
  it('sets an available driver ON_LEAVE with an HR-locked, idempotent status row and tells the TC', async () => {
    historyCalls([], []);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([leave()]);
    prisma.driverProfile.findMany.mockResolvedValue([driver()]);

    const r = await syncDriverLeave({ now });

    expect(r).toMatchObject({ started: 1, deferred: 0, ended: 0 });
    expect(prisma.driverProfile.updateMany).toHaveBeenCalledWith({ where: { id: 'dp1', opStatus: 'AVAILABLE' }, data: { opStatus: 'ON_LEAVE' } });
    const row = prisma.driverStatusHistory.create.mock.calls[0][0].data;
    expect(row).toMatchObject({ newStatus: 'ON_LEAVE', previousStatus: 'AVAILABLE', source: 'HR', hrLocked: true, hrEventId: leaveEventId('L1') });
    expect(row.effectiveTo).toEqual(new Date('2026-12-13')); // the close of the last leave day
    expect(row.reason).toContain('LV-0001 (Annual) until 12/12/2026');
    expect(notify.mock.calls[0][0]).toMatchObject({ userId: 'tc-user', title: 'Juma Ali is on leave until 12/12/2026' });
  });

  it('does nothing when the leave was already applied', async () => {
    historyCalls([], [{ hrEventId: leaveEventId('L1') }]);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([leave()]);
    prisma.driverProfile.findMany.mockResolvedValue([driver()]);
    expect((await syncDriverLeave({ now })).started).toBe(0);
    expect(prisma.driverStatusHistory.create).not.toHaveBeenCalled();
  });

  it('never takes a driver off a running trip: defers and warns the TC once a day', async () => {
    historyCalls([], []);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([leave()]);
    prisma.driverProfile.findMany.mockResolvedValue([driver({ opStatus: 'ON_TRIP' })]);
    const r = await syncDriverLeave({ now });
    expect(r).toMatchObject({ started: 0, deferred: 1 });
    expect(prisma.driverProfile.updateMany).not.toHaveBeenCalled();
    expect(notify.mock.calls[0][0]).toMatchObject({ title: "Juma Ali's leave has started — still on a trip" });
    expect(notify.mock.calls[0][0].onceSince).toBeInstanceOf(Date);
  });

  it('leaves a stronger restriction (suspension) in place', async () => {
    historyCalls([], []);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([leave()]);
    prisma.driverProfile.findMany.mockResolvedValue([driver({ opStatus: 'SUSPENDED' })]);
    expect((await syncDriverLeave({ now })).started).toBe(0);
    expect(prisma.driverProfile.updateMany).not.toHaveBeenCalled();
  });

  it('ignores leave that already finished and companies without the HR module', async () => {
    historyCalls([], []);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([
      leave({ id: 'L2', endDate: new Date('2026-12-08') }), // last day was yesterday
      leave({ id: 'L3', companyId: 'c2', employee: { companyId: 'c2' } }), // HR off for c2
    ]);
    expect((await syncDriverLeave({ now })).started).toBe(0);
    expect(prisma.driverProfile.findMany).not.toHaveBeenCalled();
  });

  it('does not start anything while HR is off everywhere', async () => {
    prisma.setting.findMany.mockResolvedValue([]);
    await syncDriverLeave({ now });
    expect(prisma.leaveRequest.findMany).not.toHaveBeenCalled();
  });

  it('treats a concurrent run that applied it first as done', async () => {
    historyCalls([], []);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([leave()]);
    prisma.driverProfile.findMany.mockResolvedValue([driver()]);
    prisma.driverStatusHistory.create.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));
    expect((await syncDriverLeave({ now })).started).toBe(0);
  });
});

describe('leave ends', () => {
  const openRow = { id: 'h1', companyId: 'c1', driverId: 'dp1', hrEventId: leaveEventId('L1') };

  it.each([
    ['cancelled', { status: 'CANCELLED', endDate: new Date('2026-12-12') }, 'leave LV-0001 cancelled'],
    ['recalled', { status: 'RECALLED', endDate: new Date('2026-12-12') }, 'recalled from leave LV-0001'],
    ['finished', { status: 'APPROVED', endDate: new Date('2026-12-08') }, 'leave LV-0001 ended on 08/12/2026'],
  ])('returns the driver to Available when leave is %s', async (_label, state, why) => {
    prisma.driverStatusHistory.findMany.mockResolvedValueOnce([openRow]);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([{ id: 'L1', number: 'LV-0001', ...state }]);
    prisma.driverProfile.findUnique.mockResolvedValue(driver({ opStatus: 'AVAILABLE' }));
    prisma.setting.findMany.mockResolvedValue([]); // start phase off — isolate the end phase

    const r = await syncDriverLeave({ now });

    expect(r.ended).toBe(1);
    expect(prisma.driverStatusHistory.updateMany).toHaveBeenCalledWith({ where: { id: 'h1', resolvedAt: null }, data: { resolvedAt: now, effectiveTo: now } });
    expect(prisma.driverProfile.updateMany).toHaveBeenCalledWith({ where: { id: 'dp1', opStatus: 'ON_LEAVE' }, data: { opStatus: 'AVAILABLE' } });
    expect(prisma.driverStatusHistory.create.mock.calls[0][0].data).toMatchObject({ actionType: 'REINSTATEMENT', newStatus: 'AVAILABLE', reason: `Back from leave: ${why}` });
    expect(notify.mock.calls[0][0].title).toBe('DRV-0001 is available again');
  });

  it('keeps a driver on leave while approved leave is still running', async () => {
    prisma.driverStatusHistory.findMany.mockResolvedValueOnce([openRow]);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([{ id: 'L1', number: 'LV-0001', status: 'APPROVED', endDate: new Date('2026-12-12') }]);
    prisma.setting.findMany.mockResolvedValue([]);
    expect((await syncDriverLeave({ now })).ended).toBe(0);
    expect(prisma.driverStatusHistory.updateMany).not.toHaveBeenCalled();
  });

  it('closes the row but does not reset a driver whose status changed meanwhile', async () => {
    prisma.driverStatusHistory.findMany.mockResolvedValueOnce([openRow]);
    prisma.leaveRequest.findMany.mockResolvedValueOnce([{ id: 'L1', number: 'LV-0001', status: 'CANCELLED', endDate: new Date('2026-12-12') }]);
    prisma.driverProfile.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.setting.findMany.mockResolvedValue([]);
    expect((await syncDriverLeave({ now })).ended).toBe(0);
    expect(prisma.driverStatusHistory.updateMany).toHaveBeenCalled();
    expect(prisma.driverStatusHistory.create).not.toHaveBeenCalled();
  });
});

describe('approved leave → HR employee status', () => {
  const running = { id: 'L1', companyId: 'c1', employeeId: 'e1', endDate: new Date('2026-12-12') };

  it('shows an active employee ON_LEAVE in HR and remembers what they were', async () => {
    prisma.leaveRequest.findMany.mockResolvedValueOnce([running]);
    prisma.employee.findMany.mockResolvedValueOnce([{ id: 'e1', status: 'PROBATION' }]);
    const r = await syncEmployeeLeaveStatus({ now });
    expect(r).toEqual({ onLeave: 1, returned: 0 });
    expect(prisma.employee.updateMany).toHaveBeenCalledWith({ where: { id: 'e1', status: 'PROBATION' }, data: { status: 'ON_LEAVE' } });
    const mark = prisma.setting.create.mock.calls[0][0].data;
    expect(mark.key).toBe(`${LEAVE_STATUS_KEY}e1`);
    expect(JSON.parse(mark.value)).toMatchObject({ previous: 'PROBATION', leaveRequestId: 'L1' });
  });

  it('only moves ACTIVE or PROBATION staff, and does nothing twice', async () => {
    prisma.leaveRequest.findMany.mockResolvedValueOnce([running]);
    marks = [{ key: `${LEAVE_STATUS_KEY}e1`, value: JSON.stringify({ previous: 'ACTIVE' }) }];
    expect(await syncEmployeeLeaveStatus({ now })).toEqual({ onLeave: 0, returned: 0 });
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
    expect(prisma.employee.updateMany).not.toHaveBeenCalled();
  });

  it('puts back the previous status when the leave is over', async () => {
    marks = [{ key: `${LEAVE_STATUS_KEY}e1`, value: JSON.stringify({ previous: 'PROBATION' }) }];
    const r = await syncEmployeeLeaveStatus({ now });
    expect(r).toEqual({ onLeave: 0, returned: 1 });
    expect(prisma.employee.updateMany).toHaveBeenCalledWith({ where: { id: 'e1', status: 'ON_LEAVE' }, data: { status: 'PROBATION' } });
    expect(prisma.setting.deleteMany).toHaveBeenCalledWith({ where: { key: `${LEAVE_STATUS_KEY}e1` } });
  });

  it('leaves a status HR changed during the leave (e.g. suspended) alone', async () => {
    marks = [{ key: `${LEAVE_STATUS_KEY}e1`, value: JSON.stringify({ previous: 'ACTIVE' }) }];
    prisma.employee.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await syncEmployeeLeaveStatus({ now })).returned).toBe(0);
    expect(prisma.setting.deleteMany).toHaveBeenCalled();
  });

  it('runs with every Fleet sync, for the one employee after a decision', async () => {
    prisma.leaveRequest.findUnique = vi.fn(async () => ({ employeeId: 'e1' }));
    await syncDriverLeave({ now, leaveRequestId: 'L1' });
    const hrQuery = prisma.leaveRequest.findMany.mock.calls.at(-1)[0];
    expect(hrQuery.where).toMatchObject({ status: 'APPROVED', employeeId: 'e1' });
    delete prisma.leaveRequest.findUnique;
  });
});
