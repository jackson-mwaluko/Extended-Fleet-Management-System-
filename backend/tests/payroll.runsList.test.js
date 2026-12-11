import { describe, it, expect, vi, beforeEach } from 'vitest';

const prisma = vi.hoisted(() => ({
  payrollRun: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), groupBy: vi.fn() },
  payrollPeriod: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  department: { findMany: vi.fn(async () => []) },
  user: { findMany: vi.fn(async () => []) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: prisma }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/utils/payrollAccess.js', () => ({
  payrollScopeWhere: vi.fn(async () => ({ companyId: 'c1' })),
  canAccessPayrollCompany: vi.fn(async (_u, companyId) => companyId === 'c1'),
  hasPayrollPermission: vi.fn(async () => true),
}));

import { listRuns, listPeriods, cancelRun, setPeriodClosed, coversText } from '../src/controllers/payroll/runController.js';

const run = async (handler, req) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let error = null;
  await handler({ user: { id: 'u1' }, query: {}, params: {}, body: {}, ...req }, res, (e) => { error = e; });
  return { res, error };
};

beforeEach(() => vi.clearAllMocks());

describe('payroll runs list', () => {
  it('says what a run covers', () => {
    expect(coversText({ employeeIds: [] })).toBe('Whole company');
    expect(coversText({ employeeIds: [], category: 'DRIVER' })).toBe('Driver only');
    expect(coversText({ employeeIds: [], departmentId: 'd1' }, 'Workshop')).toBe('Workshop');
    expect(coversText({ employeeIds: ['a', 'b'] })).toBe('2 named employees');
  });

  it('adds the period, what the run covers and who created it', async () => {
    prisma.payrollRun.findMany.mockResolvedValue([
      { id: 'r1', periodId: 'p1', departmentId: 'd1', employeeIds: [], createdById: 'u9', status: 'CALCULATED' },
    ]);
    prisma.payrollPeriod.findMany.mockResolvedValue([{ id: 'p1', name: 'January 2026', periodCode: '2026-01' }]);
    prisma.department.findMany.mockResolvedValue([{ id: 'd1', name: 'Workshop' }]);
    prisma.user.findMany.mockResolvedValue([{ id: 'u9', firstName: 'Pay', lastName: 'Officer' }]);
    const { res } = await run(listRuns, {});
    expect(res.body.data[0]).toMatchObject({ period: { name: 'January 2026' }, covers: 'Workshop', createdByName: 'Pay Officer' });
  });

  it('adds each period\'s live runs and totals', async () => {
    prisma.payrollPeriod.findMany.mockResolvedValue([{ id: 'p1', name: 'Jan' }, { id: 'p2', name: 'Feb' }]);
    prisma.payrollRun.groupBy.mockResolvedValue([{ periodId: 'p1', _count: { _all: 2 }, _sum: { totalGross: '1000', totalNet: '800', employeeCount: 12 } }]);
    const { res } = await run(listPeriods, {});
    expect(res.body.data).toEqual([
      { id: 'p1', name: 'Jan', runCount: 2, employees: 12, totalGross: 1000, totalNet: 800 },
      { id: 'p2', name: 'Feb', runCount: 0, employees: 0, totalGross: 0, totalNet: 0 },
    ]);
    expect(prisma.payrollRun.groupBy.mock.calls[0][0].where.status).toEqual({ notIn: ['CANCELLED', 'REVERSED'] });
  });
});

describe('cancelling a run', () => {
  it('cancels a calculated run with a reason', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', status: 'CALCULATED', notes: null });
    prisma.payrollRun.update.mockImplementation(async ({ data }) => ({ id: 'r1', ...data }));
    const { res, error } = await run(cancelRun, { params: { id: 'r1' }, body: { reason: 'Wrong period' } });
    expect(error).toBeNull();
    expect(res.body.data).toMatchObject({ status: 'CANCELLED', notes: 'Cancelled: Wrong period' });
  });

  it('needs a reason, and never cancels an approved or paid run', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', status: 'DRAFT' });
    expect((await run(cancelRun, { params: { id: 'r1' }, body: {} })).error?.message).toMatch(/reason/);
    for (const status of ['APPROVED', 'LOCKED', 'PAID', 'PENDING_HR_REVIEW']) {
      prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', status });
      expect((await run(cancelRun, { params: { id: 'r1' }, body: { reason: 'x' } })).error?.message).toMatch(/cannot be cancelled/);
    }
    expect(prisma.payrollRun.update).not.toHaveBeenCalled();
  });

  it('refuses another company\'s run', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c2', status: 'DRAFT' });
    expect((await run(cancelRun, { params: { id: 'r1' }, body: { reason: 'x' } })).error?.statusCode).toBe(403);
  });
});

describe('closing a period', () => {
  it('closes and reopens', async () => {
    prisma.payrollPeriod.findUnique.mockResolvedValue({ id: 'p1', companyId: 'c1' });
    prisma.payrollPeriod.update.mockImplementation(async ({ data }) => ({ id: 'p1', ...data }));
    expect((await run(setPeriodClosed, { params: { id: 'p1' }, body: { isClosed: true } })).res.body.data.isClosed).toBe(true);
    expect((await run(setPeriodClosed, { params: { id: 'p1' }, body: { isClosed: 'yes' } })).error?.statusCode).toBe(400);
    prisma.payrollPeriod.findUnique.mockResolvedValue({ id: 'p1', companyId: 'c2' });
    expect((await run(setPeriodClosed, { params: { id: 'p1' }, body: { isClosed: true } })).error?.statusCode).toBe(404);
  });
});
