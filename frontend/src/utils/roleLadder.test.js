import { describe, expect, it } from 'vitest';
import { DEPARTMENTS, ROLE_GROUPS, roleLabel, roleLevel, uiUser } from './roleLadder.js';

describe('the role ladder', () => {
  it('lists leadership, then each department from Manager to Intern, then everyone else', () => {
    expect(ROLE_GROUPS[0]).toEqual({ label: 'Leadership', roles: ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'] });
    expect(ROLE_GROUPS.find((g) => g.label === 'SHEQ').roles).toEqual(['SHEQ_MANAGER', 'SHEQ_OFFICER', 'SHEQ_ASSISTANT', 'SHEQ_INTERN']);
    expect(ROLE_GROUPS.at(-1).roles).toEqual(['DEPARTMENT_MANAGER', 'EMPLOYEE', 'DRIVER']);
    for (const d of DEPARTMENTS) expect(roleLevel(d.intern).level).toBe('INTERN');
  });

  it('existing codes keep their meaning with ladder names', () => {
    expect(roleLabel('TRANSPORT_COORDINATOR')).toBe('Transport Officer (Coordinator)');
    expect(roleLabel('PROCUREMENT_TRAINEE')).toBe('Procurement Intern');
    expect(roleLabel('ICT_TECHNICIAN')).toBe('ICT Officer (Technician)');
  });

  it('a new level works under its department role and keeps its own title', () => {
    expect(uiUser({ role: 'SHEQ_ASSISTANT' })).toMatchObject({ role: 'SHEQ_OFFICER', actualRole: 'SHEQ_ASSISTANT', roleLabel: 'SHEQ Assistant' });
    expect(uiUser({ role: 'HR_OFFICER', baseRole: 'HR_MANAGER' }).role).toBe('HR_MANAGER');
    const tc = { role: 'TRANSPORT_COORDINATOR', baseRole: 'TRANSPORT_COORDINATOR' };
    expect(uiUser(tc)).toBe(tc);
  });
});
