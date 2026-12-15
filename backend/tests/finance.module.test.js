import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── In-memory Prisma for the controller tests ───────────────────────────────
const db = vi.hoisted(() => ({
  invoices: new Map(),
  receipts: [],
  expenses: new Map(),
  periods: new Map(),
  settings: new Map(),
  companies: new Map(),
  trips: new Map(),
  lines: [],
  beforeTx: null,
}));

vi.mock('../src/config/prisma.js', () => {
  const updateWithStatus = (rows) => vi.fn(async ({ where, data }) => {
    const row = rows.get(where.id);
    if (row?.status !== where.status) return { count: 0 };
    rows.set(where.id, { ...row, ...data });
    return { count: 1 };
  });
  const prisma = {
    finInvoice: {
      findUnique: vi.fn(async ({ where }) => db.invoices.get(where.id) || null),
      findUniqueOrThrow: vi.fn(async ({ where }) => db.invoices.get(where.id)),
      updateMany: updateWithStatus(db.invoices),
      findFirst: vi.fn(async () => null),
      update: vi.fn(async ({ where, data }) => { const row = { ...db.invoices.get(where.id), ...data }; db.invoices.set(where.id, row); return row; }),
      create: vi.fn(async ({ data }) => { const row = { id: `inv${db.invoices.size + 1}`, amountPaid: 0, status: 'DRAFT', ...data, lines: data.lines?.create || [] }; db.invoices.set(row.id, row); return row; }),
    },
    finInvoiceLine: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => db.lines) },
    finReceipt: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }) => { const row = { id: `r${db.receipts.length + 1}`, ...data }; db.receipts.push(row); return row; }),
      findUnique: vi.fn(async ({ where, include }) => { const x = db.receipts.find((y) => y.id === where.id); return x ? { ...x, ...(include?.invoice ? { invoice: db.invoices.get(x.invoiceId) } : {}) } : null; }),
      updateMany: vi.fn(async ({ where, data }) => { const x = db.receipts.find((y) => y.id === where.id && (where.reversedAt !== null || !y.reversedAt)); if (!x) return { count: 0 }; Object.assign(x, data); return { count: 1 }; }),
      // The invoice's paid total is the sum of its receipts that are not reversed.
      aggregate: vi.fn(async ({ where }) => ({ _sum: { amount: db.receipts.filter((x) => x.invoiceId === where.invoiceId && !x.reversedAt).reduce((t, x) => t + Number(x.amount), 0) } })),
    },
    finExpense: {
      findUnique: vi.fn(async ({ where }) => db.expenses.get(where.id) || null),
      findUniqueOrThrow: vi.fn(async ({ where }) => db.expenses.get(where.id)),
      updateMany: updateWithStatus(db.expenses),
      update: vi.fn(async ({ where, data }) => { const row = { ...db.expenses.get(where.id), ...data }; db.expenses.set(where.id, row); return row; }),
    },
    finPeriod: { findUnique: vi.fn(async ({ where }) => db.periods.get(`${where.companyId_period.companyId}|${where.companyId_period.period}`) || null) },
    setting: { findMany: vi.fn(async () => [...db.settings.entries()].map(([key, value]) => ({ key, value }))) },
    company: { findUnique: vi.fn(async ({ where }) => db.companies.get(where.id) || null) },
    companyFxRate: { findMany: vi.fn(async () => [{ baseCurrency: 'USD', quoteCurrency: 'TZS', rate: 2500, companyId: null, effectiveFrom: new Date(0) }]) },
    trip: {
      findMany: vi.fn(async ({ where }) => (where.id?.in || []).map((id) => db.trips.get(id)).filter(Boolean)),
      findFirst: vi.fn(async ({ where }) => db.trips.get(where.id) || null),
      findUnique: vi.fn(async ({ where }) => db.trips.get(where.id) || null),
      update: vi.fn(async ({ where, data }) => { const row = { ...db.trips.get(where.id), ...data }; db.trips.set(where.id, row); return row; }),
    },
    vehicle: { findMany: vi.fn(async () => [{ id: 'v1', registrationNumber: 'T146EQH' }]), findUnique: vi.fn(async () => ({ id: 'v1', registrationNumber: 'T146EQH' })) },
    client: { findFirst: vi.fn(async () => ({ id: 'c1', name: 'Customer A' })), findUnique: vi.fn(async () => ({ id: 'c1', name: 'Customer A' })) },
    tripBilling: { findMany: vi.fn(async () => []) },
    tripCompliance: { findMany: vi.fn(async () => []) },
    tripGpsDistance: { findMany: vi.fn(async () => []) },
    activityLog: { create: vi.fn(async () => ({})) },
  };
  prisma.$queryRaw = vi.fn(async () => []);
  prisma.$executeRaw = vi.fn(async () => 0); // row locks
  prisma.$transaction = vi.fn(async (fn) => { await db.beforeTx?.(); return fn(prisma); });
  return { default: prisma };
});
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async (user, companyId) => companyId === 'cA'),
  companyScopeWhere: vi.fn(async () => ({ companyId: { in: ['cA'] } })),
}));
vi.mock('../src/services/moduleVisibility.service.js', () => ({ getModuleVisibility: vi.fn(async () => ({ fx: true })) }));

