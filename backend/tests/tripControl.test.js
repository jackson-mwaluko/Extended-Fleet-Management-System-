import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ actions: [], created: [] }));
vi.mock('../src/config/prisma.js', () => ({
  default: {
    operationalActionRequest: {
      findUnique: vi.fn(async ({ where }) => db.actions.find((a) => a.dedupeKey === where.dedupeKey) || null),
      findMany: vi.fn(async ({ where }) => db.actions.filter((a) => !['COMPLETED', 'VERIFIED', 'CANCELLED'].includes(a.status) && (!where.tripId || where.tripId.in.includes(a.tripId)))),
      update: vi.fn(async ({ where, data }) => Object.assign(db.actions.find((a) => a.id === where.id), data)),
    },
  },
}));
vi.mock('../src/services/operationalFlow.service.js', () => ({
  createActionRequest: vi.fn(async (data) => { const row = { id: `a${db.actions.length + 1}`, status: 'OPEN', ...data }; db.actions.push(row); db.created.push(row); return row; }),
}));

const { requirementsFor, summarise, syncActions, tripsTouched, operationalStatus, rateApproved, clearRateApproval } = await import('../src/services/fleet/tripControl.service.js');

const DAY = 864e5;
const now = new Date('2026-12-21T10:00:00Z');
const trip = (over = {}) => ({
  id: 't2', companyId: 'c1', number: 'TRIP-2026-000002', status: 'IN_TRANSIT', vehicleId: 'v1', driverId: 'd1',
  rate: 120, rateBasis: 'PER_TON', rateApprovedAt: new Date('2026-12-01T00:00:00Z'), currency: 'TZS', loadedTonnes: 25, offloadedTonnes: null, podStatus: null,
  fuelAllocationLitres: 1650, mileageAllowance: 300000, returnMileageAllowance: null, expectedRevenue: 3000,
  allocationDate: new Date(now - 7 * DAY), createdAt: new Date(now - 7 * DAY), updatedAt: now, ...over,
});
const facts = (over = {}) => ({
  fills: [], truckFills: [], fuelRequests: [], prep: null, openingTank: 0, earnings: [{ kind: 'ONGOING_MILEAGE', status: 'PAID', amount: 300000 }],
  expenses: [], planned: [{ category: 'TOLL', plannedAmount: 50000 }], invoiceLines: [], review: null, route: null, ...over,
});
const find = (reqs, code) => reqs.find((r) => r.code === code);

