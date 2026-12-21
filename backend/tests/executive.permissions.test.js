import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {
  employee: { groupBy: vi.fn() }, trip: { groupBy: vi.fn(), findMany: vi.fn() }, workshopJob: { groupBy: vi.fn() }, serviceReport: { groupBy: vi.fn() },
  user: { findUnique: vi.fn() }, userRole: { findMany: vi.fn() }, rolePermission: { findMany: vi.fn() },
  accessRole: { findMany: vi.fn() }, userPermissionOverride: { findMany: vi.fn() }, permission: { findMany: vi.fn() },
  fleetRolePermissionOverride: { findMany: vi.fn() }, userCompanyAccess: { findMany: vi.fn() },
  fleetAccessGrant: { findMany: vi.fn() }, fleetAccessDelegation: { findMany: vi.fn() },
} }));
import prisma from '../src/config/prisma.js';
import { resolveUserPermissions, resolveCompanyAccess, invalidateUserPermissions } from '../src/services/access/permissions.service.js';
import { FLEET_ROLE_BUNDLES, ROLE_MATRIX_PERMISSIONS } from '../src/config/fleetPermissions.js';
import { mandatoryEffectivePermissionsForRole } from '../src/services/fleet/roleBundle.service.js';
import { accessibleFleetCompanyIds, fleetPermissionsForUser, hasFleetPermission } from '../src/utils/fleetAccess.js';
import { authorize, minRole } from '../src/middleware/rbac.js';
import { executiveModuleAccess } from '../src/middleware/executiveAccess.js';
import { filterExecutiveDashboard } from '../src/utils/executiveDashboardAccess.js';
import { companyPulseCounts } from '../src/controllers/executiveController.js';

beforeEach(() => {
  vi.resetAllMocks(); invalidateUserPermissions();
  for (const model of [prisma.employee, prisma.trip, prisma.workshopJob, prisma.serviceReport]) model.groupBy.mockResolvedValue([]);
  prisma.user.findUnique.mockResolvedValue({ role: 'GCFO', isActive: true, companyId: 'a', companies: [] });
  for (const name of ['userRole', 'rolePermission', 'accessRole', 'userPermissionOverride', 'permission', 'fleetRolePermissionOverride', 'userCompanyAccess', 'fleetAccessGrant', 'fleetAccessDelegation']) prisma[name].findMany.mockResolvedValue([]);
});

