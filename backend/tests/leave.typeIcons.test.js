// Leave type icons: kept per company in the Setting table.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    setting: { findUnique: vi.fn(), upsert: vi.fn() },
    leaveType: { findUnique: vi.fn() },
  },
}));
vi.mock('../src/utils/companyScope.js', () => ({ canAccessCompany: vi.fn(async (_u, id) => id === 'c1') }));

import prisma from '../src/config/prisma.js';
import { getTypeIcons, setTypeIcon } from '../src/controllers/leaveConfigController.js';

const call = async (handler, req) => {
  let body; let error;
  await handler({ user: { id: 'u1', companyId: 'c1' }, actingCompanyId: null, ...req }, { json: (b) => { body = b; } }, (e) => { error = e; });
  return { body, error };
};

beforeEach(() => {
  vi.clearAllMocks();
  prisma.setting.findUnique.mockResolvedValue({ value: '{"t1":"medical"}' });
  prisma.leaveType.findUnique.mockImplementation(async ({ where }) => ({ t1: { id: 't1', companyId: 'c1' }, t2: { id: 't2', companyId: 'c2' } }[where.id] || null));
});

describe('leave type icons', () => {
  it('reads the company map', async () => {
    const { body } = await call(getTypeIcons, {});
    expect(prisma.setting.findUnique).toHaveBeenCalledWith({ where: { key: 'leave.typeIcons.c1' } });
    expect(body.data).toEqual({ t1: 'medical' });
  });

  it('sets and clears one type\'s icon', async () => {
    const set = await call(setTypeIcon, { body: { leaveTypeId: 't1', icon: 'heart' } });
    expect(set.body.data).toEqual({ t1: 'heart' });
    expect(prisma.setting.upsert.mock.calls[0][0].update).toEqual({ value: '{"t1":"heart"}' });
    const cleared = await call(setTypeIcon, { body: { leaveTypeId: 't1', icon: null } });
    expect(cleared.body.data).toEqual({});
  });

  it('refuses unknown icons and other companies\' types', async () => {
    expect((await call(setTypeIcon, { body: { leaveTypeId: 't1', icon: 'rocket' } })).error.message).toBe('Unknown icon');
    expect((await call(setTypeIcon, { body: { leaveTypeId: 't2', icon: 'heart' } })).error.message).toBe('Leave type not found');
    expect(prisma.setting.upsert).not.toHaveBeenCalled();
  });
});
