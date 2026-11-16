import { describe, expect, it } from 'vitest';
import { grantsByPerson } from './FleetAccess.jsx';

describe('who has access', () => {
  it('groups active grants by person, most access first, with plain-word permissions and scopes', () => {
    const grants = [
      { id: 'g1', userId: 'u1', permission: 'fleet.cargo.view', isActive: true, companyId: 'c1', companyName: 'SSN (T) Limited', user: { firstName: 'Asha', lastName: 'Mussa', role: 'TRANSPORT_COORDINATOR' } },
      { id: 'g2', userId: 'u1', permission: 'fleet.route.view', isActive: true, companyId: null, user: { firstName: 'Asha', lastName: 'Mussa' } },
      { id: 'g3', userId: 'u2', permission: 'fleet.cargo.view', isActive: true, companyId: 'c1', user: { firstName: 'John', lastName: 'Peter' } },
      { id: 'g4', userId: 'u2', permission: 'fleet.trip.view', isActive: false, companyId: 'c1' },
    ];
    const people = grantsByPerson(grants, [{ key: 'fleet.cargo.view', category: 'Cargo Movement', description: 'View cargo shipments' }]);
    expect(people.map((p) => [p.userId, p.grants.length])).toEqual([['u1', 2], ['u2', 1]]);
    expect(people[0].scopes).toEqual(['SSN (T) Limited', 'All companies']);
    expect(people[0].grants[0]).toMatchObject({ description: 'View cargo shipments', category: 'Cargo Movement' });
    expect(people[0].grants[1].category).toBe('Other');
  });
});
