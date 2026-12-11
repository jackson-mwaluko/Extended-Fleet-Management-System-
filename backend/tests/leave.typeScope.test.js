import { describe, it, expect, vi } from 'vitest';

const prisma = vi.hoisted(() => ({
  employee: { findFirst: vi.fn(async () => ({ companyId: 'c-mwb' })) },
  leaveType: { findMany: vi.fn(async () => [{ id: 't1', name: 'Annual' }]) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: prisma }));
vi.mock('../src/utils/leaveScope.js', () => ({ leaveCompanyScopeWhere: vi.fn(async () => ({ companyId: { in: ['__none__'] } })) }));
vi.mock('../src/controllers/hrOrgController.js', () => ({ hrCrud: () => ({ list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }) }));

const { leaveTypes, leaveTypeScope } = await import('../src/controllers/leaveConfigController.js');

describe('leave types for an employee', () => {
  it('include their own company and shared types even when their login has no company', async () => {
    const scope = await leaveTypeScope({ id: 'u-driver' }, null);
    expect(scope).toEqual({ OR: [{ companyId: { in: ['__none__'] } }, { companyId: null }, { companyId: 'c-mwb' }] });
    const res = { json: vi.fn() };
    await leaveTypes.list({ user: { id: 'u-driver' }, query: {} }, res, (e) => { throw e; });
    expect(prisma.leaveType.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { AND: [scope, { deletedAt: null }] } }));
    expect(res.json).toHaveBeenCalledWith({ success: true, data: [{ id: 't1', name: 'Annual' }] });
  });
});
