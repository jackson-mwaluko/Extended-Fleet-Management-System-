import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: { payrollAccessGrant: { findMany: vi.fn() } },
}));

import prisma from '../src/config/prisma.js';
import { hasPayrollPermission, accessiblePayrollCompanyIds, payrollScopeWhere, canAccessPayrollCompany } from '../src/utils/payrollAccess.js';

const superAdmin = { id: 'u_su', role: 'SUPER_ADMIN' };
const clerk = { id: 'u_clerk', role: 'EMPLOYEE' };

beforeEach(() => prisma.payrollAccessGrant.findMany.mockReset());

describe('Confidential payroll access is grant-based, not role-based', () => {
  it('SUPER_ADMIN sees everything without a grant (owner-configured bypass)', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([]);
    expect(await hasPayrollPermission(superAdmin, 'payroll.salary.view', 'c1')).toBe(true);
    expect(await accessiblePayrollCompanyIds(superAdmin)).toBe('ALL');
  });

  it('a non-admin WITH a grant is allowed', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }]);
    expect(await hasPayrollPermission(clerk, 'payroll.salary.view', 'c1')).toBe(true);
  });

  it('a company-scoped grant does not satisfy a different company', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }]);
    expect(await hasPayrollPermission(clerk, 'payroll.salary.view', 'c2')).toBe(false);
  });

  it('a group-level grant (companyId null) satisfies any company', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([{ companyId: null }]);
    expect(await hasPayrollPermission(clerk, 'payroll.salary.view', 'c9')).toBe(true);
  });

  it('unknown permission keys are rejected', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([{ companyId: null }]);
    expect(await hasPayrollPermission(clerk, 'not.a.payroll.permission', 'c1')).toBe(false);
  });
});

describe('Scope resolution', () => {
  it('group-level grant → ALL', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([{ companyId: null }]);
    expect(await accessiblePayrollCompanyIds(clerk)).toBe('ALL');
  });

  it('company grants → list', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }, { companyId: 'c2' }]);
    expect(await accessiblePayrollCompanyIds(clerk)).toEqual(['c1', 'c2']);
  });

  it('scopeWhere narrows to accessible companies, cannot widen via acting', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }]);
    const where = await payrollScopeWhere(clerk, 'c2'); // acting on c2 not granted
    expect(JSON.stringify(where)).toContain('c1');
    expect(JSON.stringify(where)).not.toContain('c2');
  });

  it('no grants → matches nothing', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([]);
    const where = await payrollScopeWhere(clerk, null);
    expect(where).toEqual({ companyId: '__none__' });
  });

  it('canAccessPayrollCompany respects grants', async () => {
    prisma.payrollAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }]);
    expect(await canAccessPayrollCompany(clerk, 'c1')).toBe(true);
    prisma.payrollAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }]);
    expect(await canAccessPayrollCompany(clerk, 'c2')).toBe(false);
  });
});
