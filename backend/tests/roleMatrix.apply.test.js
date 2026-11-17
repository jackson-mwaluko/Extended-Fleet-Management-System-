import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  fleetRolePermissionOverride: { findMany: vi.fn(async () => []) },
  user: { findMany: vi.fn(), findUnique: vi.fn() },
  fleetBundleAssignment: { findMany: vi.fn(async () => []) },
  fleetAccessGrant: { updateMany: vi.fn(async () => ({ count: 1 })), findMany: vi.fn(async () => []) },
}));
const grants = vi.hoisted(() => ({ upsertFleetGrant: vi.fn(async () => ({})), deactivateFleetGrant: vi.fn() }));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/utils/fleetGrant.js', () => ({ ...grants, default: grants }));
vi.mock('../src/utils/fleetCompanyScope.js', () => ({ resolveFleetCompanyTargetsForUser: vi.fn(async () => ({ mode: 'all' })) }));

const { applyRolePermissionToHolders, roleGrantReasons, revokeOtherRoleGrants } = await import('../src/services/fleet/roleBundle.service.js');

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findMany.mockResolvedValue([{ id: 'u1', email: 'a@x', role: 'COMPLIANCE_MANAGER' }, { id: 'u2', email: 'b@x', role: 'COMPLIANCE_MANAGER' }]);
});

describe('a tick in the role matrix reaches people who already hold the role', () => {
  it('unticking takes it away from each of them, but only where the role gave it', async () => {
    const out = await applyRolePermissionToHolders('COMPLIANCE_MANAGER', 'fleet.dashboard.view', false, 'admin');
    expect(out.usersUpdated).toBe(2);
    expect(db.fleetAccessGrant.updateMany).toHaveBeenCalledTimes(2);
    const where = db.fleetAccessGrant.updateMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ userId: 'u1', permission: 'fleet.dashboard.view', isActive: true });
    expect(where.reason.in).toEqual(roleGrantReasons('COMPLIANCE_MANAGER'));
    expect(where.reason.in).toContain('HR COMPLIANCE_MANAGER access bundle');
  });

  it('ticking gives it to each of them', async () => {
    const out = await applyRolePermissionToHolders('COMPLIANCE_MANAGER', 'fleet.route.view', true, 'admin');
    expect(out.usersUpdated).toBe(2);
    expect(grants.upsertFleetGrant).toHaveBeenCalledWith('u1', null, 'fleet.route.view', 'admin', 'Role matrix sync: COMPLIANCE_MANAGER');
  });

  it('leaves non-Fleet permissions alone', async () => {
    expect((await applyRolePermissionToHolders('COMPLIANCE_MANAGER', 'finance.view', false, 'admin')).usersUpdated).toBe(0);
    expect(db.fleetAccessGrant.updateMany).not.toHaveBeenCalled();
  });
});

describe('a new role replaces the old one', () => {
  it('takes away what old roles gave, keeping the current role and individual access', async () => {
    db.fleetAccessGrant.findMany.mockResolvedValue([
      { id: 'g1', reason: 'HR OPERATIONS_MANAGER access bundle' },
      { id: 'g2', reason: 'HR TRANSPORT_COORDINATOR access bundle' },
      { id: 'g3', reason: 'HR COMPLIANCE_MANAGER access bundle' },
      { id: 'g4', reason: 'Role matrix sync: COMPLIANCE_MANAGER' },
      { id: 'g5', reason: 'Role matrix sync: OPERATIONS_MANAGER' },
      { id: 'g6', reason: 'HR approved extra access for audit' },
    ]);
    expect(await revokeOtherRoleGrants('u1', 'COMPLIANCE_MANAGER')).toBe(3);
    expect(db.fleetAccessGrant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['g1', 'g2', 'g5'] } } }));
  });

  it('does nothing when nothing is left over', async () => {
    db.fleetAccessGrant.findMany.mockResolvedValue([{ id: 'g3', reason: 'HR COMPLIANCE_MANAGER access bundle' }]);
    expect(await revokeOtherRoleGrants('u1', 'COMPLIANCE_MANAGER')).toBe(0);
    expect(db.fleetAccessGrant.updateMany).not.toHaveBeenCalled();
  });
});
