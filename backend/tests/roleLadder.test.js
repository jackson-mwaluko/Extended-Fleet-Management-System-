import { describe, it, expect } from 'vitest';
import { DEPARTMENTS, LADDER_ROLES, ROLE_LABELS, baseRoleOf, ladderRefusal, limitPermissions, roleLevel } from '../src/config/roleLadder.js';
import { ROLE_RANK } from '../src/middleware/rbac.js';
import { roleHasPermission, permissionsForRole } from '../src/config/permissions.js';
import { FLEET_ROLE_BUNDLES } from '../src/config/fleetPermissions.js';

describe('the role ladder', () => {
  it('every department has a Manager, Officer, Assistant and Intern, all assignable and labelled', () => {
    for (const d of DEPARTMENTS) {
      for (const role of [...d.manager, d.officer, d.assistant, d.intern]) {
        expect(ROLE_RANK[role], role).toBeGreaterThan(0);
        expect(ROLE_LABELS[role], role).toBeTruthy();
      }
    }
    expect(roleLevel('TRANSPORT_COORDINATOR')).toEqual({ department: 'TRANSPORT', level: 'OFFICER' });
    expect(roleLevel('PROCUREMENT_TRAINEE').level).toBe('INTERN');
    expect(ROLE_LABELS.ICT_ADMIN).toBe('ICT Manager (Administrator)');
  });

  it('new roles act as their department role', () => {
    expect(baseRoleOf('SHEQ_ASSISTANT')).toBe('SHEQ_OFFICER');
    expect(baseRoleOf('HR_OFFICER')).toBe('HR_MANAGER');
    expect(baseRoleOf('SHEQ_OFFICER')).toBe('SHEQ_OFFICER');
    for (const { base } of Object.values(LADDER_ROLES)) expect(ROLE_RANK[base], base).toBeGreaterThan(0);
  });

  it('assistants do the work but never decide; interns view and add notes', () => {
    expect(ladderRefusal('SHEQ_ASSISTANT', 'POST', '/api/sheq/cases')).toBeNull();
    expect(ladderRefusal('SHEQ_ASSISTANT', 'POST', '/api/sheq/cases/c1/close')).toMatch(/cannot/);
    expect(ladderRefusal('TRANSPORT_ASSISTANT', 'POST', '/api/fleet/trips/t1/closeout')).toBeNull();
    expect(ladderRefusal('SHEQ_ASSISTANT', 'POST', '/api/leave/requests/r1/approve')).toMatch(/cannot approve/);
    expect(ladderRefusal('HR_ASSISTANT', 'DELETE', '/api/hr/employees/e1')).toMatch(/cannot approve, decide, delete/);
    expect(ladderRefusal('WORKSHOP_OFFICER', 'POST', '/api/workshop/jobs/j1/release')).toMatch(/cannot/);
    expect(ladderRefusal('SHEQ_INTERN', 'GET', '/api/sheq/cases')).toBeNull();
    expect(ladderRefusal('SHEQ_INTERN', 'POST', '/api/sheq/cases/c1/comments')).toBeNull();
    expect(ladderRefusal('SHEQ_INTERN', 'POST', '/api/sheq/cases')).toMatch(/notes, comments, documents/);
    // Their own self-service as staff still works.
    expect(ladderRefusal('SHEQ_INTERN', 'POST', '/api/leave/requests')).toBeNull();
    expect(ladderRefusal('SHEQ_INTERN', 'POST', '/api/attendance/punch')).toBeNull();
    // Existing roles and full-access new Managers are not limited.
    expect(ladderRefusal('SHEQ_OFFICER', 'POST', '/api/leave/requests/r1/approve')).toBeNull();
    expect(ladderRefusal('TREASURY_MANAGER', 'POST', '/api/treasury/payments/p1/approve')).toBeNull();
  });

  it('permissions follow the department role, without decisions', () => {
    expect(limitPermissions(['fleet.fuel.view', 'fleet.fuel.approve', 'fleet.route.manage', 'fleet.fuel.loss.decide'], 'decide-none')).toEqual(['fleet.fuel.view', 'fleet.route.manage']);
    expect(limitPermissions(['fleet.fuel.view', 'fleet.fuel.request', 'fleet.route.manage'], 'intern')).toEqual(['fleet.fuel.view', 'fleet.fuel.request']);
    expect(roleHasPermission('HR_OFFICER', 'leave.hr.manage')).toBe(true);
    expect(roleHasPermission('HR_OFFICER', 'leave.team.approve')).toBe(false);
    expect(permissionsForRole('HR_INTERN').every((p) => /view|self|apply|request|create|report/.test(p))).toBe(true);
    expect(FLEET_ROLE_BUNDLES.SHEQ_ASSISTANT).toBeTruthy();
    expect(FLEET_ROLE_BUNDLES.SHEQ_ASSISTANT).not.toContain('fleet.safety.override');
    expect(FLEET_ROLE_BUNDLES.SHEQ_ASSISTANT).toContain('fleet.safety.inspect');
  });
});
