import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ settings: new Map(), expenses: new Map(), history: [], users: [], notes: [] }));
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 11, 1) + (clock += 60_000));

vi.mock('../src/config/prisma.js', () => ({
  default: {
    setting: {
      findUnique: vi.fn(async ({ where }) => (db.settings.has(where.key) ? { key: where.key, value: db.settings.get(where.key) } : null)),
      upsert: vi.fn(async ({ where, create }) => { db.settings.set(where.key, create.value); return create; }),
    },
    tripExpense: {
      findUnique: vi.fn(async ({ where }) => db.expenses.get(where.id) || null),
      findMany: vi.fn(async ({ where }) => [...db.expenses.values()].filter((e) => where.status.in.includes(e.status))),
      updateMany: vi.fn(async ({ where, data }) => {
        const row = db.expenses.get(where.id);
        if (!row || row.status !== where.status || +row.updatedAt !== +where.updatedAt) return { count: 0 };
        db.expenses.set(where.id, { ...row, ...data, updatedAt: tick() });
        return { count: 1 };
      }),
    },
    tripExpenseHistory: {
      create: vi.fn(async ({ data }) => { const row = { ...data, createdAt: tick() }; db.history.push(row); return row; }),
      findMany: vi.fn(async ({ where }) => db.history.filter((h) => where.expenseId.in.includes(h.expenseId))),
    },
    user: {
      findMany: vi.fn(async ({ where }) => db.users.filter((u) => (!where.id || where.id.in.includes(u.id)) && (!where.role || where.role.in.includes(u.role)))),
    },
    trip: {
      findUnique: vi.fn(async () => ({ number: 'TRIP-1' })),
      findMany: vi.fn(async () => [{ id: 't1', number: 'TRIP-1' }]),
    },
  },
}));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { db.notes.push(n); return n; }) }));
vi.mock('../src/utils/companyScope.js', () => ({ accessibleCompanyIds: vi.fn(async () => ['cA']) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
// 1 USD = 2,700 TZS
vi.mock('../src/services/finance/ledger.service.js', () => ({
  converterFor: vi.fn(async (_c, target) => ({
    currency: target || 'TZS',
    convert: (amount, from) => { const tzs = from === 'USD' ? amount * 2700 : amount; return (target || 'TZS') === 'USD' ? tzs / 2700 : tzs; },
  })),
}));

const svc = await import('../src/services/approvals/chain.service.js');

const u = (id, role) => ({ id, role, firstName: id, lastName: '', email: `${id}@x`, companyId: 'cA' });
const people = { tc: u('tc', 'TRANSPORT_COORDINATOR'), om: u('om', 'OPERATIONS_MANAGER'), fm: u('fm', 'FINANCE_MANAGER'), gcfo: u('gcfo', 'GCFO'), dir: u('dir', 'EMPLOYEE'), boss: u('boss', 'GENERAL_MANAGER'), driver: u('driver', 'DRIVER'), sa: u('sa', 'SUPER_ADMIN') };
const expense = (id, amount, currency = 'TZS') => {
  const row = { id, companyId: 'cA', tripId: 't1', amount, currency, status: 'SUBMITTED', createdById: 'driver', createdAt: tick(), updatedAt: tick(), description: 'Parking' };
  db.expenses.set(id, row);
  return row;
};

beforeEach(() => {
  db.settings.clear(); db.expenses.clear(); db.history.length = 0; db.notes.length = 0;
  db.users = Object.values(people);
});

describe('approval chain', () => {
  it('by default runs Coordinator → Operations Manager → Finance, one level each, recording who and when', async () => {
    const e = expense('e1', 50000);
    await svc.onSubmitted(e, 'driver');
    expect(db.notes.map((n) => n.userId)).toEqual(['tc']);

    // The OM cannot jump the Coordinator's level.
    await expect(svc.approveExpense('e1', people.om)).rejects.toMatchObject({ statusCode: 403 });
    expect((await svc.approveExpense('e1', people.tc)).status).toBe('COORDINATOR_APPROVED');
    expect(db.notes.at(-1)).toMatchObject({ userId: 'om', title: expect.stringContaining('step 2 of 3') });
    expect((await svc.approveExpense('e1', people.om)).status).toBe('MANAGER_APPROVED');
    // Finance level: Finance Manager or GCFO, both told.
    expect(db.notes.slice(-2).map((n) => n.userId).sort()).toEqual(['fm', 'gcfo']);
    expect((await svc.approveExpense('e1', people.gcfo)).status).toBe('APPROVED');
    expect(db.notes.at(-1)).toMatchObject({ userId: 'driver', title: 'Trip expense approved' });

    const st = (await svc.statesFor([db.expenses.get('e1')])).get('e1');
    expect(st.approvals.map((a) => [a.level, a.by.id])).toEqual([['Transport Coordinator', 'tc'], ['Operations Manager', 'om'], ['Finance Manager or Group CFO', 'gcfo']]);
    expect(st.approvals.every((a) => a.at instanceof Date)).toBe(true);
    expect(st.waitingFor).toBeNull();
  });

  it('picks the band by amount, converts other currencies, and lets named people (a Director) approve', async () => {
    await svc.saveChain('cA', {
      currency: 'TZS',
      bands: [
        { upTo: 1000, levels: [{ roles: ['OPERATIONS_MANAGER'] }] },
        { upTo: null, levels: [{ roles: ['OPERATIONS_MANAGER'] }, { roles: ['DIRECTOR'], userIds: ['dir'] }] },
      ],
    }, people.sa);
    const small = expense('s1', 900);
    await svc.onSubmitted(small, 'driver');
    expect((await svc.approveExpense('s1', people.om)).status).toBe('APPROVED');

    const big = expense('b1', 1, 'USD'); // 2,700 TZS: the upper band
    await svc.onSubmitted(big, 'driver');
    await svc.approveExpense('b1', people.om);
    expect(db.notes.at(-1)).toMatchObject({ userId: 'dir' });
    await expect(svc.approveExpense('b1', people.fm)).rejects.toMatchObject({ statusCode: 403 });
    expect((await svc.approveExpense('b1', people.dir)).status).toBe('APPROVED');
  });

  it('keeps the levels it was submitted under when the settings change later', async () => {
    const e = expense('k1', 5000);
    await svc.onSubmitted(e, 'driver');
    await svc.saveChain('cA', { bands: [{ upTo: null, levels: [{ roles: ['GCEO'] }] }] }, people.sa);
    expect((await svc.approveExpense('k1', people.tc)).status).toBe('COORDINATOR_APPROVED');
  });

  it('lets an emergency approver act at any level, marked as such; nobody approves twice or their own', async () => {
    await svc.saveChain('cA', { bands: [{ upTo: null, levels: [{ roles: ['OPERATIONS_MANAGER'] }, { roles: ['FINANCE_MANAGER'] }] }], emergency: { userIds: ['boss'] } }, people.sa);
    const e = expense('x1', 5000);
    await svc.onSubmitted(e, 'driver');
    await svc.approveExpense('x1', people.boss);
    expect(db.history.at(-1)).toMatchObject({ action: 'APPROVE_STEP', changes: expect.objectContaining({ emergency: true, step: 1 }) });

    const own = { ...expense('x2', 5000), createdById: 'om' };
    db.expenses.set('x2', own);
    await svc.onSubmitted(own, 'om');
    await expect(svc.approveExpense('x2', people.om)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('sends an expense over its plan one band up, and shows planned vs asked in the inbox', async () => {
    await svc.saveChain('cA', {
      bands: [
        { upTo: 1000, levels: [{ roles: ['OPERATIONS_MANAGER'] }] },
        { upTo: null, levels: [{ roles: ['OPERATIONS_MANAGER'] }, { roles: ['FINANCE_MANAGER'] }] },
      ],
    }, people.sa);
    const within = { ...expense('p1', 800), plannedAmount: 900 };
    db.expenses.set('p1', within);
    await svc.onSubmitted(within, 'driver');
    expect((await svc.approveExpense('p1', people.om)).status).toBe('APPROVED');

    const over = { ...expense('p2', 800), plannedAmount: 500 };
    db.expenses.set('p2', over);
    await svc.onSubmitted(over, 'driver');
    expect(db.history.at(-1).changes).toMatchObject({ overPlan: true, plannedAmount: 500, escalated: true });
    const { others, mine } = await svc.approvalsInbox(people.om);
    expect([...mine, ...others].find((x) => x.id === 'p2')).toMatchObject({ plannedAmount: 500, overPlan: true, isEmergency: false, total: 2 });
    expect((await svc.approveExpense('p2', people.om)).status).toBe('COORDINATOR_APPROVED');
    expect((await svc.approveExpense('p2', people.fm)).status).toBe('APPROVED');
    expect(svc.overPlan({ amount: 500, plannedAmount: 500 })).toBe(false);
    expect(svc.overPlan({ amount: 500, plannedAmount: null })).toBe(false);
  });

  it('an emergency goes to the emergency approvers at once; their approval completes it and the skipped levels are told', async () => {
    await svc.saveChain('cA', { bands: [{ upTo: null, levels: [{ roles: ['TRANSPORT_COORDINATOR'] }, { roles: ['OPERATIONS_MANAGER'] }, { roles: ['FINANCE_MANAGER'] }] }], emergency: { userIds: ['boss'] } }, people.sa);
    const e = { ...expense('em1', 250000), isEmergency: true, description: 'Tyre burst' };
    db.expenses.set('em1', e);
    await svc.onSubmitted(e, 'driver');
    expect(db.notes.some((n) => n.userId === 'boss' && /Emergency/.test(n.title))).toBe(true);
    db.notes.length = 0;
    expect((await svc.approveExpense('em1', people.boss)).status).toBe('APPROVED');
    expect(db.history.at(-1).changes).toMatchObject({ emergency: true, completesEmergency: true });
    const told = db.notes.filter((n) => /for your review/.test(n.title)).map((n) => n.userId).sort();
    expect(told).toEqual(['fm', 'om', 'tc']);
    expect(db.notes.find((n) => n.userId === 'driver').message).toMatch(/emergency/);

    // Not marked emergency: the emergency approver still moves it one level only.
    const plain = expense('em2', 250000);
    await svc.onSubmitted(plain, 'driver');
    expect((await svc.approveExpense('em2', people.boss)).status).toBe('COORDINATOR_APPROVED');
  });

  it('returns only from the level it waits at, and rejecting needs a reason', async () => {
    const e = expense('r1', 5000);
    await svc.onSubmitted(e, 'driver');
    await expect(svc.returnExpense('r1', people.fm, {})).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.returnExpense('r1', people.tc, { reject: true })).rejects.toMatchObject({ statusCode: 400 });
    expect((await svc.returnExpense('r1', people.tc, { reason: 'no receipt' })).status).toBe('RETURNED');
    expect(db.notes.at(-1)).toMatchObject({ userId: 'driver', title: 'Trip expense returned to you' });
  });

  it('lists what waits for me, and for whom the rest waits', async () => {
    await svc.onSubmitted(expense('i1', 5000), 'driver');
    const tcBox = await svc.approvalsInbox(people.tc);
    expect(tcBox.mine.map((x) => x.id)).toEqual(['i1']);
    const fmBox = await svc.approvalsInbox(people.fm);
    expect(fmBox.mine).toEqual([]);
    expect(fmBox.others[0]).toMatchObject({ id: 'i1', tripNumber: 'TRIP-1', waitingFor: { label: 'Transport Coordinator', people: [expect.objectContaining({ id: 'tc' })] } });
  });

  it('refuses a chain without levels or a Director without names', () => {
    expect(() => svc.normaliseChain({ bands: [{ upTo: null, levels: [] }] })).toThrow(/at least one approval level/);
    expect(() => svc.normaliseChain({ bands: [{ upTo: null, levels: [{ roles: ['DIRECTOR'] }] }] })).toThrow(/name the Director/);
  });
});