const money = await import('../src/services/finance/money.js');
const ledger = await import('../src/services/finance/ledger.service.js');
const ar = await import('../src/controllers/finance/receivablesController.js');
const exp = await import('../src/controllers/finance/expensesController.js');
const { financeRoles } = await import('../src/services/finance/guards.js');
const { FINANCE_APPROVE_ROLES } = await import('../src/services/finance/constants.js');

const run = (handler, req) => new Promise((resolve) => {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(body) { resolve({ status: this.statusCode, body }); } };
  handler({ params: {}, query: {}, body: {}, ip: '127.0.0.1', get: () => undefined, ...req }, res, (err) => resolve({ error: err }));
});

const finance = (over = {}) => ({ id: 'u1', role: 'FINANCE_MANAGER', companyId: 'cA', ...over });

beforeEach(() => {
  db.invoices.clear(); db.receipts.length = 0; db.expenses.clear(); db.periods.clear(); db.settings.clear(); db.trips.clear(); db.lines.length = 0; db.beforeTx = null;
  db.companies.clear();
});

it('uses the company currency as a Finance default and honours a company reporting override', async () => {
  db.settings.set(ledger.settingsKey(null), JSON.stringify({ reportingCurrency: 'EUR' }));
  expect((await ledger.getFinanceSettings('cA')).reportingCurrency).toBe('EUR');
  db.companies.set('cA', { currency: 'KES' });
  expect((await ledger.getFinanceSettings('cA')).reportingCurrency).toBe('KES');
  db.settings.set(ledger.settingsKey('cA'), JSON.stringify({ reportingCurrency: 'USD' }));
  expect((await ledger.getFinanceSettings('cA')).reportingCurrency).toBe('USD');
});

