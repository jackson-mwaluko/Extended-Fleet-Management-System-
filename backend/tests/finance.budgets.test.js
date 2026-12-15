import { beforeEach, describe, expect, it, vi } from 'vitest';

// Versioned annual budgets (Finance assessment 2026-12-13).
const db = vi.hoisted(() => {
  const budgets = new Map();
  const lines = [];
  const tx = {
    finBudget: {
      findFirst: vi.fn(async ({ where }) => [...budgets.values()].filter((b) => b.companyId === where.companyId && b.fiscalYear === where.fiscalYear && (!where.status || b.status === where.status)).sort((a, b) => b.version - a.version)[0] || null),
      findUnique: vi.fn(async ({ where }) => (budgets.has(where.id) ? { ...budgets.get(where.id), lines: lines.filter((l) => l.budgetId === where.id) } : null)),
      create: vi.fn(async ({ data }) => { const b = { id: `b${budgets.size + 1}`, status: 'DRAFT', ...data }; budgets.set(b.id, b); return b; }),
      updateMany: vi.fn(async ({ where, data }) => {
        // Like Prisma: nothing to set updates nothing.
        if (!Object.keys(data).length) return { count: 0 };
        let count = 0;
        for (const b of budgets.values()) {
          const match = (where.id === undefined || (typeof where.id === 'string' ? b.id === where.id : b.id !== where.id.not))
            && (!where.status || b.status === where.status) && (!where.companyId || b.companyId === where.companyId) && (!where.fiscalYear || b.fiscalYear === where.fiscalYear)
            && (!where.updatedAt || new Date(b.updatedAt).getTime() === new Date(where.updatedAt).getTime());
          if (match) { Object.assign(b, data); count += 1; }
        }
        return { count };
      }),
      deleteMany: vi.fn(async ({ where }) => { const b = budgets.get(where.id); if (b && b.status === where.status) { budgets.delete(where.id); return { count: 1 }; } return { count: 0 }; }),
      findMany: vi.fn(async () => [...budgets.values()].map((b) => ({ ...b, lines: lines.filter((l) => l.budgetId === b.id) }))),
    },
    finBudgetLine: {
      createMany: vi.fn(async ({ data }) => { lines.push(...data); return { count: data.length }; }),
      deleteMany: vi.fn(async ({ where }) => { for (let i = lines.length - 1; i >= 0; i -= 1) if (lines[i].budgetId === where.budgetId) lines.splice(i, 1); return {}; }),
    },
  };
  return {
    budgets, lines, ...tx,
    finGlAccount: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (fn) => fn(tx)),
    purchaseOrder: { findMany: vi.fn(async () => []) },
    finSupplierBill: { findMany: vi.fn(async () => []) },
    paymentRequest: { findMany: vi.fn(async () => []) },
    user: { findMany: vi.fn(async () => []) },
    setting: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const books = vi.hoisted(() => ({ lines: [] }));
vi.mock('../src/services/finance/statements.service.js', async (orig) => ({ ...(await orig()), loadBooks: vi.fn(async () => ({ lines: books.lines, unconverted: {} })) }));
vi.mock('../src/services/finance/ledger.service.js', () => ({
  converterFor: vi.fn(async () => ({ currency: 'TZS', convert: (v, c) => (c === 'TZS' ? Number(v) : c === 'USD' ? Number(v) * 2500 : null) })),
}));
vi.mock('../src/services/payments/categories.js', () => ({ postingMap: vi.fn(async () => ({ GENERAL: { debit: 'COST:OTHER', credit: 'AP' }, INSURANCE: { debit: 'COST:COMPLIANCE', credit: 'AP' } })) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async (_u, id) => id === 'c1'),
  companyScopeWhere: vi.fn(async () => ({ companyId: 'c1' })),
}));

const svc = await import('../src/services/finance/budgets.service.js');
const ctrl = await import('../src/controllers/finance/budgetsController.js');
const preparer = { id: 'u-prep', role: 'FINANCE_OFFICER', companyId: 'c1' };
const approver = { id: 'u-gcfo', role: 'GCFO', companyId: 'c1' };

beforeEach(() => {
  vi.clearAllMocks();
  db.budgets.clear();
  db.lines.length = 0;
  books.lines = [];
  db.purchaseOrder.findMany.mockResolvedValue([]);
  db.finSupplierBill.findMany.mockResolvedValue([]);
  db.paymentRequest.findMany.mockResolvedValue([]);
});

describe('accounts and lines', () => {
  it('budgets revenue and cost accounts only', () => {
    const keys = svc.budgetAccounts().map((a) => a.key);
    expect(keys).toEqual(expect.arrayContaining(['REVENUE', 'COST:FUEL', 'COST:WORKSHOP', 'PAYROLL_EXPENSE']));
    expect(keys).not.toContain('AR');
    expect(keys).not.toContain('AP');
    expect(keys).not.toContain('FIXED_ASSETS');
  });

  it('cleans lines, dropping zeros and refusing bad ones', () => {
    expect(svc.cleanLines([{ accountKey: 'COST:FUEL', month: 1, amount: '1000' }, { accountKey: 'COST:FUEL', month: 2, amount: 0 }]))
      .toEqual([{ accountKey: 'COST:FUEL', month: 1, amount: 1000, note: null }]);
    expect(() => svc.cleanLines([{ accountKey: 'AR', month: 1, amount: 1 }])).toThrow(/cannot be budgeted/);
    expect(() => svc.cleanLines([{ accountKey: 'REVENUE', month: 13, amount: 1 }])).toThrow(/1 to 12/);
    expect(() => svc.cleanLines([{ accountKey: 'REVENUE', month: 1, amount: -5 }])).toThrow(/zero or more/);
    expect(() => svc.cleanLines([{ accountKey: 'REVENUE', month: 1, amount: 1 }, { accountKey: 'REVENUE', month: 1, amount: 2 }])).toThrow(/twice/);
  });

  it('reads actuals from journal lines with income and costs both positive', () => {
    const act = svc.actualsByMonth([
      { key: 'REVENUE', date: '2026-01-10', dr: 0, cr: 500 },
      { key: 'COST:FUEL', date: '2026-01-12', dr: 200, cr: 0 },
      { key: 'COST:FUEL', date: '2026-02-01', dr: 50, cr: 10 },
      { key: 'AR', date: '2026-01-10', dr: 500, cr: 0 },
      { key: 'COST:FUEL', date: '2025-12-31', dr: 999, cr: 0 },
    ], 2026);
    expect(Object.fromEntries(act)).toEqual({ REVENUE: { 1: 500 }, 'COST:FUEL': { 1: 200, 2: 40 } });
  });

  it('counts the months that have started', () => {
    const now = new Date(2026, 2, 15);
    expect(svc.monthsElapsed(2025, now)).toBe(12);
    expect(svc.monthsElapsed(2026, now)).toBe(3);
    expect(svc.monthsElapsed(2027, now)).toBe(0);
  });
});

describe('budget against actual', () => {
  // Fuel: 100 a month. Revenue: 300 a month. Three months in.
  const plan = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].flatMap((m) => [{ accountKey: 'COST:FUEL', month: m, amount: 100 }, { accountKey: 'REVENUE', month: m, amount: 300 }]);
  const actuals = new Map([['COST:FUEL', { 1: 120, 2: 110, 3: 40 }], ['REVENUE', { 1: 280, 2: 300, 3: 100 }], ['COST:WORKSHOP', { 2: 75 }]]);

  it('works out to-date, forecast and variance, with the right sign for income and costs', () => {
    const r = svc.budgetReport(plan, actuals, new Map([['COST:WORKSHOP', 500]]), 3);
    const fuel = r.rows.find((x) => x.key === 'COST:FUEL');
    // 270 spent; rest of year 9×100 plus 60 unspent of March = 960; forecast 1,230.
    expect(fuel).toMatchObject({ budget: 1200, budgetToDate: 300, actualToDate: 270, forecast: 1230, variance: 30, favourable: false, toDateVariance: -30, toDateFavourable: true, usedPct: 23 });
    expect(fuel.months[3]).toEqual({ month: 4, budget: 100, actual: null });
    const rev = r.rows.find((x) => x.key === 'REVENUE');
    expect(rev).toMatchObject({ actualToDate: 680, forecast: 680 + 2700 + 200, variance: -20, favourable: false });
    // Not budgeted but spent and committed: committed beats a zero budget.
    const ws = r.rows.find((x) => x.key === 'COST:WORKSHOP');
    expect(ws).toMatchObject({ budget: 0, actualToDate: 75, committed: 500, forecast: 575, usedPct: null });
    expect(r.rows.map((x) => x.key)).toEqual(['REVENUE', 'COST:FUEL', 'COST:WORKSHOP']);
    expect(r.totals.net).toEqual({ budget: 2400, budgetToDate: 600, actualToDate: 335, forecast: 3580 - 1805 });
  });

  it('shows the whole year as budget only before it starts', () => {
    const r = svc.budgetReport(plan, new Map(), new Map(), 0);
    const fuel = r.rows.find((x) => x.key === 'COST:FUEL');
    expect(fuel).toMatchObject({ actualToDate: 0, budgetToDate: 0, forecast: 1200, variance: 0, favourable: null });
  });

  it('reports a version with commitments not yet in the journal, never counting them twice', async () => {
    const now = new Date();
    const year = now.getFullYear();
    books.lines = [{ key: 'COST:WORKSHOP', date: new Date(year, 0, 5).toISOString(), dr: 1000, cr: 0 }];
    db.purchaseOrder.findMany.mockResolvedValue([{ number: 'PO-1', total: 1000, currency: 'TZS', lines: [{ quantity: 2, unitCost: 300, postingKey: 'COST:WORKSHOP' }, { quantity: 1, unitCost: 400, postingKey: null }] }]);
    db.finSupplierBill.findMany.mockImplementation(async ({ where }) => (where.purchaseOrderRef
      ? [{ purchaseOrderRef: 'PO-1', amount: 250 }]
      : [{ amount: 90, currency: 'TZS', category: 'ADMINISTRATION', isInventory: false, stockReceiptNo: null }, { amount: 999, currency: 'TZS', category: 'PROCUREMENT', isInventory: false, stockReceiptNo: 'GRN-1' }]));
    db.paymentRequest.findMany.mockResolvedValue([{ totalAmount: 10, currency: 'USD', riskFlags: { category: 'INSURANCE' } }, { totalAmount: 5, currency: 'KES', riskFlags: null }]);
    const r = await svc.budgetVsActual({ companyId: 'c1', fiscalYear: year, currency: 'TZS', lines: [] }, { now });
    const by = Object.fromEntries(r.rows.map((x) => [x.key, x]));
    // PO-1: 25% billed, so 75% of the 600 service line = 450; the stock line is not a cost yet.
    expect(by['COST:WORKSHOP']).toMatchObject({ actualToDate: 1000, committed: 450 });
    expect(by['COST:ADMINISTRATION'].committed).toBe(90);
    expect(by['COST:PROCUREMENT']).toBeUndefined();
    expect(by['COST:COMPLIANCE'].committed).toBe(25000);
    expect(r.unconverted.commitments).toEqual({ KES: 5 });
    const pendingStatuses = db.paymentRequest.findMany.mock.calls[0][0].where.status.in;
    expect(pendingStatuses).not.toContain('APPROVED');
    expect(db.finSupplierBill.findMany.mock.calls.find((c) => !c[0].where.purchaseOrderRef)[0].where.status.in).toEqual(['SUBMITTED', 'VERIFIED']);
  });
});

