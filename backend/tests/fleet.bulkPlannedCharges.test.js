import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  trips: [
    { id: 't1', companyId: 'c1', routeId: 'r1', vehicleId: 'v1', driverId: 'd1', status: 'IN_TRANSIT' },
    { id: 't2', companyId: 'c1', routeId: 'r1', vehicleId: 'v2', driverId: 'd2', status: 'IN_TRANSIT' },
  ],
  charges: [
    { id: 'ch1', routeId: 'r1', code: 'WEIGHBRIDGE', label: 'Mikese weighbridge', basis: 'PER_TRIP', amount: 10000, currency: 'TZS', isActive: true },
    { id: 'ch2', routeId: 'r1', code: 'WEIGHBRIDGE', label: 'Axle load fee', basis: 'PER_TONNE', amount: 300, currency: 'TZS', isActive: true },
  ],
  expenses: [],
  tripWhere: null,
}));
vi.mock('../src/config/prisma.js', () => ({
  default: {
    trip: { findMany: vi.fn(async ({ where }) => { db.tripWhere = where; return db.trips.filter((t) => !where.id?.in || where.id.in.includes(t.id)); }) },
    routeChargeTemplate: { findFirst: vi.fn(async ({ where }) => db.charges.find((c) => c.id === where.id && c.routeId === where.routeId) || null) },
    tripExpense: {
      findFirst: vi.fn(async ({ where }) => db.expenses.find((e) => e.tripId === where.tripId && e.routeChargeId === where.routeChargeId) || null),
      create: vi.fn(async ({ data }) => { const row = { id: `e${db.expenses.length + 1}`, ...data }; db.expenses.push(row); return row; }),
    },
    tripExpenseHistory: { create: vi.fn(async () => ({})) },
    employee: { findFirst: vi.fn(async () => null) },
  },
}));
const prismaMod = await import('../src/config/prisma.js');
prismaMod.default.$transaction = async (fn) => fn(prismaMod.default);
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/utils/fleetAccess.js', async (orig) => ({ ...(await orig()), fleetScopeWhere: vi.fn(async () => ({ companyId: 'c1' })) }));
vi.mock('../src/services/finance/expenseCategories.js', () => ({
  loadExpenseCategories: vi.fn(async () => []),
  resolveCategory: vi.fn((_c, { categoryCode }) => ({ category: 'OTHER', categoryCode })),
}));

const { postPlannedCharges } = await import('../src/controllers/fleet/financeController.js');

const run = async (body) => {
  let json; let status; let error;
  const res = { status: (s) => { status = s; return res; }, json: (b) => { json = b; return res; } };
  await new Promise((resolve) => {
    postPlannedCharges({ body, user: { id: 'u1', role: 'FLEET_MANAGER' }, ip: '::1' }, res, (e) => { error = e; resolve(); });
    setTimeout(resolve, 50);
  });
  return { data: json?.data, status, error };
};

describe('posting planned charges for many trucks', () => {
  it('records each at the planned amount for one approval, and reports what it could not post', async () => {
    db.expenses = [];
    const { data, status } = await run({
      items: [
        { tripId: 't1', routeChargeId: 'ch1' }, { tripId: 't2', routeChargeId: 'ch1' },
        { tripId: 't2', routeChargeId: 'ch1' }, // picked twice
        { tripId: 't1', routeChargeId: 'ch2' }, // priced per tonne
        { tripId: 'tX', routeChargeId: 'ch1' }, // not an active trip in scope
      ],
      expenseDate: '2026-11-29', paymentMethod: 'mobile_money', payee: 'TANROADS',
    });
    expect(status).toBe(201);
    expect(data.posted.map((p) => p.tripId)).toEqual(['t1', 't2']);
    expect(db.expenses[0]).toMatchObject({ tripId: 't1', vehicleId: 'v1', driverId: 'd1', routeChargeId: 'ch1', status: 'SUBMITTED', amount: 10000, currency: 'TZS', paymentMethod: 'MOBILE_MONEY', payee: 'TANROADS', categoryCode: 'WEIGHBRIDGE' });
    expect(data.skipped.map((s) => s.reason)).toEqual([
      'Mikese weighbridge is already recorded on this shipment',
      'Axle load fee depends on the load: add it on the shipment with the amount paid',
      'Trip not found, not active, or not one of your trucks',
    ]);
    expect(db.tripWhere).toMatchObject({ companyId: 'c1', deletedAt: null, routeId: { not: null } });
  });

  it('needs at least one charge and a known payment method', async () => {
    expect((await run({ items: [] })).error.message).toMatch(/at least one/);
    expect((await run({ items: [{ tripId: 't1', routeChargeId: 'ch1' }], paymentMethod: 'GOLD' })).error.message).toMatch(/Payment method/);
  });
});