describe('money helpers', () => {
  it('converts through TZS rates and refuses unknown currencies', () => {
    const toUsd = money.makeConverter('USD', { USD: 2500 });
    expect(toUsd(5000, 'TZS')).toBe(2);
    expect(toUsd(10, 'USD')).toBe(10);
    expect(toUsd(10, 'KES')).toBeNull();
    const sum = money.convertedSum([{ amount: 2500, currency: 'TZS' }, { amount: 3, currency: 'USD' }, { amount: 7, currency: 'KES' }], toUsd);
    expect(sum).toEqual({ total: 4, unconverted: { KES: 7 } });
  });

  it('ages open documents into buckets', () => {
    const now = new Date('2026-11-25T00:00:00Z');
    const conv = money.makeConverter('TZS');
    const result = money.ageing([
      { dueDate: '2026-12-01', outstanding: 100, currency: 'TZS' },
      { dueDate: '2026-11-10', outstanding: 200, currency: 'TZS' },
      { dueDate: '2026-07-01', outstanding: 300, currency: 'TZS' },
    ], conv, now);
    expect(result).toMatchObject({ current: 100, d1_30: 200, d90_plus: 300, total: 600 });
  });

  it('settles status from paid amounts', () => {
    const s = { openStatus: 'ISSUED', partStatus: 'PARTIALLY_PAID', paidStatus: 'PAID' };
    expect(money.settledStatus(100, 0, s)).toBe('ISSUED');
    expect(money.settledStatus(100, 40, s)).toBe('PARTIALLY_PAID');
    expect(money.settledStatus(100, 100, s)).toBe('PAID');
  });

  it('computes budget vs actual like the proposal example', () => {
    const conv = money.makeConverter('TZS');
    const budget = [
      { group: 'FUEL', amount: 2500000, currency: 'TZS' }, { group: 'DRIVER', amount: 250000, currency: 'TZS' },
      { group: 'BORDER', amount: 300000, currency: 'TZS' }, { group: 'OTHER', amount: 150000, currency: 'TZS' },
    ];
    const actual = [
      { group: 'FUEL', amount: 2700000, currency: 'TZS' }, { group: 'DRIVER', amount: 250000, currency: 'TZS' },
      { group: 'BORDER', amount: 280000, currency: 'TZS' }, { group: 'OTHER', amount: 180000, currency: 'TZS' },
    ];
    const v = money.budgetVariance(budget, actual, conv, 5);
    expect(v.budget).toBe(3200000);
    expect(v.actual).toBe(3410000);
    expect(v.variance).toBe(210000);
    expect(v.overBudget).toBe(true); // 6.56% > 5% tolerance
    expect(v.rows.find((r) => r.group === 'BORDER')).toMatchObject({ variance: -20000, over: false });
    expect(v.rows.find((r) => r.group === 'FUEL').over).toBe(true);
  });

  it('builds truck statements with per-trip and per-km indicators', () => {
    const conv = money.makeConverter('TZS', { USD: 2500 });
    const { rows, unassigned } = money.truckStatements(
      [{ id: 'v1', registrationNumber: 'T001' }, { id: 'v2', registrationNumber: 'T002' }],
      [
        { vehicleId: 'v1', tripId: 't1', amount: 1000, currency: 'USD', distanceKm: 500 },
        { vehicleId: 'v1', tripId: 't2', amount: 1000, currency: 'USD', distanceKm: 500 },
        { vehicleId: null, tripId: 't3', amount: 400, currency: 'TZS' },
      ],
      [
        { vehicleId: 'v1', group: 'FUEL', amount: 1000000, currency: 'TZS' },
        { vehicleId: 'v1', group: 'WORKSHOP', amount: 500000, currency: 'TZS' },
        { vehicleId: 'v2', group: 'WORKSHOP', amount: 300000, currency: 'TZS' },
      ],
      conv,
    );
    const t1 = rows.find((r) => r.registrationNumber === 'T001');
    expect(t1).toMatchObject({ revenue: 5000000, totalCost: 1500000, contribution: 3500000, completedTrips: 2, distanceKm: 1000, fuelCostPerKm: 1000, avgRevenuePerTrip: 2500000, profitable: true });
    expect(rows.find((r) => r.registrationNumber === 'T002')).toMatchObject({ contribution: -300000, profitable: false });
    expect(unassigned.revenue).toBe(400);
  });
});

describe('ledger rules', () => {
  it('prefers invoice › billing › actual › expected revenue', () => {
    const trip = { actualRevenue: 900, expectedRevenue: 800, currency: 'USD' };
    expect(ledger.tripRevenue(trip, { invoiceLine: { amount: 1000, currency: 'USD' } })).toMatchObject({ amount: 1000, source: 'INVOICE' });
    expect(ledger.tripRevenue(trip, { billing: { revenue: 950, currency: 'USD' } })).toMatchObject({ amount: 950, source: 'BILLING' });
    expect(ledger.tripRevenue(trip)).toMatchObject({ amount: 900, source: 'ACTUAL' });
    expect(ledger.tripRevenue({ expectedRevenue: 800, currency: 'USD' })).toMatchObject({ amount: 800, source: 'EXPECTED' });
  });

  it('builds a trip budget from fuel allocation, allowances and planned charges', () => {
    const lines = ledger.tripBudgetLines(
      { fuelAllocationLitres: 500, mileageAllowance: 200000, returnMileageAllowance: 50000 },
      [{ category: 'BORDER_FEE', plannedAmount: 300000, currency: 'TZS' }, { category: 'MEALS', plannedAmount: 40000, currency: 'TZS' }],
      { fuelPricePerLitre: 3000, fuelPriceCurrency: 'TZS' },
    );
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ group: 'FUEL', amount: 1500000 }),
      expect.objectContaining({ group: 'DRIVER', amount: 250000, source: 'MILEAGE_ALLOWANCE' }),
      expect.objectContaining({ group: 'BORDER', amount: 300000 }),
      expect.objectContaining({ group: 'DRIVER', amount: 40000, source: 'PLANNED_CHARGE' }),
    ]));
  });
});

