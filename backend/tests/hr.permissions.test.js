import { describe, it, expect, vi } from 'vitest';
import { roleHasPermission, permissionsForRole, HR_PERMISSIONS } from '../src/config/permissions.js';
import { requirePermission } from '../src/middleware/permission.js';

const run = (mw, user) => {
  const next = vi.fn();
  mw({ user }, {}, next);
  return next.mock.calls[0]?.[0]; // undefined when allowed, ApiError when blocked
};

describe('roleHasPermission', () => {
  it('grants SUPER_ADMIN every permission', () => {
    for (const p of HR_PERMISSIONS) expect(roleHasPermission('SUPER_ADMIN', p.key)).toBe(true);
  });

  it('keeps the employee directory to HR / management, not rank-and-file or operational roles', () => {
    // The Employee module is HR-only now — plain employees and operational roles
    // use self-service ("My Profile") instead of browsing the directory.
    expect(roleHasPermission('EMPLOYEE', 'hr.employee.view')).toBe(false);
    expect(roleHasPermission('DRIVER', 'hr.employee.view')).toBe(false);
    expect(roleHasPermission('TRANSPORT_MANAGER', 'hr.employee.view')).toBe(false);
    expect(roleHasPermission('OPERATIONS_MANAGER', 'hr.employee.view')).toBe(false);
    // HR, technical admin and management oversight keep it.
    expect(roleHasPermission('HR_MANAGER', 'hr.employee.view')).toBe(true);
    expect(roleHasPermission('DEPARTMENT_MANAGER', 'hr.employee.view')).toBe(true);
    // Creating/deleting stays admin/HR-only.
    expect(roleHasPermission('EMPLOYEE', 'hr.employee.create')).toBe(false);
    expect(roleHasPermission('EMPLOYEE', 'hr.employee.delete')).toBe(false);
  });

  it('keeps salary strictly admin-only', () => {
    expect(roleHasPermission('ICT_TECHNICIAN', 'hr.employee.salary.view')).toBe(false);
    expect(roleHasPermission('DEPARTMENT_MANAGER', 'hr.employee.salary.view')).toBe(false);
    expect(roleHasPermission('ICT_ADMIN', 'hr.employee.salary.view')).toBe(true);
  });

  it('keeps bank management off technicians and managers', () => {
    expect(roleHasPermission('ICT_TECHNICIAN', 'hr.employee.bank.manage')).toBe(false);
    expect(roleHasPermission('DEPARTMENT_MANAGER', 'hr.employee.bank.manage')).toBe(false);
    expect(roleHasPermission('ICT_ADMIN', 'hr.employee.bank.manage')).toBe(true);
  });

  it('lets HR managers see the bank accounts they manage (payroll needs them)', () => {
    expect(roleHasPermission('HR_MANAGER', 'hr.employee.bank.manage')).toBe(true);
    expect(roleHasPermission('HR_MANAGER', 'hr.employee.bank.view')).toBe(true);
    expect(roleHasPermission('DEPARTMENT_MANAGER', 'hr.employee.bank.view')).toBe(false);
  });

  it('keeps onboarding with HR/ICT admins and disciplinary away from technicians', () => {
    expect(roleHasPermission('ICT_TECHNICIAN', 'hr.onboarding.manage')).toBe(false);
    expect(roleHasPermission('HR_MANAGER', 'hr.onboarding.manage')).toBe(true);
    expect(roleHasPermission('ICT_TECHNICIAN', 'hr.disciplinary.manage')).toBe(false);
  });

  it('denies unknown permission keys', () => {
    expect(roleHasPermission('ICT_ADMIN', 'hr.employee.launch_rockets')).toBe(false);
  });
});

describe('permissionsForRole', () => {
  it('gives a superset ordering across the role hierarchy', () => {
    const emp = permissionsForRole('EMPLOYEE').length;
    const tech = permissionsForRole('ICT_TECHNICIAN').length;
    const admin = permissionsForRole('ICT_ADMIN').length;
    const su = permissionsForRole('SUPER_ADMIN').length;
    expect(emp).toBeGreaterThan(0);
    expect(tech).toBeGreaterThan(emp);
    expect(admin).toBeGreaterThanOrEqual(tech);
    expect(su).toBe(HR_PERMISSIONS.length);
  });
});

describe('requirePermission middleware (unauthorized access)', () => {
  it('allows an admin to edit employees', () => {
    expect(run(requirePermission('hr.employee.edit'), { role: 'ICT_ADMIN' })).toBeUndefined();
  });

  it('blocks a plain employee from editing employees', () => {
    const err = run(requirePermission('hr.employee.edit'), { role: 'EMPLOYEE' });
    expect(err).toBeTruthy();
    expect(err.statusCode).toBe(403);
  });

  it('blocks an unauthenticated request', () => {
    const err = run(requirePermission('hr.employee.view'), undefined);
    expect(err).toBeTruthy();
    expect(err.statusCode).toBe(401);
  });

  it('requires ALL listed permissions (AND semantics)', () => {
    // technician has documents.manage but not salary.manage → blocked
    const err = run(requirePermission('hr.employee.documents.manage', 'hr.employee.salary.manage'), { role: 'ICT_TECHNICIAN' });
    expect(err).toBeTruthy();
  });
});
