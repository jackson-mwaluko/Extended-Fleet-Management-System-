import { beforeEach, describe, expect, it, vi } from 'vitest';

// 13-week rolling cash forecast (Finance assessment 2026-12-13).
const db = vi.hoisted(() => ({
  finInvoice: { findMany: vi.fn(async () => []) },
  finSupplierBill: { findMany: vi.fn(async () => []) },
  paymentRequest: { findMany: vi.fn(async () => []) },
  purchaseOrder: { findMany: vi.fn(async () => []) },
  cashFlowEntry: { findMany: vi.fn(async () => []), createMany: vi.fn(async ({ data }) => ({ count: data.length })), delete: vi.fn(async () => ({})), findUnique: vi.fn() },
  cashFlowForecast: { findFirst: vi.fn(async () => null), create: vi.fn(async ({ data }) => ({ id: 'fc1', ...data })) },
  finAccount: { findMany: vi.fn(async () => []) },
  finCashTransaction: { count: vi.fn(async () => 0) },
  payrollRun: { findMany: vi.fn(async () => []) },
  payrollPeriod: { findMany: vi.fn(async () => []) },
  payrollPaymentBatch: { findMany: vi.fn(async () => []) },
  payrollLiability: { findMany: vi.fn(async () => []) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/finance/ledger.service.js', () => ({
  converterFor: vi.fn(async () => ({ currency: 'TZS', convert: (v, c) => (c === 'TZS' ? Number(v) : c === 'USD' ? Number(v) * 2500 : null) })),
}));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async (_u, id) => id === 'c1'),
  companyScopeWhere: vi.fn(async () => ({ companyId: 'c1' })),
}));

const svc = await import('../src/services/finance/cashForecast.service.js');
const { weekStartOf, weekGrid, weekOf, buildWeeks, firstShortfall, manualEntryRows, cashForecast } = svc;
const ctrl = await import('../src/controllers/finance/cashForecastController.js');

// Wednesday 16 December 2026; the forecast week starts Monday 14 December.
const NOW = new Date(2026, 11, 16, 10, 0, 0);
const d = (y, m, day) => new Date(y, m - 1, day);

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of ['finInvoice', 'finSupplierBill', 'paymentRequest', 'purchaseOrder', 'finAccount', 'payrollRun']) db[m].findMany.mockResolvedValue([]);
  db.cashFlowEntry.findMany.mockResolvedValue([]);
  db.finCashTransaction.count.mockResolvedValue(0);
});

describe('weeks', () => {
  it('starts on Monday of the current week and runs 13 weeks', () => {
    expect(weekStartOf(NOW)).toEqual(d(2026, 12, 14));
    const g = weekGrid(NOW);
    expect(g).toHaveLength(13);
    expect(g[0]).toEqual({ week: 1, from: '2026-12-14', to: '2026-12-20' });
    expect(g[12]).toEqual({ week: 13, from: '2027-03-08', to: '2027-03-14' });
  });

  it('puts past dates in week 1 and dates after week 13 nowhere', () => {
    expect(weekOf(d(2026, 11, 1), NOW)).toBe(1);
    expect(weekOf(d(2026, 12, 20), NOW)).toBe(1);
    expect(weekOf(d(2026, 12, 21), NOW)).toBe(2);
    expect(weekOf(d(2027, 3, 14), NOW)).toBe(13);
    expect(weekOf(d(2027, 3, 15), NOW)).toBeNull();
  });
});

describe('weekly table', () => {
  const grid = weekGrid(NOW, 3);

  it('rolls the closing balance forward for both scenarios', () => {
    const weeks = buildWeeks([
      { direction: 'IN', converted: 500, week: 1, downsideWeek: 3, certainty: 'EXPECTED' },
      { direction: 'OUT', converted: 300, week: 2, certainty: 'CONFIRMED' },
      { direction: 'OUT', converted: 100, week: 2, certainty: 'EXPECTED' },
      { direction: 'OUT', converted: 50, week: 3, certainty: 'SCENARIO' },
      { direction: 'OUT', converted: null, week: 1, certainty: 'CONFIRMED' }, // no rate: left out
    ], 200, grid);
    expect(weeks.map((w) => [w.closingExpected, w.closingDownside])).toEqual([[700, 200], [300, -200], [300, 250]]);
    expect(weeks[1]).toMatchObject({ outConfirmed: 300, outExpected: 100, outTotal: 400, openingExpected: 700 });
    expect(firstShortfall(weeks)).toEqual({ expected: null, downside: { week: 2, from: '2026-12-21', closing: -200 } });
  });
});

