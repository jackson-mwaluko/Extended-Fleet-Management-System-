import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ expenses: new Map(), history: [], planned: [] }));

vi.mock('../src/config/prisma.js', () => ({
  default: {
    trip: { findFirst: vi.fn(async ({ where }) => (where.id === 't1' ? { id: 't1', vehicleId: 'v1', driverId: 'd1', routeId: 'r1' } : null)) },
    expenseCategoryConfig: { findMany: vi.fn(async () => []) },
    tripPlannedCharge: { findMany: vi.fn(async ({ where }) => db.planned.filter((c) => c.tripId === where.tripId && where.OR.some((o) => o.categoryCode === c.categoryCode))) },
    tripExpense: {
      findUnique: vi.fn(async ({ where }) => db.expenses.get(where.id) || null),
      findFirst: vi.fn(async ({ where }) => {
        const rows = [...db.expenses.values()].filter((e) => e.companyId === where.companyId && e.status !== 'REJECTED' && (!where.NOT || e.id !== where.NOT.id));
        return rows.find((e) => where.OR.some((o) => (o.receiptKey && o.receiptKey === e.receiptKey)
          || (o.tripId && o.tripId === e.tripId && o.category === e.category && o.categoryCode === e.categoryCode && Number(o.amount) === Number(e.amount)))) || null;
      }),
      create: vi.fn(async ({ data }) => { const row = { id: `e${db.expenses.size + 1}`, createdAt: new Date(), ...data }; db.expenses.set(row.id, row); return row; }),
      update: vi.fn(async ({ where, data }) => { const row = { ...db.expenses.get(where.id), ...data }; db.expenses.set(where.id, row); return row; }),
      aggregate: vi.fn(async ({ where }) => ({ _sum: { amount: [...db.expenses.values()].filter((e) => e.tripId === where.tripId && !where.status.notIn.includes(e.status) && where.OR.some((o) => o.categoryCode === e.categoryCode)).reduce((s, e) => s + Number(e.amount), 0) } })),
      // Status changes are conditional (only if the status is still what was read).
      updateMany: vi.fn(async ({ where, data }) => {
        const row = db.expenses.get(where.id);
        if (!row || (where.status !== undefined && row.status !== where.status)) return { count: 0 };
        db.expenses.set(where.id, { ...row, ...data });
        return { count: 1 };
      }),
    },
    tripExpenseHistory: { create: vi.fn(async ({ data }) => { db.history.push(data); return data; }) },
    activityLog: { create: vi.fn(async () => ({})) },
  },
}));
// The approval chain has its own tests (approvals.chain.test.js); here we check the controller hands over to it.
const chain = vi.hoisted(() => ({
  onSubmitted: vi.fn(async () => {}),
  statesFor: vi.fn(async () => new Map()),
  approveExpense: vi.fn(async (id) => ({ id, status: 'COORDINATOR_APPROVED' })),
  returnExpense: vi.fn(async (id, user, { reject, reason }) => {
    if (reject && !reason) { const e = new Error('Give a reason when rejecting an expense'); e.statusCode = 400; throw e; }
    return { id, status: reject ? 'REJECTED' : 'RETURNED' };
  }),
}));
vi.mock('../src/services/approvals/chain.service.js', () => chain);
vi.mock('../src/utils/fleetAccess.js', () => ({ canAccessFleetCompany: vi.fn(async () => true), fleetScopeWhere: vi.fn(async () => ({})) }));

const fleet = await import('../src/controllers/fleet/financeController.js');

const run = (handler, req) => new Promise((resolve) => {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(body) { resolve({ status: this.statusCode, body }); } };
  handler({ params: {}, query: {}, body: {}, ip: '::1', actingCompanyId: 'cA', ...req }, res, (err) => resolve({ error: err }));
});
const tm = (id = 'u1') => ({ id, role: 'TRANSPORT_MANAGER', companyId: 'cA' });

beforeEach(() => { db.expenses.clear(); db.history.length = 0; db.planned = []; });

