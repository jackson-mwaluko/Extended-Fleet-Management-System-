import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    employee: { findFirst: vi.fn() },
    leaveType: { findFirst: vi.fn() },
    leaveRequest: { findFirst: vi.fn(), create: vi.fn(), findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));
vi.mock('../src/services/hr/leaveFleetSync.service.js', () => ({ syncDriverLeaveSoon: vi.fn() }));
vi.mock('../src/services/fleet/handover.service.js', () => ({ createLeaveHandoverDraft: vi.fn() }));

import prisma from '../src/config/prisma.js';
import { applyLeave, submitRequest } from '../src/controllers/leaveRequestController.js';

const call = (handler, req) => new Promise((resolve) => {
  const res = { status() { return this; }, json(b) { resolve({ body: b }); return this; } };
  handler({ user: { id: 'u1', role: 'DRIVER' }, params: {}, body: {}, ...req }, res, (err) => resolve({ err }));
});

const day = (offset) => new Date(Date.now() + 3 * 3600000 + offset * 86400000).toISOString().slice(0, 10);

beforeEach(() => {
  vi.clearAllMocks();
  prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1', userId: 'u1' });
});

describe('leave for days that have passed', () => {
  it('is refused when applying, before anything is saved', async () => {
    const { err } = await call(applyLeave, { body: { leaveTypeId: 't1', startDate: day(-1), endDate: day(1) } });
    expect(err?.statusCode || err?.status).toBe(400);
    expect(err.message).toMatch(/already passed/);
    expect(prisma.leaveType.findFirst).not.toHaveBeenCalled();
    expect(prisma.leaveRequest.create).not.toHaveBeenCalled();
  });

  it('lets a request starting today through the date check', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(null); // stops right after the date checks
    const { err } = await call(applyLeave, { body: { leaveTypeId: 't1', startDate: day(0), endDate: day(2) } });
    expect(err.message).toBe('Leave type not found');
  });

  it('will not submit a draft whose first day has gone by', async () => {
    prisma.leaveRequest.findFirst.mockResolvedValue({ id: 'r1', status: 'DRAFT', startDate: new Date(`${day(-2)}T00:00:00Z`), employee: { userId: 'u1' } });
    const { err } = await call(submitRequest, { params: { id: 'r1' } });
    expect(err?.statusCode || err?.status).toBe(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
