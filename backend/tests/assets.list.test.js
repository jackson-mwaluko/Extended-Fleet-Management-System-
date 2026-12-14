import { describe, it, expect, vi, beforeEach } from 'vitest';

const prisma = vi.hoisted(() => ({
  asset: {
    findMany: vi.fn(async () => [{ id: 'a1' }]),
    count: vi.fn(async () => 1),
    groupBy: vi.fn(async () => [{ status: 'ASSIGNED', _count: { _all: 7 } }, { status: 'IN_STOCK', _count: { _all: 4 } }]),
  },
}));
vi.mock('../src/config/prisma.js', () => ({ default: prisma }));
vi.mock('../src/services/storage.service.js', () => ({ storeFile: vi.fn(), deleteFile: vi.fn(), keyFromUrl: vi.fn() }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
const SCOPE = { OR: [{ allCompanies: true }, { companyId: null }, { companyId: { in: ['c1'] } }] };
vi.mock('../src/utils/companyScope.js', () => ({ companyScopeWhere: vi.fn(), publishableScopeWhere: vi.fn(async () => SCOPE) }));

const { listAssets } = await import('../src/controllers/assetController.js');

const run = async (query, role = 'ICT_TECHNICIAN') => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let error = null;
  await listAssets({ user: { id: 'u1', role }, query, params: {}, headers: {} }, res, (e) => { error = e; });
  if (error) throw error;
  return res.body;
};

beforeEach(() => vi.clearAllMocks());

describe('asset list', () => {
  it('filters by several types and gives staff counts by status for the other filters', async () => {
    const body = await run({ type: 'ROUTER,SWITCH', status: 'ASSIGNED' });
    const where = prisma.asset.findMany.mock.calls[0][0].where;
    expect(where.type).toEqual({ in: ['ROUTER', 'SWITCH'] });
    expect(where.status).toBe('ASSIGNED');
    // The status counts ignore the status filter, so every tile keeps its number.
    const groupWhere = prisma.asset.groupBy.mock.calls[0][0].where;
    expect(groupWhere.status).toBeUndefined();
    expect(groupWhere.type).toEqual({ in: ['ROUTER', 'SWITCH'] });
    expect(body.meta.byStatus).toEqual({ ASSIGNED: 7, IN_STOCK: 4 });
  });

  it('one type stays a plain filter', async () => {
    await run({ type: 'LAPTOP' });
    expect(prisma.asset.findMany.mock.calls[0][0].where.type).toBe('LAPTOP');
  });

  it('a search keeps the company scope', async () => {
    await run({ search: 'dell' });
    const where = prisma.asset.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual(SCOPE.OR);
    expect(where.AND[0].OR.some((c) => c.name?.contains === 'dell')).toBe(true);
  });

  it('non-staff see only free assets and get no status counts', async () => {
    const body = await run({ status: 'ASSIGNED' }, 'EMPLOYEE');
    expect(prisma.asset.findMany.mock.calls[0][0].where.status).toBe('IN_STOCK');
    expect(prisma.asset.groupBy).not.toHaveBeenCalled();
    expect(body.meta.byStatus).toBeUndefined();
  });
});
