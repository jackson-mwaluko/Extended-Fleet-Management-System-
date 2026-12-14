import { describe, it, expect } from 'vitest';
import { roleHasPermission, permissionsForRole } from '../src/config/permissions.js';

describe('leave permissions — role mapping', () => {
  it('lets every employee view and apply for their own leave', () => {
    expect(roleHasPermission('EMPLOYEE', 'leave.self.view')).toBe(true);
    expect(roleHasPermission('EMPLOYEE', 'leave.self.apply')).toBe(true);
  });

  it('does not let a plain employee approve team leave or manage policy', () => {
    expect(roleHasPermission('EMPLOYEE', 'leave.team.approve')).toBe(false);
    expect(roleHasPermission('EMPLOYEE', 'leave.policy.manage')).toBe(false);
    expect(roleHasPermission('EMPLOYEE', 'leave.balance.adjust')).toBe(false);
  });

  it('lets department managers approve team leave', () => {
    expect(roleHasPermission('DEPARTMENT_MANAGER', 'leave.team.approve')).toBe(true);
    expect(roleHasPermission('DEPARTMENT_MANAGER', 'leave.team.view')).toBe(true);
  });

  it('gives HR-stage management to HR and the system admin, not ICT technicians', () => {
    expect(roleHasPermission('HR_MANAGER', 'leave.hr.manage')).toBe(true);
    expect(roleHasPermission('ICT_ADMIN', 'leave.hr.manage')).toBe(true);
    expect(roleHasPermission('ICT_TECHNICIAN', 'leave.hr.manage')).toBe(false);
    expect(roleHasPermission('HR_MANAGER', 'leave.policy.manage')).toBe(true);
    expect(roleHasPermission('HR_MANAGER', 'leave.balance.adjust')).toBe(true);
  });

  it('restricts policy management and balance adjustment to admins', () => {
    expect(roleHasPermission('ICT_ADMIN', 'leave.policy.manage')).toBe(true);
    expect(roleHasPermission('ICT_ADMIN', 'leave.balance.adjust')).toBe(true);
    expect(roleHasPermission('ICT_TECHNICIAN', 'leave.policy.manage')).toBe(false);
  });

  it('grants SUPER_ADMIN every leave permission implicitly', () => {
    for (const p of ['leave.self.view', 'leave.team.approve', 'leave.hr.manage', 'leave.policy.manage', 'leave.balance.adjust', 'leave.report.view']) {
      expect(roleHasPermission('SUPER_ADMIN', p)).toBe(true);
    }
  });

  it('includes leave permissions in the effective set for an admin', () => {
    expect(permissionsForRole('ICT_ADMIN')).toContain('leave.report.view');
  });
});