describe('executive access policy', () => {
  it.each(['GCEO', 'GCFO', 'GENERAL_MANAGER'])('%s defaults to explicit oversight without operational powers', async (role) => {
    prisma.user.findUnique.mockResolvedValue({ role, isActive: true });
    const permissions = await resolveUserPermissions('u');
    expect(permissions.has('*')).toBe(false);
    expect(permissions.has('workshop.view')).toBe(true);
    expect(permissions.has('access.user.manage')).toBe(false);
    expect(permissions.has('sheq.settings.manage')).toBe(false);
    expect(FLEET_ROLE_BUNDLES[role]).toContain('fleet.finance.view');
    expect(FLEET_ROLE_BUNDLES[role]).not.toContain('fleet.fine.approve');
    expect(FLEET_ROLE_BUNDLES[role].some((key) => /\.(manage|create|update|approve|release|override)$/.test(key))).toBe(false);
  });

  it('does not restore administrative powers from an old seeded manager role', async () => {
    prisma.userRole.findMany.mockResolvedValue([{ roleId: 'legacy' }]);
    prisma.rolePermission.findMany.mockResolvedValue([{ permission: { code: 'access.user.manage', isActive: true } }]);
    prisma.accessRole.findMany.mockResolvedValue([{ code: 'FINANCE_MANAGER' }]);
    expect((await resolveUserPermissions('u')).has('access.user.manage')).toBe(false);
  });

  it('honours an explicit DENY after the executive matrix', async () => {
    prisma.userPermissionOverride.findMany.mockResolvedValue([{ permissionId: 'p', effect: 'DENY' }]);
    prisma.permission.findMany.mockResolvedValue([{ id: 'p', code: 'workshop.view' }]);
    expect((await resolveUserPermissions('u')).has('workshop.view')).toBe(false);
  });

  it('honours revoked matrix permissions instead of silently restoring vehicle access', async () => {
    prisma.fleetRolePermissionOverride.findMany.mockResolvedValue([{ permission: 'fleet.vehicle.view', enabled: false }, { permission: 'fleet.report.view', enabled: true }]);
    expect(await mandatoryEffectivePermissionsForRole('GCEO')).not.toContain('fleet.vehicle.view');
    expect(await mandatoryEffectivePermissionsForRole('GCEO')).toContain('fleet.report.view');
    expect(await hasFleetPermission({ id: 'u', role: 'GCEO' }, 'fleet.vehicle.view')).toBe(false);
  });

  it('keeps platform permissions out of Fleet grants and exposes them in the matrix', async () => {
    expect(await mandatoryEffectivePermissionsForRole('GCFO')).not.toContain('workshop.view');
    expect(ROLE_MATRIX_PERMISSIONS.find((p) => p.key === 'workshop.view').roles).toEqual(['GCEO', 'GCFO', 'GENERAL_MANAGER']);
  });

  it('ignores obsolete automatic grants while preserving deliberate individual grants', async () => {
    const user = { id: 'u', role: 'GCFO' };
    prisma.fleetAccessGrant.findMany.mockResolvedValue([{ permission: 'fleet.fine.approve', companyId: 'a', reason: 'HR GCFO access bundle' }]);
    expect(await hasFleetPermission(user, 'fleet.fine.approve')).toBe(false);
    expect(await fleetPermissionsForUser(user)).not.toContain('fleet.fine.approve');
    prisma.fleetAccessGrant.findMany.mockResolvedValue([{ permission: 'fleet.fine.approve', companyId: 'a', reason: 'Named approval assignment' }]);
    expect(await hasFleetPermission(user, 'fleet.fine.approve', 'a')).toBe(true);
  });

  it('blocks direct reads after an executive module is revoked', async () => {
    prisma.fleetRolePermissionOverride.findMany.mockResolvedValue([{ permission: 'workshop.view', enabled: false }]);
    const next = vi.fn();
    await executiveModuleAccess('workshop')({ user: { id: 'u', role: 'GCFO' }, method: 'GET', path: '/queue' }, {}, next);
    expect(next.mock.calls[0][0]?.statusCode).toBe(403);
  });

  it('does not turn ICT dashboard viewing into inventory access', async () => {
    const next = vi.fn();
    await executiveModuleAccess('ict')({ user: { id: 'u', role: 'GCFO' }, method: 'GET', path: '/', baseUrl: '/api/inventory' }, {}, next);
    expect(next.mock.calls[0][0]?.statusCode).toBe(403);
  });

  it('keeps personal issue reporting available without SHEQ oversight', async () => {
    const next = vi.fn();
    await executiveModuleAccess('sheq')({ user: { id: 'u', role: 'GCFO' }, method: 'GET', path: '/reports', query: { scope: 'mine' } }, {}, next);
    expect(next).toHaveBeenCalledWith();
  });

  it('removes revoked modules from a cached dashboard without mutating the cache', () => {
    const cached = { modules: { workshop: { cost: 123 }, finance: { amount: 456 } }, finance: { amount: 456 }, expenses: { total: 456 }, headline: { workshopHold: 3 }, attention: [{ to: '/workshop/issues' }], companyComparison: [{ total: 100 }], performance: { finance: { amount: 456 } } };
    const filtered = filterExecutiveDashboard(cached, new Set(), []);
    expect(filtered.modules).toEqual({});
    expect(filtered.finance).toBeUndefined();
    expect(filtered.expenses).toBeUndefined();
    expect(filtered.attention).toEqual([]);
    expect(filtered.companyComparison).toEqual([]);
    expect(cached.modules.workshop.cost).toBe(123);
  });

  it('limits executives to explicitly assigned companies', async () => {
    prisma.userCompanyAccess.findMany.mockResolvedValue([{ companyId: 'a', accessLevel: 'COMPANY' }]);
    const user = { id: 'u', role: 'GCFO' };
    expect(await accessibleFleetCompanyIds(user)).toEqual(['a']);
    expect(await fleetPermissionsForUser(user, 'b')).toEqual([]);
    expect(await hasFleetPermission(user, 'fleet.finance.view', 'b')).toBe(false);
    expect(await hasFleetPermission(user, 'fleet.finance.view', 'a')).toBe(true);
  });

  it.each(['GCEO', 'GCFO', 'GENERAL_MANAGER'])('%s cannot mutate ICT or SHEQ via rank or job title', (role) => {
    for (const middleware of [minRole('ICT_TECHNICIAN'), authorize(role)]) {
      const next = vi.fn(); middleware({ user: { role }, method: 'POST' }, {}, next);
      expect(next.mock.calls[0][0]?.statusCode).toBe(403);
    }
    const next = vi.fn(); authorize(role)({ user: { role }, method: 'GET' }, {}, next);
    expect(next).toHaveBeenCalledWith();
  });
});