describe('manual entries', () => {
  it('repeats an entry weekly and drops weeks past the horizon', () => {
    const { rows } = manualEntryRows({ direction: 'OUT', description: 'Loan repayment', amount: 1000000, entryDate: '2027-03-01', repeatWeeks: 4, certainty: 'confirmed' }, NOW);
    expect(rows.map((r) => r.entryDate.getDate())).toEqual([1, 8]);
    expect(rows[0]).toMatchObject({ direction: 'OUTFLOW', certainty: 'CONFIRMED', amount: 1000000, category: 'OTHER' });
  });

  it('refuses bad input', () => {
    expect(manualEntryRows({ direction: 'X', description: 'a', amount: 1, entryDate: '2026-12-20' }, NOW).error).toMatch(/money in or money out/);
    expect(manualEntryRows({ direction: 'IN', description: '', amount: 1, entryDate: '2026-12-20' }, NOW).error).toMatch(/Description/);
    expect(manualEntryRows({ direction: 'IN', description: 'a', amount: 0, entryDate: '2026-12-20' }, NOW).error).toMatch(/greater than zero/);
    expect(manualEntryRows({ direction: 'IN', description: 'a', amount: 1, entryDate: '2026-12-01' }, NOW).error).toMatch(/current week/);
    expect(manualEntryRows({ direction: 'IN', description: 'a', amount: 1, entryDate: '2026-12-20', repeatWeeks: 20 }, NOW).error).toMatch(/1 to 13/);
    expect(manualEntryRows({ direction: 'IN', description: 'a', amount: 1, entryDate: '2026-12-20', certainty: 'maybe' }, NOW).error).toMatch(/Certainty/);
  });
});

describe('live forecast', () => {
  it('opens at the account balances and places each source in its week, counting a purchase order once', async () => {
    db.finAccount.findMany.mockResolvedValue([
      { id: 'a1', name: 'CRDB', kind: 'BANK', currency: 'TZS', openingBalance: 1000000, transactions: [{ direction: 'IN', amount: 500000 }, { direction: 'OUT', amount: 200000 }] },
      { id: 'a2', name: 'USD account', kind: 'BANK', currency: 'USD', openingBalance: 100, transactions: [] },
    ]);
    db.finCashTransaction.count.mockResolvedValue(2);
    db.finInvoice.findMany.mockResolvedValue([
      { id: 'i1', number: 'INV-1', customerName: 'Acme', total: 800000, amountPaid: 300000, currency: 'TZS', dueDate: d(2026, 12, 30) }, // week 3
      { id: 'i2', number: 'INV-2', customerName: 'Old', total: 90000, amountPaid: 0, currency: 'TZS', dueDate: d(2026, 8, 1) },        // > 90 days overdue
      { id: 'i3', number: 'INV-3', customerName: 'Late', total: 60000, amountPaid: 0, currency: 'TZS', dueDate: d(2026, 12, 1) },       // overdue: week 1
    ]);
    db.finSupplierBill.findMany.mockImplementation(async ({ where }) => (where.purchaseOrderRef
      ? [{ purchaseOrderRef: 'PO-1', amount: 30000 }]
      : [
        { id: 'b1', number: 'BILL-1', supplierName: 'Tyres Ltd', amount: 400000, amountPaid: 0, currency: 'TZS', dueDate: d(2026, 12, 22), status: 'APPROVED' }, // week 2
        { id: 'b2', number: 'BILL-2', supplierName: 'Parts', amount: 50000, amountPaid: 0, currency: 'TZS', dueDate: d(2026, 12, 22), status: 'VERIFIED' },
      ]));
    db.paymentRequest.findMany.mockResolvedValue([
      { id: 'p1', number: 'PR-1', description: 'Insurance premium', beneficiary: { name: 'Insurer' }, outstandingAmount: 120000, currency: 'TZS', dueDate: d(2027, 1, 6), assignedTreasuryOfficerId: 'finance-officer', purchaseOrderNumber: null },
      { id: 'p2', number: 'PR-2', description: 'Deposit for PO-1', beneficiary: null, outstandingAmount: 20000, currency: 'TZS', dueDate: d(2026, 12, 18), paymentDate: null, purchaseOrderNumber: 'PO-1' },
    ]);
    db.purchaseOrder.findMany.mockResolvedValue([{ id: 'o1', number: 'PO-1', supplierName: 'Hoses', total: 84000, currency: 'TZS', expectedAt: d(2026, 12, 18), createdAt: d(2026, 12, 10) }]);

    const f = await cashForecast({ companyId: 'c1' }, { reportingCompanyId: 'c1', now: NOW });
    expect(f.opening.total).toBe(1300000 + 250000);
    expect(f.opening.unreconciled).toBe(2);
    const byRef = Object.fromEntries(f.lines.map((l) => [l.ref, l]));
    expect(byRef['INV-1']).toMatchObject({ week: 3, downsideWeek: 7, amount: 500000 });
    expect(byRef['INV-3']).toMatchObject({ week: 1, overdueDays: 15 });
    expect(byRef['INV-2']).toMatchObject({ doubtful: true, week: null, downsideWeek: null });
    expect(byRef['BILL-1']).toMatchObject({ week: 2, certainty: 'CONFIRMED' });
    expect(byRef['BILL-2']).toMatchObject({ certainty: 'EXPECTED', note: 'Not yet approved' });
    expect(byRef['PR-1']).toMatchObject({ week: 4, date: '2027-01-06', note: 'Scheduled', label: 'Insurer' });
    // PO-1: 84,000 less 30,000 billed and 20,000 requested = 34,000, 30 days after delivery (17 Jan → week 5).
    expect(byRef['PO-1']).toMatchObject({ amount: 34000, week: 5, certainty: 'EXPECTED' });
    expect(f.totals.inExpected).toBe(560000);
    expect(f.weeks[0].inExpected).toBe(60000);
    expect(f.weeks[0].outConfirmed).toBe(20000);
    expect(f.exceptions.map((e) => e.code)).toEqual(['UNRECONCILED', 'DOUBTFUL']);
    expect(f.firstShortfall).toEqual({ expected: null, downside: null });
  });

  it('flags amounts with no exchange rate and keeps them out of the totals', async () => {
    db.finInvoice.findMany.mockResolvedValue([{ id: 'i1', number: 'INV-K', customerName: 'Kenya Co', total: 1000, amountPaid: 0, currency: 'KES', dueDate: d(2026, 12, 18) }]);
    const f = await cashForecast({ companyId: 'c1' }, { now: NOW });
    expect(f.totals.inExpected).toBe(0);
    expect(f.exceptions.find((e) => e.code === 'NO_RATE').message).toMatch(/KES 1,000/);
    expect(f.exceptions.map((e) => e.code)).toContain('NO_ACCOUNTS');
  });

  it('applies scenario entries to the downside only', async () => {
    db.finAccount.findMany.mockResolvedValue([{ id: 'a1', name: 'Cash', kind: 'CASH', currency: 'TZS', openingBalance: 100000, transactions: [] }]);
    db.cashFlowEntry.findMany.mockResolvedValue([
      { id: 'e1', companyId: 'c1', direction: 'OUTFLOW', description: 'Diesel price rise', amount: 150000, certainty: 'SCENARIO', category: 'FUEL', entryDate: d(2026, 12, 29), forecast: { currency: 'TZS' } },
      { id: 'e2', companyId: 'c1', direction: 'INFLOW', description: 'Shareholder loan', amount: 40000, certainty: 'CONFIRMED', category: 'OTHER', entryDate: d(2026, 12, 17), forecast: { currency: 'TZS' } },
    ]);
    const f = await cashForecast({ companyId: 'c1' }, { now: NOW });
    expect(f.closing).toEqual({ expected: 140000, downside: -10000 });
    expect(f.firstShortfall.downside).toMatchObject({ week: 3 });
    expect(f.firstShortfall.expected).toBeNull();
  });
});

