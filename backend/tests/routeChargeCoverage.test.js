import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
vi.mock('../src/services/operationalFlow.service.js', () => ({ createActionRequest: vi.fn() }));
const { chargeCode } = await import('../src/services/fleet/chargeExclusion.js');
const { chargeCoverage, routesWithCharges, templateRoutesTouched } = await import('../src/services/fleet/routeChargeCoverage.service.js');
const { requirementsFor } = await import('../src/services/fleet/tripControl.service.js');

describe("a route's standard expenses", () => {
  it('a route is covered by its own charges or by charges for every route', () => {
    expect([...routesWithCharges(['r1', 'r2'], [{ routeId: 'r1' }])]).toEqual(['r1']);
    expect([...routesWithCharges(['r1', 'r2'], [{ routeId: null, clientId: null }])]).toEqual(['r1', 'r2']);
    // A customer-only charge for every route does not cover the route itself.
    expect([...routesWithCharges(['r1'], [{ routeId: null, clientId: 'c1' }])]).toEqual([]);
  });

  it('only counts applicable templates for this customer, company and operation', () => {
    const trip = { companyId: 'one', clientId: 'client', routeId: 'route' };
    const covered = chargeCoverage([{ ...trip, operation: 'LOCAL' }, { ...trip, loadState: 'EMPTY' }]);
    expect(covered(trip, {})).toBe(true);
    expect(covered({ ...trip, companyId: 'two' }, {})).toBe(false);
    expect(covered({ ...trip, clientId: 'other' }, {})).toBe(false);
    expect(covered(trip, { isCrossBorder: true })).toBe(false);
  });

  it('matches a stored charge to its estimate and never carries an exclusion onto a changed charge', () => {
    const trip = { routeId: 'r', clientId: 'c' };
    const line = { templateId: 'a', currency: 'TZS', location: 'A', amount: 5000, code: 'TOLL', label: 'Toll' };
    const key = chargeCode(trip, line);
    expect(chargeCode(trip, { ...line, categoryCode: 'TOLL', description: 'Toll', plannedAmount: '5000.00' })).toBe(key);
    expect(chargeCode(trip, { ...line, amount: 6000 })).not.toBe(key);
    expect(chargeCode({ ...trip, routeId: 'other' }, line)).not.toBe(key);
  });

  it('knows which routes a change to the charges touched', () => {
    expect(templateRoutesTouched({ model: 'RouteChargeTemplate', action: 'create', args: {} }, { companyId: 'c', routeId: 'r1' })).toEqual([{ companyId: 'c', routeId: 'r1' }]);
    expect(templateRoutesTouched({ model: 'RouteChargeTemplate', action: 'createMany', args: { data: [{ companyId: 'c', routeId: 'r2' }] } })).toEqual([{ companyId: 'c', routeId: 'r2' }]);
    expect(templateRoutesTouched({ model: 'RouteChargeTemplate', action: 'deleteMany', args: { where: { companyId: 'c', routeId: 'r3', clientId: null } } }, { count: 2 })).toEqual([{ companyId: 'c', routeId: 'r3' }]);
    expect(templateRoutesTouched({ model: 'Trip', action: 'update', args: {} }, {})).toEqual([]);
  });
});

describe('2. a trip with no planned expenses says what to do', () => {
  const now = new Date('2026-12-22T10:00:00Z');
  const trip = { id: 't1', companyId: 'c1', number: 'T-1', status: 'ALLOCATED', routeId: 'r1', rate: 100, rateApprovedAt: now, fuelAllocationLitres: 500, createdAt: now, allocationDate: now };
  const facts = (over) => ({ fills: [], truckFills: [], fuelRequests: [], prep: null, openingTank: 0, earnings: [], expenses: [], planned: [], invoiceLines: [], review: null, route: null, ...over });
  const plan = (t, f) => requirementsFor(t, f, now).find((r) => r.code === 'EXPENSE_PLAN');

  it('route has standard expenses: fill the trip from them', () => {
    expect(plan(trip, facts({ routeHasCharges: true })).action).toMatchObject({ kind: 'planFromRoute', label: 'Fill from the route' });
  });

  it('route has none: set them on the route, once', () => {
    const r = plan(trip, facts({ routeHasCharges: false }));
    expect(r.action).toMatchObject({ to: '/finance/route-costs?route=r1' });
    expect(r.detail).toMatch(/its route has no standard expenses/);
  });

  it('no route: plan on the trip', () => {
    expect(plan({ ...trip, routeId: null }, facts()).detail).toMatch(/no route to take standard expenses from/);
  });
});