describe('executive dashboard grouped comparison counts', () => {
  it('preserves per-company pulse counts with one grouped query per model', async () => {
    prisma.employee.groupBy.mockResolvedValue([{ companyId: 'a', _count: { _all: 8 } }]);
    prisma.trip.groupBy.mockResolvedValue([
      { companyId: 'a', status: 'IN_TRANSIT', _count: { _all: 3 } },
      { companyId: 'a', status: 'DELAYED', _count: { _all: 1 } },
      { companyId: 'b', status: 'ACCEPTED', _count: { _all: 2 } },
    ]);
    // Late trips come from the shared rule (lateTrips.service.js): company a's
    // DELAYED trip is late; b's trip has no route limit and is not.
    prisma.trip.findMany.mockResolvedValue([
      { id: 't1', companyId: 'a', status: 'DELAYED', routeId: null, createdAt: new Date() },
      { id: 't2', companyId: 'b', status: 'ACCEPTED', routeId: null, createdAt: new Date() },
    ]);
    prisma.workshopJob.groupBy.mockResolvedValue([
      { companyId: 'a', safetyCritical: true, _count: { _all: 2 } },
      { companyId: 'a', safetyCritical: false, _count: { _all: 5 } },
    ]);
    prisma.serviceReport.groupBy.mockResolvedValue([
      { companyId: 'a', severity: 'CRITICAL', _count: { _all: 1 } },
      { companyId: 'a', severity: 'MINOR', _count: { _all: 3 } },
    ]);

    const counts = await companyPulseCounts(['a', 'b']);

    expect(counts.get('a')).toEqual({ employees: 8, activeTrips: 4, delayedTrips: 1, workshopOpen: 7, workshopCritical: 2, sheqOpen: 4, sheqCritical: 1 });
    expect(counts.get('b')).toEqual({ employees: 0, activeTrips: 2, delayedTrips: 0, workshopOpen: 0, workshopCritical: 0, sheqOpen: 0, sheqCritical: 0 });
    for (const model of [prisma.employee, prisma.trip, prisma.workshopJob, prisma.serviceReport]) expect(model.groupBy).toHaveBeenCalledTimes(1);
  });
});


describe('GM company oversight', () => {
  it.each([true, false])('never inherits group access from legacy or dynamic flags (dynamic=%s)', async (dynamic) => {
    prisma.user.findUnique.mockResolvedValue({ role: 'GENERAL_MANAGER', isActive: true, companyId: 'a', allCompanies: true, companies: [] });
    if (dynamic) prisma.userCompanyAccess.findMany.mockResolvedValue([{ companyId: 'a', accessLevel: 'GROUP', isPrimary: true }]);
    expect(await resolveCompanyAccess('gm')).toMatchObject({ group: false, companyIds: ['a'] });
    const gm = { id: 'gm', role: 'GENERAL_MANAGER', allCompanies: true };
    expect(await accessibleFleetCompanyIds(gm)).toEqual(['a']);
    expect(await hasFleetPermission(gm, 'fleet.finance.view', 'b')).toBe(false);
    expect(await hasFleetPermission(gm, 'fleet.finance.view', 'a')).toBe(true);
  });
  it('requires deliberate approval and honours cross-module revocations', async () => {
    prisma.user.findUnique.mockResolvedValue({ role: 'GENERAL_MANAGER', isActive: true, companyId: 'a', companies: [] });
    const gm = { id: 'gm', role: 'GENERAL_MANAGER' };
    prisma.fleetAccessGrant.findMany.mockResolvedValue([{ permission: 'fleet.fine.approve', companyId: 'a', reason: 'HR GENERAL_MANAGER access bundle' }]);
    expect(await hasFleetPermission(gm, 'fleet.fine.approve', 'a')).toBe(false);
    prisma.fleetAccessGrant.findMany.mockResolvedValue([{ permission: 'fleet.fine.approve', companyId: 'a', reason: 'Named approval assignment' }]);
    expect(await hasFleetPermission(gm, 'fleet.fine.approve', 'a')).toBe(true);
    prisma.fleetRolePermissionOverride.findMany.mockResolvedValue([{ permission: 'workshop.view', enabled: false }]);
    const next = vi.fn();
    await executiveModuleAccess('workshop')({ user: gm, method: 'GET', path: '/queue' }, {}, next);
    expect(next.mock.calls[0][0]?.statusCode).toBe(403);
    const permissions = await resolveUserPermissions('gm');
    for (const key of ['*', 'hr.employee.view', 'system.audit.view', 'treasury.dashboard.view']) expect(permissions.has(key)).toBe(false);
  });
});