describe('endpoints', () => {
  const call = async (handler, req) => {
    const res = { status: vi.fn(() => res), json: vi.fn() };
    const next = vi.fn();
    await handler({ user: { id: 'u1', companyId: 'c1', role: 'FINANCE_MANAGER' }, actingCompanyId: null, query: {}, params: {}, body: {}, ip: '::1', ...req }, res, next);
    return { res, err: next.mock.calls[0]?.[0] };
  };

  it('adds a weekly entry into the company forecast record', async () => {
    const { res, err } = await call(ctrl.addCashForecastEntry, { body: { direction: 'OUT', description: 'Loan repayment', amount: 500000, entryDate: '2027-01-04', repeatWeeks: 3 } });
    expect(err).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(db.cashFlowForecast.create).toHaveBeenCalled();
    const data = db.cashFlowEntry.createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(3);
    expect(data[0]).toMatchObject({ companyId: 'c1', forecastId: 'fc1', direction: 'OUTFLOW', source: 'RECURRING' });
  });

  it('refuses another company and bad input', async () => {
    expect((await call(ctrl.addCashForecastEntry, { body: { companyId: 'c2', direction: 'OUT', description: 'x', amount: 1, entryDate: '2027-01-04' } })).err.statusCode).toBe(403);
    expect((await call(ctrl.addCashForecastEntry, { body: { direction: 'OUT', description: 'x', amount: -5, entryDate: '2027-01-04' } })).err.statusCode).toBe(400);
    expect(db.cashFlowEntry.createMany).not.toHaveBeenCalled();
  });

  it('deletes only entries of a company the user can reach', async () => {
    db.cashFlowEntry.findUnique.mockResolvedValueOnce({ id: 'e9', companyId: 'c2' });
    expect((await call(ctrl.deleteCashForecastEntry, { params: { id: 'e9' } })).err.statusCode).toBe(404);
    db.cashFlowEntry.findUnique.mockResolvedValueOnce({ id: 'e1', companyId: 'c1', description: 'x', amount: 1 });
    const { err } = await call(ctrl.deleteCashForecastEntry, { params: { id: 'e1' } });
    expect(err).toBeUndefined();
    expect(db.cashFlowEntry.delete).toHaveBeenCalledWith({ where: { id: 'e1' } });
  });
});