describe('finance controls', () => {
  it('lets only the listed roles through the finance gate', async () => {
    const gate = financeRoles(FINANCE_APPROVE_ROLES);
    const call = (role) => new Promise((resolve) => gate({ user: { role } }, {}, (err) => resolve(err || null)));
    expect(await call('GCFO')).toBeNull();
    expect((await call('FINANCE_ASSISTANT')).statusCode).toBe(403);
  });

  it('refuses to let a user approve an invoice they created', async () => {
    db.invoices.set('i1', { id: 'i1', companyId: 'cA', status: 'DRAFT', createdById: 'u1', total: 100, currency: 'TZS' });
    const { error } = await run(ar.approveInvoice, { user: finance(), params: { id: 'i1' } });
    expect(error.statusCode).toBe(403);
    const ok = await run(ar.approveInvoice, { user: finance({ id: 'u2' }), params: { id: 'i1' } });
    expect(ok.body.data.status).toBe('APPROVED');
  });

  it('requires management approval above the threshold', async () => {
    db.invoices.set('i2', { id: 'i2', companyId: 'cA', status: 'DRAFT', createdById: 'u9', total: 9000000, currency: 'TZS' });
    const { error } = await run(ar.approveInvoice, { user: finance(), params: { id: 'i2' } });
    expect(error.statusCode).toBe(403);
    expect(error.message).toMatch(/management/);
    const ok = await run(ar.approveInvoice, { user: finance({ role: 'GCFO' }), params: { id: 'i2' } });
    expect(ok.body.data.status).toBe('APPROVED');
  });

  it('records partial then full payments and refuses overpayment', async () => {
    db.invoices.set('i3', { id: 'i3', companyId: 'cA', status: 'ISSUED', total: 1000, amountPaid: 0, currency: 'USD', customerName: 'A', number: 'INV-1' });
    const first = await run(ar.recordReceipt, { user: finance(), params: { id: 'i3' }, body: { amount: 400, receivedAt: '2026-11-20' } });
    expect(first.status).toBe(201);
    expect(db.invoices.get('i3')).toMatchObject({ status: 'PARTIALLY_PAID', amountPaid: 400 });
    const over = await run(ar.recordReceipt, { user: finance(), params: { id: 'i3' }, body: { amount: 700 } });
    expect(over.error.statusCode).toBe(400);
    await run(ar.recordReceipt, { user: finance(), params: { id: 'i3' }, body: { amount: 600, receivedAt: '2026-11-21' } });
    expect(db.invoices.get('i3')).toMatchObject({ status: 'PAID', amountPaid: 1000 });
  });

  it('takes two receipts sent at once one after the other, and reversals never take the invoice below zero', async () => {
    db.invoices.set('i9', { id: 'i9', companyId: 'cA', status: 'ISSUED', total: 100000, amountPaid: 0, currency: 'TZS', customerName: 'A', number: 'INV-9' });
    // The other receipt lands between this request's first check and its transaction.
    db.beforeTx = async () => {
      db.beforeTx = null;
      db.receipts.push({ id: 'rx', companyId: 'cA', invoiceId: 'i9', amount: 60000, currency: 'TZS', number: 'RCT-X' });
      db.invoices.set('i9', { ...db.invoices.get('i9'), amountPaid: 60000, status: 'PARTIALLY_PAID' });
    };
    const second = await run(ar.recordReceipt, { user: finance(), params: { id: 'i9' }, body: { amount: 60000, receivedAt: '2026-11-20' } });
    expect(second.error.statusCode).toBe(409);
    expect(second.error.message).toMatch(/exceeds the outstanding balance of 40,000/);
    expect(db.receipts.filter((x) => x.invoiceId === 'i9')).toHaveLength(1);
    expect(db.invoices.get('i9').amountPaid).toBe(60000);
    // Reversing the receipt twice: the second is refused; the invoice goes back to zero, not below.
    const rev = await run(ar.reverseReceipt, { user: finance(), params: { receiptId: 'rx' }, body: { reason: 'Bounced' } });
    expect(rev.error).toBeFalsy();
    expect(db.invoices.get('i9')).toMatchObject({ amountPaid: 0, status: 'ISSUED' });
    const again = await run(ar.reverseReceipt, { user: finance(), params: { receiptId: 'rx' }, body: { reason: 'Bounced' } });
    expect(again.error.statusCode).toBe(409);
    expect(db.invoices.get('i9').amountPaid).toBe(0);
  });

  it('refuses entries dated in a closed period', async () => {
    db.periods.set('cA|2026-10', { status: 'CLOSED' });
    db.invoices.set('i4', { id: 'i4', companyId: 'cA', status: 'ISSUED', total: 1000, amountPaid: 0, currency: 'TZS', customerName: 'A', number: 'INV-2' });
    const { error } = await run(ar.recordReceipt, { user: finance(), params: { id: 'i4' }, body: { amount: 100, receivedAt: '2026-10-15' } });
    expect(error.statusCode).toBe(409);
    expect(error.message).toMatch(/2026-10 is closed/);
  });

  it('bills a trip in the invoice currency, converting at the rate on the issue date', async () => {
    db.trips.set('t1', { id: 't1', number: 'TR-1', companyId: 'cA', clientId: 'c1', status: 'DELIVERED', actualRevenue: 1200, currency: 'USD' });
    const tzs = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['t1'], currency: 'TZS', issueDate: '2026-11-20' } });
    expect(tzs.status).toBe(201);
    expect(tzs.body.data).toMatchObject({ total: 3000000, currency: 'TZS' }); // USD 1,200 × 2,500
    db.invoices.clear();
    const ok = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['t1'], currency: 'USD', issueDate: '2026-11-20', paymentTermsDays: 15 } });
    expect(ok.body.data).toMatchObject({ total: 1200, currency: 'USD', customerName: 'Customer A', status: 'DRAFT' });
    const noRate = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['t1'], currency: 'ZMW', issueDate: '2026-11-20' } });
    expect(noRate.error.message).toMatch(/No exchange rate from USD to ZMW/);
  });

  it('bills the agreed rate × offloaded tonnes, one line per truck', async () => {
    db.trips.set('t2', { id: 't2', number: 'TR-2', shipmentNumber: '22343', companyId: 'cA', clientId: 'c1', vehicleId: 'v1', status: 'OFFLOADED', rate: 40, rateBasis: 'PER_TON', loadedTonnes: 31, offloadedTonnes: 30, currency: 'USD', loadingPoint: 'Dar', offloadingPoint: 'Ndola' });
    const ok = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['t2'], currency: 'TZS', issueDate: '2026-11-20' } });
    expect(ok.body.data.total).toBe(3000000); // 30 t × USD 40 × 2,500
    expect(ok.body.data.lines[0]).toMatchObject({ tripId: 't2', quantity: 30, unitPrice: 100000, amount: 3000000 });
    expect(ok.body.data.lines[0].description).toBe('Transport T146EQH · Shipment 22343 · Dar → Ndola · 30 t offloaded × USD 40/t (USD 1200 converted)');
    expect(ledger.tripBillingTerms({ rate: 500, rateBasis: 'PER_CONTAINER', currency: 'usd' })).toMatchObject({ amount: 500, quantity: 1, currency: 'USD' });
    expect(ledger.tripBillingTerms({ rate: 40, rateBasis: 'PER_TON', loadedTonnes: 31 })).toMatchObject({ amount: 1240, tonnesSource: 'LOADED' });
  });

  it('locks the trips while invoicing: a rate changed or an invoice made meanwhile is refused', async () => {
    db.trips.set('t4', { id: 't4', number: 'TR-4', companyId: 'cA', clientId: 'c1', vehicleId: 'v1', status: 'OFFLOADED', rate: 40, rateBasis: 'PER_TON', offloadedTonnes: 30, currency: 'USD' });
    db.trips.set('t5', { id: 't5', number: 'TR-5', companyId: 'cA', clientId: 'c1', vehicleId: 'v1', status: 'OFFLOADED', rate: 40, rateBasis: 'PER_TON', offloadedTonnes: 20, currency: 'USD' });
    // Someone re-prices TR-4 between reading it and taking the lock.
    db.beforeTx = async () => { db.trips.set('t4', { ...db.trips.get('t4'), rate: 45 }); };
    const changed = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['t5', 't4'], currency: 'USD', issueDate: '2026-11-20' } });
    expect(changed.error.statusCode).toBe(409);
    expect(changed.error.message).toMatch(/TR-4 changed while invoicing/);
    expect(db.invoices.size).toBe(0);
    // The lock is taken on both trips, in id order (no deadlocks between two invoices).
    const { default: prismaDouble } = await import('../src/config/prisma.js');
    const [sql, ...values] = prismaDouble.$queryRaw.mock.calls.at(-1);
    expect(sql.join('?')).toMatch(/FOR UPDATE/);
    expect(JSON.stringify(values)).toMatch(/t4.*t5/);
    // Another invoice got there first.
    db.beforeTx = null;
    const { default: p2 } = await import('../src/config/prisma.js');
    p2.finInvoiceLine.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ invoice: { number: 'INV-2026-00007' } });
    const raced = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['t5'], currency: 'USD', issueDate: '2026-11-20' } });
    expect(raced.error.message).toMatch(/just put on invoice INV-2026-00007/);
  });

  it('takes a discount off the subtotal, shares it across the trucks, and taxes what is left', async () => {
    db.trips.set('d1', { id: 'd1', number: 'TR-D1', companyId: 'cA', clientId: 'c1', vehicleId: 'v1', status: 'OFFLOADED', rate: 300, rateBasis: 'PER_TON', offloadedTonnes: 30, currency: 'USD' });
    db.trips.set('d2', { id: 'd2', number: 'TR-D2', companyId: 'cA', clientId: 'c1', vehicleId: 'v1', status: 'OFFLOADED', rate: 300, rateBasis: 'PER_TON', offloadedTonnes: 10, currency: 'USD' });
    const noReason = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['d1', 'd2'], currency: 'USD', issueDate: '2026-11-20', discountType: 'PERCENT', discountValue: 5 } });
    expect(noReason.error.message).toMatch(/reason for the discount/);
    const ok = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['d1', 'd2'], currency: 'USD', issueDate: '2026-11-20', discountType: 'PERCENT', discountValue: 5, discountReason: 'Volume discount', taxRatePct: 10 } });
    // 9,000 + 3,000 = 12,000; 5% = 600 off; tax 10% on 11,400 = 1,140.
    expect(ok.body.data).toMatchObject({ subtotal: 12000, discountAmount: 600, discountType: 'PERCENT', discountReason: 'Volume discount', taxAmount: 1140, total: 12540 });
    expect(ok.body.data.lines.map((l) => [l.grossAmount, l.discount, l.amount])).toEqual([[9000, 450, 8550], [3000, 150, 2850]]);
    expect(money.applyDiscount([100, 100, 100], { type: 'AMOUNT', value: 100 })).toMatchObject({ discount: 100, shares: [33.33, 33.33, 33.34] });
    const tooMuch = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['d2'], currency: 'USD', issueDate: '2026-11-20', discountType: 'AMOUNT', discountValue: 5000, discountReason: 'x' } });
    expect(tooMuch.error.message).toMatch(/more than the invoice/);
  });

  it('lets Finance add a missing rate on a delivered trip, which then bills', async () => {
    db.trips.set('t3', { id: 't3', number: 'TR-3', companyId: 'cA', clientId: 'c1', vehicleId: 'v1', status: 'OFFLOADED', loadedTonnes: 29, offloadedTonnes: 28, currency: 'TZS' });
    const missing = await run(ar.createInvoice, { user: finance(), body: { tripIds: ['t3'], currency: 'TZS', issueDate: '2026-11-20' } });
    expect(missing.error.message).toMatch(/has no agreed rate/);
    const set = await run(ar.setTripRate, { user: finance(), params: { id: 't3' }, body: { rate: 45, rateBasis: 'PER_TON', currency: 'USD' } });
    expect(set.body.data).toMatchObject({ rate: 45, currency: 'USD', tonnes: 28, amount: 1260, needsRate: false });
    expect(db.trips.get('t3')).toMatchObject({ rate: 45, rateBasis: 'PER_TON', currency: 'USD', actualRevenue: 1260, expectedRevenue: 1305 });
    expect((await run(ar.setTripRate, { user: finance(), params: { id: 't3' }, body: { rate: 0 } })).error.message).toMatch(/agreed rate/);
  });

  it('needs verification by someone else before an expense is approved', async () => {
    db.expenses.set('e1', { id: 'e1', companyId: 'cA', status: 'SUBMITTED', createdById: 'u1', amount: 1000, currency: 'TZS', expenseDate: new Date('2026-11-20'), number: 'EXP-1' });
    expect((await run(exp.approveExpense, { user: finance({ id: 'u2' }), params: { id: 'e1' } })).error.statusCode).toBe(409);
    expect((await run(exp.verifyExpense, { user: finance(), params: { id: 'e1' } })).error.statusCode).toBe(403);
    await run(exp.verifyExpense, { user: finance({ id: 'u2', role: 'FINANCE_ASSISTANT' }), params: { id: 'e1' } });
    const ok = await run(exp.approveExpense, { user: finance({ id: 'u3' }), params: { id: 'e1' } });
    expect(ok.body.data.status).toBe('APPROVED');
  });
});
