import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
    userRole: { findMany: vi.fn() },
    accessRole: { findMany: vi.fn() },
    rolePermission: { findMany: vi.fn() },
    userPermissionOverride: { findMany: vi.fn() },
    permission: { findMany: vi.fn() },
    userCompanyAccess: { findMany: vi.fn() },
    authorityAssignment: { findMany: vi.fn() },
  },
}));

import prisma from '../src/config/prisma.js';
import { baseUsername, generateUsername, normalizeNamePart } from '../src/utils/username.js';
import { resolveUserPermissions, permHas, resolveCompanyAccess } from '../src/services/access/permissions.service.js';
import { hasActiveAuthority, assertApprovalAuthority } from '../src/services/access/authority.service.js';
import { LEGACY_ROLE_MAP, HR_FORBIDDEN_ROLE_CODES, ROLES } from '../src/config/accessModel.js';

beforeEach(() => vi.clearAllMocks());

describe('username generation', () => {
  it('builds first.last, lowercased, diacritics stripped', () => {
    expect(baseUsername('Jackson', 'Mwaluko')).toBe('jackson.mwaluko');
    expect(baseUsername('Ramadhani', 'Bakari Masede')).toBe('ramadhani.masede'); // last token of surname
    expect(normalizeNamePart("O'Brien-Smith")).toBe('obrien smith');
  });
  it('de-duplicates against existing usernames', async () => {
    const taken = new Set(['jackson.mwaluko', 'jackson.mwaluko2']);
    const u = await generateUsername('Jackson', 'Mwaluko', async (c) => taken.has(c));
    expect(u).toBe('jackson.mwaluko3');
  });
});

describe('permission resolution', () => {
  function setup({ role = 'EMPLOYEE', userRoles = [], rolePerms = [], roleCodes = [], overrides = [], overridePerms = [] }) {
    prisma.user.findUnique.mockResolvedValue({ role, isActive: true });
    prisma.userRole.findMany.mockResolvedValue(userRoles);
    prisma.rolePermission.findMany.mockResolvedValue(rolePerms);
    prisma.accessRole.findMany.mockResolvedValue(roleCodes);
    prisma.userPermissionOverride.findMany.mockResolvedValue(overrides);
    prisma.permission.findMany.mockResolvedValue(overridePerms);
  }

  it('unions permissions across multiple roles', async () => {
    setup({
      userRoles: [{ roleId: 'r1', isActive: true }, { roleId: 'r2', isActive: true }],
      rolePerms: [{ permission: { code: 'hr.employee.view', isActive: true } }, { permission: { code: 'ict.ticket.view', isActive: true } }],
      roleCodes: [{ code: 'HR_OFFICER' }, { code: 'ICT_SUPPORT' }],
    });
    const perms = await resolveUserPermissions('u1', 'c1');
    expect(permHas(perms, 'hr.employee.view')).toBe(true);
    expect(permHas(perms, 'ict.ticket.view')).toBe(true);
  });

  it('a DENY override beats a granted permission', async () => {
    setup({
      userRoles: [{ roleId: 'r1', isActive: true }],
      rolePerms: [{ permission: { code: 'hr.employee.view', isActive: true } }],
      roleCodes: [{ code: 'HR_OFFICER' }],
      overrides: [{ permissionId: 'p1', effect: 'DENY' }],
      overridePerms: [{ id: 'p1', code: 'hr.employee.view' }],
    });
    const perms = await resolveUserPermissions('u1', 'c1');
    expect(permHas(perms, 'hr.employee.view')).toBe(false);
  });

  it('a company-scoped role does not apply in a different company', async () => {
    setup({
      userRoles: [{ roleId: 'r1', isActive: true, companyId: 'cA' }],
      rolePerms: [{ permission: { code: 'finance.payment.review', isActive: true } }],
      roleCodes: [{ code: 'FINANCE_OFFICER' }],
    });
    expect(permHas(await resolveUserPermissions('u1', 'cA'), 'finance.payment.review')).toBe(true);
    expect(permHas(await resolveUserPermissions('u1', 'cB'), 'finance.payment.review')).toBe(false);
  });

  it('legacy SUPER_ADMIN with no dynamic roles gets navigation wildcard', async () => {
    setup({ role: 'SUPER_ADMIN' });
    const perms = await resolveUserPermissions('u1', 'c1');
    expect(permHas(perms, 'anything.at.all')).toBe(true);
  });


  it('legacy ICT users keep ICT permissions before dynamic-role seeding', async () => {
    setup({ role: 'ICT_TECHNICIAN' });
    const perms = await resolveUserPermissions('u1', 'c1');
    expect(permHas(perms, 'ict.dashboard.view')).toBe(true);
    expect(permHas(perms, 'ict.ticket.view')).toBe(true);
    expect(permHas(perms, 'ict.asset.view')).toBe(true);
    expect(permHas(perms, 'treasury.payment.execute')).toBe(false);
  });
});

describe('company access resolution', () => {
  it('single company → switcher hidden', async () => {
    prisma.userCompanyAccess.findMany.mockResolvedValue([{ companyId: 'c1', isPrimary: true, canSwitchToCompany: true, accessLevel: 'COMPANY' }]);
    const a = await resolveCompanyAccess('u1');
    expect(a.companyIds).toEqual(['c1']);
    expect(a.showSwitcher).toBe(false);
  });
  it('multi company → switcher shown', async () => {
    prisma.userCompanyAccess.findMany.mockResolvedValue([
      { companyId: 'c1', isPrimary: true, canSwitchToCompany: true, accessLevel: 'COMPANY' },
      { companyId: 'c2', isPrimary: false, canSwitchToCompany: true, accessLevel: 'COMPANY' },
    ]);
    expect((await resolveCompanyAccess('u1')).showSwitcher).toBe(true);
  });
});

describe('approval authority (anti-bypass)', () => {
  it('active in-window assignment passes', async () => {
    prisma.authorityAssignment.findMany.mockResolvedValue([{ effectiveFrom: new Date(Date.now() - 1000), effectiveTo: null }]);
    expect(await hasActiveAuthority('u1', 'c1', 'GCFO')).toBe(true);
  });
  it('expired assignment fails', async () => {
    prisma.authorityAssignment.findMany.mockResolvedValue([{ effectiveFrom: new Date('2020-01-01'), effectiveTo: new Date('2020-02-01') }]);
    expect(await hasActiveAuthority('u1', 'c1', 'GCFO')).toBe(false);
  });
  it('no assignment (e.g. Super Admin) fails, and assert throws', async () => {
    prisma.authorityAssignment.findMany.mockResolvedValue([]);
    expect(await hasActiveAuthority('superadmin', 'c1', 'TREASURY_FINAL_APPROVER')).toBe(false);
    await expect(assertApprovalAuthority({ id: 'superadmin' }, 'c1', 'TREASURY_FINAL_APPROVER')).rejects.toThrow(/authority/i);
  });
});

describe('access model integrity', () => {
  it('every legacy enum maps to a defined role code', () => {
    const codes = new Set(ROLES.map((r) => r.code));
    for (const targets of Object.values(LEGACY_ROLE_MAP)) for (const c of targets) expect(codes.has(c)).toBe(true);
  });
  it('HR cannot be given system/final-approver roles', () => {
    for (const code of HR_FORBIDDEN_ROLE_CODES) {
      const role = ROLES.find((r) => r.code === code);
      if (role) expect(role.hr).toBe(false);
    }
  });
});
