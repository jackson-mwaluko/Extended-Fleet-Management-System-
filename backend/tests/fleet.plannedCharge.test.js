import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ charge: null, already: null, created: null, history: null, dupChecked: false }));
vi.mock('../src/config/prisma.js', () => ({
  default: {
    trip: { findFirst: vi.fn(async () => ({ id: 't1', vehicleId: 'v1', driverId: 'd1', routeId: 'r1' })) },
    routeChargeTemplate: { findFirst: vi.fn(async ({ where }) => (db.charge && where.id === db.charge.id && where.routeId === 'r1' ? db.charge : null)) },
    tripExpense: {
      findFirst: vi.fn(async ({ where }) => { if (where.routeChargeId) return db.already; db.dupChecked = true; return null; }),
      create: vi.fn(async ({ data }) => { db.created = data; return { id: 'e1', ...data }; }),
    },
    tripExpenseHistory: { create: vi.fn(async ({ data }) => { db.history = data; return data; }) },
  },
}));
// Transactions run against the same double; the row lock is a no-op here.
const prismaMod = await import('../src/config/prisma.js');
prismaMod.default.$transaction = async (fn) => fn(prismaMod.default);
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/finance/expenseCategories.js', () => ({
  loadExpenseCategories: vi.fn(async () => [{ code: 'TOLL_GATE', category: 'TOLL', isActive: true }]),
  resolveCategory: vi.fn((_c, { categoryCode }) => ({ category: 'TOLL', categoryCode })),
}));
vi.mock('../src/utils/fleetAccess.js', async (orig) => ({ ...(await orig()), canAccessFleetCompany: vi.fn(async () => true) }));

const { createExpense, paysPlannedCharge } = await import('../src/controllers/fleet/financeController.js');

const run = async (body) => {
  Object.assign(db, { created: null, history: null, dupChecked: false });
  let status; let error;
  const res = { status: (s) => { status = s; return res; }, json: () => res };
  await new Promise((resolve) => {
    createExpense({ body: { companyId: 'c1', tripId: 't1', ...body }, user: { id: 'u1', role: 'FLEET_MANAGER' }, ip: '::1' }, res, (e) => { error = e; resolve(); });
    setTimeout(resolve, 40);
  });
  return { status, error };
};

describe('paying a planned route charge', () => {
  it('goes to one approval (not straight to paid) when recorded at the planned amount', async () => {
    db.charge = { id: 'ch1', routeId: 'r1', label: 'Kibaha toll gate', basis: 'PER_TRIP', amount: 20000, currency: 'TZS', isActive: true };
    db.already = null;
    const { status, error } = await run({ routeChargeId: 'ch1', categoryCode: 'TOLL_GATE', amount: 20000, currency: 'TZS', submit: true });
    expect(error).toBeUndefined();
    expect(status).toBe(201);
    expect(db.created).toMatchObject({ status: 'SUBMITTED', routeChargeId: 'ch1', tripId: 't1', vehicleId: 'v1', driverId: 'd1' });
    expect(db.history.note).toMatch(/one approval before payment/);
    expect(db.dupChecked).toBe(false);
  });

  it('goes for approval when the amount paid differs', async () => {
    db.already = null;
    await run({ routeChargeId: 'ch1', categoryCode: 'TOLL_GATE', amount: 25000, currency: 'TZS', submit: true });
    expect(db.created).toMatchObject({ status: 'SUBMITTED', routeChargeId: 'ch1' });
  });

  it('refuses a charge already recorded on the shipment, or one not on its route', async () => {
    db.already = { id: 'e0' };
    expect((await run({ routeChargeId: 'ch1', categoryCode: 'TOLL_GATE', amount: 20000, submit: true })).error.message).toMatch(/already recorded/);
    db.already = null;
    expect((await run({ routeChargeId: 'nope', categoryCode: 'TOLL_GATE', amount: 20000, submit: true })).error.message).toMatch(/not on this shipment's route/);
    expect(db.created).toBeNull();
  });

  it('only fixed charges at their exact amount and currency count as planned', () => {
    const c = { basis: 'PER_TRIP', amount: 50, currency: 'USD' };
    expect(paysPlannedCharge(c, { amount: 50, currency: 'USD' })).toBe(true);
    expect(paysPlannedCharge(c, { amount: 50, currency: 'TZS' })).toBe(false);
    expect(paysPlannedCharge({ ...c, basis: 'PER_TONNE' }, { amount: 50, currency: 'USD' })).toBe(false);
    expect(paysPlannedCharge({ ...c, basis: 'PER_CROSSING' }, { amount: 50, currency: 'USD' })).toBe(true);
  });
});
