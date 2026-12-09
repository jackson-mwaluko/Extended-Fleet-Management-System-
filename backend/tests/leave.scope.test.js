import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    user: { findUnique: vi.fn() },
    // super admins are scoped to active companies (utils/companyScope.js)
    company: { findMany: vi.fn(async () => [{ id: 'c1' }, { id: 'c2' }]) },
  },
}));

import prisma from '../src/config/prisma.js';
import { leaveRequestScopeWhere, rangesOverlap } from '../src/utils/leaveScope.js';

const su = { id: 'u_su', role: 'SUPER_ADMIN' };
const admin = { id: 'u_admin', role: 'ICT_ADMIN', companies: [{ id: 'c1' }] };
const manager = { id: 'u_mgr', role: 'DEPARTMENT_MANAGER', companies: [{ id: 'c1' }] };
const employee = { id: 'u_emp', role: 'EMPLOYEE', companies: [{ id: 'c1' }] };

beforeEach(() => prisma.user.findUnique.mockReset());

describe('leaveRequestScopeWhere — multi-tenant isolation', () => {
  it('super admin sees every active company', async () => {
    expect(await leaveRequestScopeWhere(su, null)).toEqual({ companyId: { in: ['c1', 'c2'] } });
  });

  it('company admin is limited to accessible companies (no shared/null leak)', async () => {
    const where = await leaveRequestScopeWhere(admin, null);
    expect(JSON.stringify(where)).toContain('c1');
    expect(JSON.stringify(where)).not.toContain('"companyId":null');
  });

  it('acting on an unauthorized company cannot widen scope', async () => {
    const where = await leaveRequestScopeWhere(admin, 'c2');
    expect(JSON.stringify(where)).toContain('c1');
    expect(JSON.stringify(where)).not.toContain('c2');
  });

  it('a plain employee only sees their own requests', async () => {
    const where = await leaveRequestScopeWhere(employee, null);
    expect(where).toEqual({ employee: { userId: 'u_emp' } });
  });

  it('a department manager sees their departments plus their own', async () => {
    prisma.user.findUnique.mockResolvedValue({ managedDepts: [{ id: 'd1' }], departmentId: 'd1' });
    const where = await leaveRequestScopeWhere(manager, null);
    const s = JSON.stringify(where);
    expect(s).toContain('d1');        // managed department
    expect(s).toContain('u_mgr');     // own record
    expect(s).toContain('c1');        // still company-scoped
  });
});

describe('rangesOverlap — overlapping request detection', () => {
  const d = (s) => new Date(s);
  it('detects an overlapping range', () => {
    expect(rangesOverlap(d('2026-02-01'), d('2026-02-05'), d('2026-02-04'), d('2026-02-08'))).toBe(true);
  });
  it('treats touching ranges (shared boundary) as overlapping', () => {
    expect(rangesOverlap(d('2026-02-01'), d('2026-02-05'), d('2026-02-05'), d('2026-02-09'))).toBe(true);
  });
  it('returns false for disjoint ranges', () => {
    expect(rangesOverlap(d('2026-02-01'), d('2026-02-05'), d('2026-02-06'), d('2026-02-09'))).toBe(false);
  });
});
