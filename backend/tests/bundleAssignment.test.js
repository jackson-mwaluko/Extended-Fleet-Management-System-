import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  fleetBundleAssignment: { findMany: vi.fn(), delete: vi.fn(async () => ({})) },
  fleetAccessGrant: { count: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const BUNDLES = { DRIVER_POOL_OFFICER: ['fleet.driver.pool.manage', 'fleet.driver.view'], FLEET_ASSET_OFFICER: ['fleet.vehicle.create', 'fleet.driver.view'] };
vi.mock('../src/services/fleet/roleBundle.service.js', () => ({ effectiveRoleBundle: vi.fn(async (b) => BUNDLES[b] || []) }));

const { heldBundleConflict, permissionsToRevoke, liveAssignments, revokeAssignment } = await import('../src/services/fleet/bundleAssignment.service.js');

describe('one role, once', () => {
  const name = (id) => ({ c1: 'SSN', c2: 'SCG' }[id]);
  it('refuses the same role for the same scope, or one already covered', () => {
    expect(heldBundleConflict([{ companyId: 'c1' }], 'c1', name)).toBe('already has this role for SSN');
    expect(heldBundleConflict([{ companyId: null }], null, name)).toBe('already has this role for every company');
    expect(heldBundleConflict([{ companyId: null }], 'c2', name)).toMatch(/every company, which covers/);
    expect(heldBundleConflict([{ companyId: 'c1' }], null, name)).toMatch(/for SSN\. Revoke that first/);
    expect(heldBundleConflict([{ companyId: 'c1' }], 'c2', name)).toBeNull();
    expect(heldBundleConflict([], null, name)).toBeNull();
  });
});

describe('revoking a role', () => {
  it('keeps permissions another role of theirs still gives', () => {
    expect(permissionsToRevoke(BUNDLES.DRIVER_POOL_OFFICER, [BUNDLES.FLEET_ASSET_OFFICER])).toEqual(['fleet.driver.pool.manage']);
    expect(permissionsToRevoke(BUNDLES.DRIVER_POOL_OFFICER, [])).toEqual(BUNDLES.DRIVER_POOL_OFFICER);
  });

  it('switches off only those grants in that scope and removes the role', async () => {
    db.fleetBundleAssignment.findMany.mockResolvedValueOnce([{ id: 'a2', bundle: 'FLEET_ASSET_OFFICER', companyId: 'c1' }]);
    const result = await revokeAssignment({ id: 'a1', userId: 'u1', bundle: 'DRIVER_POOL_OFFICER', companyId: 'c1' });
    const where = db.fleetAccessGrant.updateMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ userId: 'u1', companyId: 'c1', permission: { in: ['fleet.driver.pool.manage'] }, isActive: true });
    expect(db.fleetBundleAssignment.delete).toHaveBeenCalledWith({ where: { id: 'a1' } });
    expect(result).toEqual({ revoked: 1, kept: 1 });
  });

  it('drops a role whose permissions were all revoked one by one', async () => {
    db.fleetBundleAssignment.delete.mockClear();
    db.fleetBundleAssignment.findMany.mockResolvedValueOnce([
      { id: 'live', userId: 'u1', bundle: 'DRIVER_POOL_OFFICER', companyId: null },
      { id: 'stale', userId: 'u1', bundle: 'FLEET_ASSET_OFFICER', companyId: null },
    ]);
    db.fleetAccessGrant.count.mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    const live = await liveAssignments({ userId: 'u1' });
    expect(live.map((a) => [a.id, a.activeCount, a.permissionCount])).toEqual([['live', 2, 2]]);
    expect(db.fleetBundleAssignment.delete).toHaveBeenCalledWith({ where: { id: 'stale' } });
  });
});