describe('trip control requirements', () => {
  it('1. no approved transport rate is critical for Commercial from allocation on', () => {
    const planning = find(requirementsFor(trip({ rate: null, status: 'ALLOCATED' }), facts(), now), 'RATE');
    expect(planning).toMatchObject({ status: 'MISSING_INFORMATION', department: 'COMMERCIAL', severity: 'CRITICAL', open: true });
    expect(find(requirementsFor(trip({ rate: null, status: 'OFFLOADED' }), facts(), now), 'RATE').severity).toBe('CRITICAL');
  });

  it('1b. a rate typed on the trip (no approved rate card) waits for Finance', () => {
    const typed = find(requirementsFor(trip({ rateApprovedAt: null, cargoRateId: null, status: 'ALLOCATED' }), facts(), now), 'RATE');
    expect(typed).toMatchObject({ status: 'PENDING_APPROVAL', department: 'FINANCE', severity: 'CRITICAL', open: true, action: { kind: 'approveTripRate' } });
    expect(find(requirementsFor(trip({ rateApprovedAt: null, cargoRateId: 'card1' }), facts(), now), 'RATE').status).toBe('COMPLETED');
    expect(rateApproved({ rate: 120, rateApprovedAt: null, cargoRateId: null })).toBe(false);
    expect(rateApproved({ rate: null }, true)).toBe(true); // an issued invoice priced it
  });

  it('3. no fuel plan is high before departure and critical on the road', () => {
    expect(find(requirementsFor(trip({ status: 'LOADED', fuelAllocationLitres: null }), facts(), now), 'FUEL_PLAN')).toMatchObject({ severity: 'HIGH', open: true });
    expect(find(requirementsFor(trip({ fuelAllocationLitres: null }), facts(), now), 'FUEL_PLAN').severity).toBe('CRITICAL');
  });

  it('10. a delivered trip below cost is flagged as a loss for Finance', () => {
    const t = trip({ status: 'OFFLOADED', podStatus: 'UPLOADED' });
    const loss = find(requirementsFor(t, facts({ profit: { revenue: 10000, totalCost: 50000, contribution: -40000, marginPct: -400, currency: 'TZS', provisional: true } }), now), 'LOSS');
    expect(loss).toMatchObject({ department: 'FINANCE', severity: 'HIGH', amount: 40000, open: true });
    expect(loss.detail).toMatch(/loss of TZS 40,000 \(-400% margin\)\. Provisional/);
    expect(find(requirementsFor(t, facts({ profit: { contribution: 500, currency: 'TZS' } }), now), 'LOSS')).toBeUndefined();
  });

  it('a changed rate needs approval again; the same rate written again keeps it', async () => {
    const stored = async () => ({ rate: 120, rateBasis: 'PER_TON', currency: 'TZS' });
    const changed = await clearRateApproval({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { rate: 150 } } }, stored);
    expect(changed.args.data).toMatchObject({ rateApprovedAt: null, rateApprovedById: null });
    const same = await clearRateApproval({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { rate: 120, rateBasis: 'PER_TON' } } }, stored);
    expect('rateApprovedAt' in same.args.data).toBe(false);
    const card = await clearRateApproval({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { rate: 150, cargoRateId: 'card1' } } }, stored);
    expect('rateApprovedAt' in card.args.data).toBe(false);
    const finance = await clearRateApproval({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { rate: 150, rateApprovedAt: now } } }, stored);
    expect(finance.args.data.rateApprovedAt).toBe(now);
  });

  it('2. a trip with no planned expenses asks Operations to plan them', () => {
    expect(find(requirementsFor(trip(), facts({ planned: [] }), now), 'EXPENSE_PLAN')).toMatchObject({ status: 'MISSING_INFORMATION', department: 'FLEET' });
  });

  it('4. a truck on the road with no fuel issued and no tank balance is critical for Fuel', () => {
    const r = find(requirementsFor(trip(), facts(), now), 'FUEL_SOURCE');
    expect(r).toMatchObject({ department: 'FUEL', severity: 'CRITICAL', status: 'MISSING_INFORMATION', open: true });
    expect(r.detail).toMatch(/no fuel issued and no tank balance/);
  });

  it('the screenshot: fuel filled on the truck but not linked to the trip is named as such', () => {
    const r = find(requirementsFor(trip({ status: 'ARRIVED' }), facts({ truckFills: [{ litres: 500 }] }), now), 'FUEL_SOURCE');
    expect(r.detail).toMatch(/500 L was filled on this truck during the trip but is not linked/);
    expect(r.severity).toBe('MEDIUM');
  });

  it('a recorded tank balance covering the plan is a verified fuel source', () => {
    expect(find(requirementsFor(trip(), facts({ openingTank: 1700 }), now), 'FUEL_SOURCE').status).toBe('COMPLETED');
    expect(find(requirementsFor(trip(), facts({ fills: [{ litres: 1650, totalAmount: 5000000 }] }), now), 'FUEL_SOURCE').status).toBe('COMPLETED');
  });

  it('5. reaching offloading with approved but unpaid mileage is high for Treasury', () => {
    const r = find(requirementsFor(trip({ status: 'OFFLOADING' }), facts({ earnings: [{ kind: 'ONGOING_MILEAGE', status: 'APPROVED', amount: 300000 }] }), now), 'MILEAGE_OUT');
    expect(r).toMatchObject({ department: 'TREASURY', status: 'AWAITING_PAYMENT', severity: 'HIGH', amount: 300000 });
  });

  it('mileage never worked out is raised for Operations', () => {
    expect(find(requirementsFor(trip({ status: 'LOADED' }), facts({ earnings: [] }), now), 'MILEAGE_OUT')).toMatchObject({ department: 'FLEET', status: 'MISSING_INFORMATION' });
  });

  it('6. delivered with no proof of delivery', () => {
    expect(find(requirementsFor(trip({ status: 'OFFLOADED' }), facts(), now), 'POD')).toMatchObject({ status: 'MISSING_INFORMATION', severity: 'HIGH' });
  });

  it('7. delivered and not invoiced goes overdue after three days', () => {
    const r = find(requirementsFor(trip({ status: 'OFFLOADED', offloadedAt: new Date(now - 5 * DAY) }), facts(), now), 'INVOICE');
    expect(r).toMatchObject({ department: 'FINANCE', status: 'OVERDUE', severity: 'HIGH' });
    const issued = find(requirementsFor(trip({ status: 'OFFLOADED' }), facts({ invoiceLines: [{ invoice: { status: 'ISSUED', number: 'INV-1', total: 3000 } }] }), now), 'INVOICE');
    expect(issued.status).toBe('COMPLETED');
  });

  it('8. approved but unpaid expenses wait on Treasury; 9. spending over budget is flagged', () => {
    const reqs = requirementsFor(trip(), facts({ expenses: [{ category: 'TOLL', status: 'APPROVED', amount: 80000 }] }), now);
    expect(find(reqs, 'EXPENSE_PAYMENT')).toMatchObject({ department: 'TREASURY', amount: 80000 });
    expect(find(reqs, 'EXPENSE_BUDGET')).toMatchObject({ amount: 30000 });
  });

  it('18. missing information is never counted as done', () => {
    const reqs = requirementsFor(trip({ rate: null, status: 'OFFLOADED' }), facts({ planned: [] }), now);
    const s = summarise(trip({ rate: null, status: 'OFFLOADED' }), reqs, facts({ planned: [] }));
    expect(s.readinessPct).toBeLessThan(100);
    expect(s.billing).toBe('RATE_MISSING');
    expect(s.health).toBe('CRITICAL');
  });
});