describe('trip expenses (extended)', () => {
  it('records the configurable category, links trip truck/driver/route and writes history', async () => {
    const { status, body } = await run(fleet.createExpense, { user: tm(), body: { tripId: 't1', categoryCode: 'LASHING', amount: 45000, payee: 'Port gang', paymentMethod: 'cash', expenseDate: '2026-11-20', submit: true } });
    expect(status).toBe(201);
    expect(body.data).toMatchObject({ category: 'OTHER', categoryCode: 'LASHING', vehicleId: 'v1', driverId: 'd1', routeId: 'r1', paymentMethod: 'CASH', status: 'SUBMITTED', payee: 'Port gang' });
    expect(db.history).toEqual([expect.objectContaining({ action: 'CREATE', toStatus: 'SUBMITTED' })]);
    expect(chain.onSubmitted).toHaveBeenCalledWith(expect.objectContaining({ id: body.data.id }), 'u1');
  });

  it('keeps what the plan had left for the category, and the emergency flag, for the approvers', async () => {
    db.planned = [{ tripId: 't1', categoryCode: 'TOLL', plannedAmount: 30000, currency: 'TZS' }];
    const first = await run(fleet.createExpense, { user: tm(), body: { tripId: 't1', categoryCode: 'TOLL', amount: 20000, submit: true } });
    if (first.error) throw first.error;
    expect(first.body.data).toMatchObject({ plannedAmount: 30000, isEmergency: false });
    const second = await run(fleet.createExpense, { user: tm(), body: { tripId: 't1', categoryCode: 'TOLL', amount: 25000, expenseDate: '2026-11-21', submit: true, isEmergency: true } });
    if (second.error) throw second.error;
    expect(second.body.data).toMatchObject({ plannedAmount: 10000, isEmergency: true });
    // Nothing planned for it: an additional expense, no plan figure.
    const extra = await run(fleet.createExpense, { user: tm(), body: { tripId: 't1', categoryCode: 'LASHING', amount: 90000, submit: true } });
    if (extra.error) throw extra.error;
    expect(extra.body.data.plannedAmount).toBeNull();
  });

  it('refuses a duplicate of the same trip, category, amount and day', async () => {
    await run(fleet.createExpense, { user: tm(), body: { tripId: 't1', categoryCode: 'TOLL', amount: 10000, expenseDate: '2026-11-20' } });
    const dup = await run(fleet.createExpense, { user: tm(), body: { tripId: 't1', categoryCode: 'TOLL', amount: 10000, expenseDate: '2026-11-20' } });
    expect(dup.error.statusCode).toBe(409);
  });

  it('allows edits before approval, keeps what changed, and locks after', async () => {
    const { body } = await run(fleet.createExpense, { user: tm(), body: { tripId: 't1', categoryCode: 'MEALS', amount: 20000 } });
    const edit = await run(fleet.updateExpense, { user: tm(), params: { id: body.data.id }, body: { amount: 25000, note: 'second meal' } });
    expect(Number(edit.body.data.amount)).toBe(25000);
    expect(db.history.at(-1)).toMatchObject({ action: 'EDIT', changes: { amount: { from: '20000', to: '25000' } }, note: 'second meal' });
    db.expenses.set(body.data.id, { ...db.expenses.get(body.data.id), status: 'APPROVED' });
    const locked = await run(fleet.updateExpense, { user: tm(), params: { id: body.data.id }, body: { amount: 1 } });
    expect(locked.error.statusCode).toBe(409);
  });

  it('hands approve, return and reject to the approval chain', async () => {
    const { body } = await run(fleet.createExpense, { user: tm('creator'), body: { tripId: 't1', categoryCode: 'PARKING', amount: 5000, submit: true } });
    const ok = await run(fleet.transitionExpense, { user: tm('reviewer'), params: { id: body.data.id }, body: { to: 'MANAGER_APPROVED', note: 'fine' } });
    expect(chain.approveExpense).toHaveBeenCalledWith(body.data.id, expect.objectContaining({ id: 'reviewer' }), expect.objectContaining({ note: 'fine' }));
    expect(ok.body.data.status).toBe('COORDINATOR_APPROVED');
    const noReason = await run(fleet.transitionExpense, { user: tm('reviewer'), params: { id: body.data.id }, body: { to: 'REJECTED' } });
    expect(noReason.error.statusCode).toBe(400);
    const returned = await run(fleet.transitionExpense, { user: tm('reviewer'), params: { id: body.data.id }, body: { to: 'RETURNED' } });
    expect(returned.body.data.status).toBe('RETURNED');
  });

  it('rejects inactive or unknown categories', async () => {
    const bad = await run(fleet.createExpense, { user: tm(), body: { tripId: 't1', categoryCode: 'NOPE', amount: 1 } });
    expect(bad.error.statusCode).toBe(400);
  });
});
