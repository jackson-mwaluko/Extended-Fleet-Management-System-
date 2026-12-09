import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the Prisma singleton so these stay pure unit tests (no DB, no generated client).
vi.mock('../src/config/prisma.js', () => ({
  default: {
    user: { findUnique: vi.fn() },
    // super admins are scoped to active companies (utils/companyScope.js)
    company: { findMany: vi.fn(async () => [{ id: 'c1' }, { id: 'c2' }]) },
  },
}));

import prisma from '../src/config/prisma.js';
import { employeeScopeWhere, canAccessEmployee, managedDepartmentIds } from '../src/utils/hrScope.js';

const su = { id: 'u_su', role: 'SUPER_ADMIN' };
const admin = { id: 'u_admin', role: 'ICT_ADMIN', companies: [{ id: 'c1' }] };
const manager = { id: 'u_mgr', role: 'DEPARTMENT_MANAGER', companies: [{ id: 'c1' }] };
const employee = { id: 'u_emp', role: 'EMPLOYEE', companies: [{ id: 'c1' }] };

beforeEach(() => {
  prisma.user.findUnique.mockReset();
});

describe('employeeScopeWhere — multi-tenant isolation', () => {
  it('super admin sees every active company', async () => {
    const where = await employeeScopeWhere(su, null);
    expect(where).toEqual({ companyId: { in: ['c1', 'c2'] } });
  });

  it('company admin is limited to their accessible companies and excludes null-company rows', async () => {
    const where = await employeeScopeWhere(admin, null);
    // strict scope → companyId in [c1], no OR that leaks shared/null rows
    expect(JSON.stringify(where)).toContain('c1');
    expect(JSON.stringify(where)).not.toContain('"companyId":null');
  });

  it('company admin focused on an unauthorized company cannot widen access', async () => {
    // acting company c2 they do NOT belong to → scope stays on their real companies
    const where = await employeeScopeWhere(admin, 'c2');
    expect(JSON.stringify(where)).toContain('c1');
    expect(JSON.stringify(where)).not.toContain('c2');
  });

  it('a plain employee is pinned to their own record', async () => {
    const where = await employeeScopeWhere(employee, null);
    expect(where).toEqual({ userId: 'u_emp' });
  });

  it('a department manager sees their departments or their own record, within company scope', async () => {
    prisma.user.findUnique.mockResolvedValue({ managedDepts: [{ id: 'd1' }, { id: 'd2' }], departmentId: 'd1' });
    const where = await employeeScopeWhere(manager, null);
    const s = JSON.stringify(where);
    expect(s).toContain('u_mgr');       // own record
    expect(s).toContain('d1');          // managed dept
    expect(s).toContain('d2');
    expect(s).toContain('c1');          // still company-scoped
  });
});

describe('canAccessEmployee — row-level checks', () => {
  it('blocks a company admin from another tenant’s employee', async () => {
    const other = { id: 'e1', companyId: 'c2', departmentId: 'dX', userId: null };
    expect(await canAccessEmployee(admin, other)).toBe(false);
  });

  it('allows a company admin within their tenant', async () => {
    const mine = { id: 'e2', companyId: 'c1', departmentId: 'd1', userId: null };
    expect(await canAccessEmployee(admin, mine)).toBe(true);
  });

  it('super admin can access any tenant', async () => {
    const other = { id: 'e3', companyId: 'c9', departmentId: 'dZ', userId: null };
    expect(await canAccessEmployee(su, other)).toBe(true);
  });

  it('an employee can access only their own linked record', async () => {
    const own = { id: 'e4', companyId: 'c1', departmentId: 'd1', userId: 'u_emp' };
    const someoneElse = { id: 'e5', companyId: 'c1', departmentId: 'd1', userId: 'u_other' };
    expect(await canAccessEmployee(employee, own)).toBe(true);
    expect(await canAccessEmployee(employee, someoneElse)).toBe(false);
  });

  it('a department manager can access their department but not others', async () => {
    prisma.user.findUnique.mockResolvedValue({ managedDepts: [{ id: 'd1' }], departmentId: 'd1' });
    const inDept = { id: 'e6', companyId: 'c1', departmentId: 'd1', userId: 'x' };
    const outDept = { id: 'e7', companyId: 'c1', departmentId: 'd9', userId: 'y' };
    expect(await canAccessEmployee(manager, inDept)).toBe(true);
    expect(await canAccessEmployee(manager, outDept)).toBe(false);
  });
});

describe('managedDepartmentIds', () => {
  it('returns the manager’s authorised departments', async () => {
    prisma.user.findUnique.mockResolvedValue({ managedDepts: [{ id: 'd1' }, { id: 'd2' }], departmentId: 'd1' });
    expect(await managedDepartmentIds(manager)).toEqual(['d1', 'd2']);
  });
});