describe('after Finance closes a trip', () => {
  it('shows what is still missing as history, never as an open item', () => {
    const t = trip({ status: 'COMPLETED', rate: null });
    const f = facts({ review: { status: 'RECONCILED' } });
    const reqs = requirementsFor(t, f, now);
    expect(reqs.filter((r) => r.open)).toEqual([]);
    expect(find(reqs, 'RATE')).toMatchObject({ status: 'CLOSED_INCOMPLETE', severity: 'INFO', action: null });
    expect(summarise(t, reqs, f)).toMatchObject({ financial: 'FINANCIALLY_CLOSED', closedIncomplete: expect.any(Number) });
  });

  it('an issued invoice counts as the trip being priced', () => {
    const r = find(requirementsFor(trip({ rate: null, status: 'OFFLOADED' }), facts({ invoiceLines: [{ invoice: { status: 'ISSUED' } }] }), now), 'RATE');
    expect(r).toMatchObject({ status: 'COMPLETED', detail: 'Priced on the issued invoice' });
  });
});

describe('derived statuses', () => {
  it('keeps operational, fuel, expense, billing and financial status separate', () => {
    const t = trip({ status: 'OFFLOADED', podStatus: 'UPLOADED', offloadedTonnes: 25 });
    const f = facts({ fills: [{ litres: 1650, reconciled: false }], expenses: [{ category: 'TOLL', status: 'PAID', amount: 50000 }] });
    const s = summarise(t, requirementsFor(t, f, now), f);
    expect(s).toMatchObject({ operational: 'DELIVERED', fuel: 'RECONCILIATION_PENDING', expense: 'RECONCILIATION_PENDING', billing: 'READY_FOR_BILLING', financial: 'PENDING_BILLING' });
    expect(operationalStatus('ALLOCATED')).toBe('AWAITING_DISPATCH');
  });
});

describe('tracked actions', () => {
  beforeEach(() => { db.actions.length = 0; db.created.length = 0; });

  it('raises one action per open requirement, never twice, and 15. closes it once the requirement is met', async () => {
    const t = trip();
    const missing = [{ trip: t, requirements: requirementsFor(t, facts(), now) }];
    await syncActions(missing);
    await syncActions(missing);
    const fuel = db.actions.filter((a) => a.actionCode === 'TRIP_CONTROL_FUEL_SOURCE');
    expect(fuel).toHaveLength(1);
    expect(fuel[0]).toMatchObject({ targetModule: 'FUEL', priority: 'CRITICAL', tripId: 't2' });

    const fixed = [{ trip: t, requirements: requirementsFor(t, facts({ fills: [{ litres: 1650 }] }), now) }];
    const r = await syncActions(fixed);
    expect(r.closed).toBeGreaterThan(0);
    expect(fuel[0].status).toBe('VERIFIED');
  });

  it('raises the priority as the trip moves on, without a second action', async () => {
    const loaded = trip({ status: 'LOADED' });
    await syncActions([{ trip: loaded, requirements: requirementsFor(loaded, facts(), now) }]);
    const moving = trip({ status: 'IN_TRANSIT' });
    await syncActions([{ trip: moving, requirements: requirementsFor(moving, facts(), now) }]);
    const fuel = db.actions.filter((a) => a.actionCode === 'TRIP_CONTROL_FUEL_SOURCE');
    expect(fuel).toHaveLength(1);
    expect(fuel[0].priority).toBe('CRITICAL');
  });
});

describe('re-checking on change', () => {
  it('finds the trips a write touches', () => {
    expect(tripsTouched({ model: 'FuelTransaction', action: 'create', args: { data: { tripId: 't2' } } }, { tripId: 't2' })).toEqual(['t2']);
    expect(tripsTouched({ model: 'Trip', action: 'update', args: { where: { id: 't2' } } }, { id: 't2' })).toEqual(['t2']);
    expect(tripsTouched({ model: 'Trip', action: 'findMany', args: {} }, [])).toEqual([]);
    expect(tripsTouched({ model: 'Vehicle', action: 'update', args: {} }, {})).toEqual([]);
  });
});
