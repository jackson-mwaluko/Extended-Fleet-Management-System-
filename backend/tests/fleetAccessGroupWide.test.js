import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  fleetAccessGrant: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), upsert: vi.fn() },
  fleetBundleAssignment: { findFirst: vi.fn(), findMany: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), upsert: vi.fn() },
  $transaction: vi.fn(async (work) => work(db)),
  $executeRaw: vi.fn(async () => 0),
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/fleet/roleBundle.service.js', async (orig) => ({ ...(await orig()), effectiveRoleBundle: vi.fn(async () => ['fleet.driver.view', 'fleet.driver.pool.manage']) }));

const { createGrant } = await import('../src/controllers/fleet/accessController.js');
const run = async (body) => {
  let out; let err;
  await createGrant({ body, user: { id: 'admin' }, ip: '1' }, { status: () => ({ json: (b) => { out = b; } }), json: (b) => { out = b; } }, (e) => { err = e; });
  if (err) throw err;
  return out;
};

beforeEach(() => {
  vi.clearAllMocks();
  db.fleetAccessGrant.findFirst.mockResolvedValue(null);
  db.fleetAccessGrant.create.mockImplementation(async ({ data }) => ({ id: data.permission, ...data }));
  db.fleetBundleAssignment.findFirst.mockResolvedValue(null);
});

describe('assigning a special duty for all companies (no company scope)', () => {
  it('creates the grants with no company, without the upsert that rejected a null company', async () => {
    const out = await run({ userId: 'u1', bundle: 'DRIVER_POOL_OFFICER', companyId: '' });
    expect(out.data.map((g) => g.permission)).toEqual(['fleet.driver.view', 'fleet.driver.pool.manage']);
    expect(db.fleetAccessGrant.create.mock.calls[0][0].data.companyId).toBeNull();
    expect(db.fleetAccessGrant.upsert).not.toHaveBeenCalled();
    expect(db.fleetBundleAssignment.create).toHaveBeenCalledWith({ data: { userId: 'u1', companyId: null, bundle: 'DRIVER_POOL_OFFICER', assignedById: 'admin' } });
  });

  it('assigning it again re-activates the existing grants instead of duplicating them', async () => {
    db.fleetAccessGrant.findFirst.mockResolvedValue({ id: 'g1' });
    db.fleetAccessGrant.update.mockResolvedValue({ id: 'g1' });
    db.fleetBundleAssignment.findFirst.mockResolvedValue({ id: 'b1' });
    await run({ userId: 'u1', bundle: 'DRIVER_POOL_OFFICER' });
    expect(db.fleetAccessGrant.create).not.toHaveBeenCalled();
    expect(db.fleetAccessGrant.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'g1' }, data: expect.objectContaining({ isActive: true, effectiveTo: null }) }));
    expect(db.fleetBundleAssignment.update).toHaveBeenCalled();
  });
});