describe('versions and approval', () => {
  it('numbers versions per company and year, copying or starting from last year', async () => {
    const v1 = await svc.createBudget({ companyId: 'c1', fiscalYear: 2027, start: 'BLANK' }, preparer);
    expect(v1).toMatchObject({ version: 1, name: '2027 budget v1', ownerId: 'u-prep', currency: 'TZS' });
    await svc.updateBudget({ ...v1, lines: [] }, { lines: [{ accountKey: 'COST:FUEL', month: 1, amount: 500 }] });
    const v2 = await svc.createBudget({ companyId: 'c1', fiscalYear: 2027, start: 'COPY', basedOnId: v1.id, name: 'Diesel up' }, preparer);
    expect(v2).toMatchObject({ version: 2, name: 'Diesel up', basedOnId: v1.id });
    expect(db.lines.filter((l) => l.budgetId === v2.id)).toEqual([expect.objectContaining({ accountKey: 'COST:FUEL', month: 1, amount: 500 })]);

    books.lines = [{ key: 'COST:FUEL', date: '2027-03-10', dr: 1000, cr: 0 }, { key: 'REVENUE', date: '2027-03-10', dr: 0, cr: 4000 }];
    const v3 = await svc.createBudget({ companyId: 'c1', fiscalYear: 2028, start: 'ACTUALS', upliftPct: 10 }, preparer);
    expect(v3.version).toBe(1);
    expect(db.lines.filter((l) => l.budgetId === v3.id).map((l) => [l.accountKey, l.month, l.amount]).sort()).toEqual([['COST:FUEL', 3, 1100], ['REVENUE', 3, 4400]]);
  });

  it('refuses a copy of another company and a bad start', async () => {
    db.budgets.set('x1', { id: 'x1', companyId: 'c2', fiscalYear: 2027, version: 1, status: 'DRAFT' });
    await expect(svc.createBudget({ companyId: 'c1', fiscalYear: 2027, start: 'COPY', basedOnId: 'x1' }, preparer)).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.createBudget({ companyId: 'c1', fiscalYear: 2027, start: 'GUESS' }, preparer)).rejects.toMatchObject({ statusCode: 400 });
    await expect(svc.createBudget({ companyId: 'c1', fiscalYear: 'abc' }, preparer)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('runs draft → submitted → approved, superseding the earlier baseline', async () => {
    db.budgets.set('old', { id: 'old', companyId: 'c1', fiscalYear: 2027, version: 1, status: 'APPROVED' });
    db.budgets.set('new', { id: 'new', companyId: 'c1', fiscalYear: 2027, version: 2, status: 'DRAFT' });
    await expect(svc.transitionBudget({ ...db.budgets.get('new'), lines: [] }, 'SUBMIT', preparer)).rejects.toMatchObject({ statusCode: 400 });
    db.lines.push({ budgetId: 'new', accountKey: 'REVENUE', month: 1, amount: 10 });
    const sub = await svc.transitionBudget(await svc.loadBudget('new'), 'SUBMIT', preparer);
    expect(sub).toMatchObject({ status: 'SUBMITTED', submittedById: 'u-prep' });
    await expect(svc.updateBudget(sub, { name: 'x' })).rejects.toMatchObject({ statusCode: 409 });
    await expect(svc.transitionBudget(sub, 'APPROVE', preparer)).rejects.toMatchObject({ statusCode: 403 });
    const ok = await svc.transitionBudget(sub, 'APPROVE', approver);
    expect(ok).toMatchObject({ status: 'APPROVED', approvedById: 'u-gcfo' });
    expect(db.budgets.get('old')).toMatchObject({ status: 'SUPERSEDED' });
    await expect(svc.deleteBudget(ok)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('saves lines alone on a draft, keeping notes', async () => {
    db.budgets.set('d1', { id: 'd1', companyId: 'c1', fiscalYear: 2027, version: 1, status: 'DRAFT', updatedAt: new Date('2026-01-01T08:00:00Z') });
    const saved = await svc.updateBudget(await svc.loadBudget('d1'), { lines: [{ accountKey: 'COST:FUEL', month: 1, amount: 100, note: 'Diesel at 3,100/L' }, { accountKey: 'COST:FUEL', month: 2, amount: 0, note: 'No trips: rains' }] });
    expect(saved.lines).toEqual([
      expect.objectContaining({ accountKey: 'COST:FUEL', month: 1, amount: 100, note: 'Diesel at 3,100/L' }),
      expect.objectContaining({ accountKey: 'COST:FUEL', month: 2, amount: 0, note: 'No trips: rains' }),
    ]);
    expect(new Date(saved.updatedAt).getTime()).toBeGreaterThan(new Date('2026-01-01T08:00:00Z').getTime());
  });

  it('refuses to overwrite a draft someone else saved after it was opened', async () => {
    db.budgets.set('d2', { id: 'd2', companyId: 'c1', fiscalYear: 2027, version: 1, status: 'DRAFT', updatedAt: new Date('2026-12-14T09:00:00Z') });
    const b = await svc.loadBudget('d2');
    await expect(svc.updateBudget(b, { lines: [], baseUpdatedAt: '2026-12-14T08:00:00Z' })).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/Someone else saved/) });
    const ok = await svc.updateBudget(b, { lines: [{ accountKey: 'REVENUE', month: 1, amount: 5 }], baseUpdatedAt: '2026-12-14T09:00:00Z' });
    expect(ok.lines).toHaveLength(1);
    await expect(svc.updateBudget(b, { lines: [], baseUpdatedAt: 'not a date' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('sends a submission back to draft only with a reason', async () => {
    db.budgets.set('b9', { id: 'b9', companyId: 'c1', fiscalYear: 2027, version: 1, status: 'SUBMITTED', submittedById: 'u-prep' });
    const b = await svc.loadBudget('b9');
    await expect(svc.transitionBudget(b, 'REJECT', approver, { reason: ' ' })).rejects.toMatchObject({ statusCode: 400 });
    const back = await svc.transitionBudget(b, 'REJECT', approver, { reason: 'Fuel too low' });
    expect(back).toMatchObject({ status: 'DRAFT', rejectionReason: 'Fuel too low' });
    const again = await svc.transitionBudget({ ...back, lines: [{}] }, 'SUBMIT', preparer);
    expect(again).toMatchObject({ status: 'SUBMITTED', rejectionReason: null });
  });
});

describe('endpoints', () => {
  const call = async (handler, req) => {
    const res = { status: vi.fn(() => res), json: vi.fn() };
    const next = vi.fn();
    await handler({ user: preparer, actingCompanyId: null, query: {}, params: {}, body: {}, ip: '::1', ...req }, res, next);
    return { res, err: next.mock.calls[0]?.[0], data: res.json.mock.calls[0]?.[0]?.data };
  };

  it('hides another company\'s budget', async () => {
    db.budgets.set('x1', { id: 'x1', companyId: 'c2', fiscalYear: 2027, version: 1, status: 'DRAFT' });
    expect((await call(ctrl.getBudget, { params: { id: 'x1' } })).err.statusCode).toBe(404);
    expect((await call(ctrl.putBudget, { params: { id: 'x1' }, body: { name: 'x' } })).err.statusCode).toBe(404);
  });

  it('creates in the acting company and lists versions with totals', async () => {
    const { res, err } = await call(ctrl.postBudget, { body: { fiscalYear: 2027 } });
    expect(err).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(201);
    db.lines.push({ budgetId: 'b1', accountKey: 'REVENUE', month: 1, amount: 900 }, { budgetId: 'b1', accountKey: 'COST:FUEL', month: 1, amount: 400 });
    const { data } = await call(ctrl.listBudgets, {});
    expect(data.budgets[0]).toMatchObject({ companyId: 'c1', income: 900, expense: 400, net: 500, lineCount: 2 });
    expect(data.budgets[0].lines).toBeUndefined();
    expect(data.accounts.length).toBeGreaterThan(5);
  });

  it('tells the submitter they cannot approve their own budget', async () => {
    db.budgets.set('s1', { id: 's1', companyId: 'c1', fiscalYear: 2030, version: 1, status: 'SUBMITTED', submittedById: 'u-prep', currency: 'TZS' });
    expect((await call(ctrl.getBudget, { params: { id: 's1' } })).data.canApprove).toBe(false);
    expect((await call(ctrl.getBudget, { params: { id: 's1' }, user: approver })).data.canApprove).toBe(true);
  });
});
