import { describe, expect, it, vi } from 'vitest';

/*
 * ICT roles (14 Dec 2026): the ICT Technician works the day-to-day ICT tools; the ICT Admin
 * runs all of ICT and administers users, roles, companies and the audit trail — but never
 * the Super Admin role or Super Admin accounts.
 */
vi.mock('../src/config/prisma.js', () => ({ default: {} }));

const { ROLES, PERMISSIONS, LEGACY_ROLE_MAP } = await import('../src/config/accessModel.js');
const { assertMayGrantRole, assertMayManageUser } = await import('../src/services/access/userAdmin.js');

const bundle = (code) => ROLES.find((r) => r.code === code).perms;
const codes = new Set(PERMISSIONS.map((p) => p.code));

describe('ICT role bundles', () => {
  it('every ICT permission a role holds is in the catalogue', () => {
    for (const code of ['ICT_SUPPORT', 'ICT_ADMIN']) for (const p of bundle(code)) expect(codes.has(p)).toBe(true);
  });

  it('an ICT Technician works issues, assets, stock, printers, maintenance and the knowledge base, and raises purchases', () => {
    expect(LEGACY_ROLE_MAP.ICT_TECHNICIAN).toEqual(['ICT_SUPPORT']);
    expect(bundle('ICT_SUPPORT')).toEqual(expect.arrayContaining([
      'ict.ticket.manage', 'ict.asset.manage', 'ict.inventory.manage', 'ict.printer.manage', 'ict.maintenance.manage',
      'ict.knowledge.manage', 'ict.purchase.request', 'ict.renewal.view',
    ]));
    // Ordering, renewals, categories and administration stay with the ICT Admin.
    for (const p of ['ict.purchase.order', 'ict.renewal.manage', 'ict.category.manage', 'access.user.manage', 'access.role.manage', 'system.audit.view']) {
      expect(bundle('ICT_SUPPORT')).not.toContain(p);
    }
  });

  it('an ICT Admin administers users, roles, companies and the audit trail', () => {
    expect(bundle('ICT_ADMIN')).toEqual(expect.arrayContaining(['access.user.view', 'access.user.manage', 'access.role.manage', 'access.company.manage', 'system.audit.view']));
    expect(bundle('ICT_ADMIN')).not.toContain('system.config.manage');
  });

  it('the new ICT permissions exist for the ICT Admin to inherit as module manager', () => {
    for (const p of ['ict.category.manage', 'ict.subscription.manage', 'ict.vendor.manage', 'ict.project.manage', 'ict.purchase.order', 'ict.renewal.manage', 'ict.report.view']) {
      expect(codes.has(p)).toBe(true);
    }
  });
});

describe('Super Admin stays with Super Admins', () => {
  const ictAdmin = { id: 'u-ict', role: 'ICT_ADMIN' };
  const superAdmin = { id: 'u-sa', role: 'SUPER_ADMIN' };
  it('only a Super Admin gives the Super Admin role', () => {
    expect(() => assertMayGrantRole(ictAdmin, 'SUPER_ADMIN')).toThrow(/Only a Super Admin can give/);
    expect(() => assertMayGrantRole(ictAdmin, 'ICT_TECHNICIAN')).not.toThrow();
    expect(() => assertMayGrantRole(superAdmin, 'SUPER_ADMIN')).not.toThrow();
  });
  it('only a Super Admin changes a Super Admin account', () => {
    expect(() => assertMayManageUser(ictAdmin, { role: 'SUPER_ADMIN' })).toThrow(/Only a Super Admin can change/);
    expect(() => assertMayManageUser(ictAdmin, { role: 'DRIVER' })).not.toThrow();
    expect(() => assertMayManageUser(superAdmin, { role: 'SUPER_ADMIN' })).not.toThrow();
  });
});
