import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryPrisma } from './helpers/memoryPrisma.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../src/config/prisma.js', () => ({ get default() { return holder.db; } }));
const notes = vi.hoisted(() => []);
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { notes.push(n); return n; }) }));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async () => true),
  companyScopeWhere: vi.fn(async () => ({})),
  accessibleCompanyIds: vi.fn(async () => 'ALL'),
  resolveWriteCompanyId: vi.fn(async () => 'co1'),
}));
vi.mock('../src/services/finance/ledger.service.js', () => ({ converterFor: vi.fn(async () => ({ convert: (x) => x, currency: 'TZS' })) }));
vi.mock('../src/services/finance/guards.js', async (orig) => ({ ...(await orig()), assertPeriodOpen: vi.fn(async () => {}), assertPostingPeriodOpen: vi.fn(async () => {}) }));
vi.mock('../src/controllers/finance/cashController.js', () => ({
  recordCashMovement: vi.fn(async (_tx, m) => holder.db.finCashTransaction.create({ data: { companyId: m.companyId, accountId: m.accountId, direction: m.direction, amount: m.amount, currency: m.currency, txnDate: m.txnDate, description: m.description, reference: m.reference || null, sourceType: m.sourceType, sourceId: m.sourceId || null, transferGroup: m.transferGroup || null } })),
}));
vi.mock('../src/services/payments/paymentRequest.service.js', () => ({ recordPayment: vi.fn(), createPaymentRequest: vi.fn() }));
vi.mock('../src/controllers/finance/payablesController.js', () => ({ paySupplierBill: vi.fn() }));
// The Finance forecast is tested on its own; here only what Treasury adds to it.
const forecastCalls = vi.hoisted(() => []);
vi.mock('../src/services/finance/cashForecast.service.js', async (orig) => {
  const real = await orig();
  return {
    ...real,
    cashForecast: vi.fn(async (where, opts) => {
      forecastCalls.push(opts);
      const grid = real.weekGrid(opts.now || new Date());
      const lines = opts.extraLines.map((l) => ({ ...l, converted: l.amount, week: real.weekOf(l.date, opts.now || new Date()) }));
      const weeks = real.buildWeeks(lines, 1000000, grid);
      return { currency: 'TZS', weeks, opening: { total: 1000000, accounts: [] }, lines, exceptions: [] };
    }),
  };
});

const svc = await import('../src/services/treasury/treasury.service.js');
const financing = await import('../src/services/treasury/financing.service.js');
const transfers = await import('../src/services/treasury/transfers.service.js');
const liquidity = await import('../src/services/treasury/liquidity.service.js');
const { loadTreasuryLedger } = await import('../src/services/finance/journal.service.js');

const U = {
  officer: { id: 'u-off', role: 'TREASURY', actualRole: 'TREASURY', companyId: 'co1' },
  manager: { id: 'u-tm', role: 'TREASURY', actualRole: 'TREASURY_MANAGER', companyId: 'co1' },
  cfo: { id: 'u-cfo', role: 'GCFO', companyId: 'co1' },
};
const reqOf = (u) => ({ user: { ...u }, ip: '1.1.1.1', actingCompanyId: null });
const day = (n) => new Date(Date.now() + n * 864e5);
const balanced = (entries) => entries.every((e) => {
  const d = e.legs.filter((l) => l.side === 'D').reduce((s, l) => s + Number(l.amount), 0);
  const c = e.legs.filter((l) => l.side === 'C').reduce((s, l) => s + Number(l.amount), 0);
  return Math.abs(d - c) < 0.01;
});

beforeEach(() => {
  vi.clearAllMocks();
  notes.length = 0; forecastCalls.length = 0;
  holder.db = memoryPrisma({
    relations: { paymentBatch: { items: ['paymentBatchItem', 'batchId'] }, paymentBatchItem: { batch: ['paymentBatch', 'batchId', 'one'] } },
    defaults: {
      paymentBatchItem: { status: 'PENDING', paidAt: null }, treasuryRestriction: { releasedAt: null, startDate: new Date(Date.now() - 864e5), endDate: null },
      treasuryFacility: { status: 'ACTIVE', interestRate: 0, maturityDate: null }, treasuryFacilityInstalment: { status: 'DUE', fees: 0 },
      treasuryGuarantee: { status: 'ACTIVE', marginAmount: 0, facilityId: null, marginAccountId: null }, treasuryTransfer: { status: 'DRAFT' },
      finAccount: { minimumBalance: 0 },
    },
  });
  const t = holder.db.tables;
  t.company = [{ id: 'co1', name: 'Haulage Co', deletedAt: null }, { id: 'co2', name: 'Logistics Ltd', deletedAt: null }];
  t.setting = [{ key: 'company.co1.module.treasury.enabled', value: 'true' }, { key: 'company.co2.module.treasury.enabled', value: 'true' }];
  t.user = [
    { id: 'u-off', role: 'TREASURY', isActive: true, companyId: 'co1', firstName: 'Olivia', lastName: 'Officer' },
    { id: 'u-tm', role: 'TREASURY_MANAGER', isActive: true, companyId: 'co1', firstName: 'Tom', lastName: 'Manager' },
    { id: 'u-cfo', role: 'GCFO', isActive: true, companyId: 'co1', firstName: 'Cara', lastName: 'CFO' },
  ];
  t.finAccount = [
    { id: 'bank', companyId: 'co1', name: 'CRDB Main', kind: 'BANK', currency: 'TZS', isActive: true, openingBalance: 10000000, minimumBalance: 0 },
    { id: 'bank2', companyId: 'co1', name: 'NMB Ops', kind: 'BANK', currency: 'TZS', isActive: true, openingBalance: 0, minimumBalance: 0 },
    { id: 'usd', companyId: 'co1', name: 'CRDB USD', kind: 'BANK', currency: 'USD', isActive: true, openingBalance: 0, minimumBalance: 0 },
    { id: 'sister', companyId: 'co2', name: 'Logistics NBC', kind: 'BANK', currency: 'TZS', isActive: true, openingBalance: 0, minimumBalance: 0 },
  ];
  t.finCashTransaction = [];
});

describe('repayment schedules', () => {
  it('builds annuity, equal-principal and bullet schedules that repay exactly the principal', () => {
    const annuity = financing.buildSchedule({ principal: 1200000, annualRate: 12, count: 12, frequency: 'MONTHLY', firstDueDate: '2027-01-31', method: 'ANNUITY' });
    expect(annuity).toHaveLength(12);
    expect(annuity.reduce((s, r) => s + r.principal, 0)).toBeCloseTo(1200000, 2);
    expect(annuity[0].interest).toBe(12000); // 1% of the principal in month one
    const level = annuity.slice(0, 11).map((r) => Math.round(r.principal + r.interest));
    expect(Math.max(...level) - Math.min(...level)).toBeLessThanOrEqual(1);
    expect(annuity[1].dueDate.toISOString().slice(0, 10)).toBe('2027-02-28'); // month end kept
    const bullet = financing.buildSchedule({ principal: 600000, annualRate: 10, count: 4, frequency: 'QUARTERLY', firstDueDate: '2027-03-31', method: 'BULLET' });
    expect(bullet.map((r) => r.principal)).toEqual([0, 0, 0, 600000]);
    expect(bullet.every((r) => r.interest === 15000)).toBe(true);
    const equal = financing.buildSchedule({ principal: 900000, annualRate: 0, count: 3, firstDueDate: '2027-01-15', method: 'EQUAL_PRINCIPAL' });
    expect(equal.map((r) => r.principal)).toEqual([300000, 300000, 300000]);
  });
});

describe('a loan facility', () => {
  async function loan() {
    const f = await financing.createFacility(reqOf(U.officer), 'co1', { name: 'Truck loan', lender: 'CRDB Bank', kind: 'TERM_LOAN', limitAmount: 5000000, interestRate: 12, startDate: '2026-12-01', accountId: 'bank' });
    return f;
  }

  it('records a drawdown: cash in, less fees, and the headroom falls by everything drawn', async () => {
    const f = await loan();
    const d = await financing.recordDrawdown(reqOf(U.officer), f.id, { principal: 3000000, fees: 30000, reference: 'DD1' });
    expect(d).toMatchObject({ drawn: 3000000, headroom: 2000000 });
    expect(holder.db.tables.finCashTransaction).toEqual([expect.objectContaining({ accountId: 'bank', direction: 'IN', amount: 2970000, sourceType: 'TREASURY_FACILITY' })]);
    await expect(financing.recordDrawdown(reqOf(U.officer), f.id, { principal: 2500000 })).rejects.toThrow(/Only TZS 2,000,000/);
    await expect(financing.recordDrawdown(reqOf({ id: 'x', role: 'GCFO' }), f.id, { principal: 1 })).rejects.toThrow(/Treasury officer/);
  });

  it('puts an instalment due within 30 days in the queue and pays it through a released Treasury payment, posted once', async () => {
    const f = await loan();
    await financing.recordDrawdown(reqOf(U.officer), f.id, { principal: 1200000 });
    const s = await financing.generateSchedule(reqOf(U.officer), f.id, { principal: 1200000, count: 12, firstDueDate: day(10), method: 'ANNUITY' });
    expect(s.instalments).toHaveLength(12);
    const { rows } = await svc.queue(U.officer);
    const due = rows.filter((r) => r.sourceType === 'FACILITY_REPAYMENT');
    expect(due).toHaveLength(1); // only the one inside 30 days
    expect(due[0]).toMatchObject({ beneficiary: 'CRDB Bank', outstanding: s.instalments[0].amount, requiresAccount: false });

    const b = await svc.prepare(reqOf(U.officer), { lines: [{ sourceType: 'FACILITY_REPAYMENT', sourceId: due[0].sourceId, amount: due[0].outstanding }], accountId: 'bank', method: 'BANK_TRANSFER' });
    await svc.submitForRelease(reqOf(U.officer), b.id);
    await svc.approveRelease(reqOf(U.manager), b.id);
    await svc.approveRelease(reqOf(U.cfo), b.id);
    const out = await svc.confirmPaid(reqOf(U.officer), b.id, { reference: 'FT-LOAN-1', paidAt: new Date().toISOString() });
    expect(out.results).toEqual([expect.objectContaining({ ok: true })]);

    const inst = holder.db.tables.treasuryFacilityInstalment.find((i) => i.id === due[0].sourceId);
    expect(inst.status).toBe('PAID');
    const after = await financing.facilityDetail(U.officer, f.id);
    expect(after.drawn).toBeCloseTo(1200000 - s.instalments[0].principal, 2);
    expect(after.interestPaid).toBe(12000);

    const ledger = await loadTreasuryLedger({ companyId: 'co1' }, { gte: new Date(0), lte: day(1) });
    const repay = ledger.find((e) => e.memo.startsWith('Loan repayment'));
    expect(repay.legs).toEqual(expect.arrayContaining([
      { key: 'LOANS_PAYABLE', side: 'D', amount: s.instalments[0].principal },
      { key: 'FINANCE_COSTS', side: 'D', amount: 12000 },
      { key: 'CASH:bank', side: 'C', amount: s.instalments[0].amount },
    ]));
    expect(ledger.find((e) => e.memo.startsWith('Loan drawdown')).legs).toEqual(expect.arrayContaining([{ key: 'LOANS_PAYABLE', side: 'C', amount: 1200000 }]));
    expect(balanced(ledger)).toBe(true);
    // The line carries no posting of its own, so it is not posted twice.
    expect(holder.db.tables.paymentBatchItem[0].posting).toBeUndefined();
  });

  it('an overdraft is drawn by its account going below zero, and its charges post to finance costs', async () => {
    const f = await financing.createFacility(reqOf(U.officer), 'co1', { name: 'NMB overdraft', lender: 'NMB', kind: 'OVERDRAFT', limitAmount: 2000000, startDate: '2026-01-01', accountId: 'bank2' });
    holder.db.tables.finCashTransaction.push({ id: 'od', accountId: 'bank2', direction: 'OUT', amount: 1500000 });
    const st = await financing.facilityDetail(U.officer, f.id);
    expect(st).toMatchObject({ drawn: 1500000, headroom: 500000 });
    await expect(financing.recordDrawdown(reqOf(U.officer), f.id, { principal: 1 })).rejects.toThrow(/overdraft/);
    await financing.recordCharge(reqOf(U.officer), f.id, { interest: 25000, fees: 5000 });
    const ledger = await loadTreasuryLedger({ companyId: 'co1' }, { gte: new Date(0), lte: day(1) });
    expect(ledger[0].legs).toEqual([{ key: 'FINANCE_COSTS', side: 'D', amount: 30000 }, { key: 'CASH:bank2', side: 'C', amount: 30000 }]);
  });
});

describe('what an account can pay', () => {
  it('holds back the minimum balance, restrictions and guarantee margins, and the payment funds check respects them', async () => {
    await liquidity.setMinimum(reqOf(U.officer), 'bank', { minimumBalance: 2000000 });
    await liquidity.createRestriction(reqOf(U.officer), { accountId: 'bank', amount: 3000000, kind: 'LIEN', reason: 'Court order 12/2026' });
    await financing.createGuarantee(reqOf(U.officer), 'co1', { kind: 'PERFORMANCE', reference: 'BG-77', issuingBank: 'CRDB', beneficiary: 'TANROADS', amount: 4000000, issueDate: '2026-12-01', expiryDate: day(20), marginAccountId: 'bank', marginAmount: 1000000 });
    const pos = await liquidity.position(U.officer);
    const bank = pos.accounts.find((a) => a.id === 'bank');
    expect(bank).toMatchObject({ balance: 10000000, minimum: 2000000, restricted: 4000000, available: 4000000 });
    expect(pos.totals.TZS).toMatchObject({ available: 4000000, guarantees: 4000000 });

    // A transfer for more than what is available is refused; within it, it is committed at once.
    await expect(transfers.create(reqOf(U.officer), { fromAccountId: 'bank', toAccountId: 'bank2', amount: 4500000 })).rejects.toThrow(/Not enough available.*held back/);
    await transfers.create(reqOf(U.officer), { fromAccountId: 'bank', toAccountId: 'bank2', amount: 3000000 });
    const after = (await liquidity.position(U.officer)).accounts.find((a) => a.id === 'bank');
    expect(after).toMatchObject({ committed: 3000000, available: 1000000 });

    // Released, the restriction no longer holds anything back.
    await liquidity.releaseRestriction(reqOf(U.officer), holder.db.tables.treasuryRestriction[0].id, { note: 'Order lifted' });
    expect((await liquidity.position(U.officer)).accounts.find((a) => a.id === 'bank').available).toBe(4000000);
  });
});

describe('transfers', () => {
  it('moves money to a group company after release by others, and each company posts its own side', async () => {
    const t = await transfers.create(reqOf(U.officer), { fromAccountId: 'bank', toAccountId: 'sister', amount: 2500000, purpose: 'FUNDING', reason: 'Fuel float for January' });
    expect(t).toMatchObject({ kind: 'INTERCOMPANY', status: 'PENDING_APPROVAL' });
    await expect(transfers.approve(reqOf(U.officer), t.id)).rejects.toThrow(/someone else/);
    const inbox = await transfers.releaseInbox(U.manager);
    expect(inbox).toEqual([expect.objectContaining({ kind: 'TREASURY_TRANSFER', actionPath: `/treasury/transfers/${t.id}/release`, canAct: true })]);
    await transfers.approve(reqOf(U.manager), t.id);
    await transfers.approve(reqOf(U.cfo), t.id);
    await expect(transfers.complete(reqOf(U.officer), t.id, {})).rejects.toThrow(/reference/);
    const done = await transfers.complete(reqOf(U.officer), t.id, { reference: 'RTGS-881' });
    expect(done.status).toBe('COMPLETED');
    expect(holder.db.tables.finCashTransaction.map((c) => [c.accountId, c.direction, c.amount, c.sourceType])).toEqual([['bank', 'OUT', 2500000, 'INTERCOMPANY'], ['sister', 'IN', 2500000, 'INTERCOMPANY']]);
    expect(notes.some((n) => /Received from a group company/.test(n.title))).toBe(true);

    const range = { gte: new Date(0), lte: day(2) };
    const payer = await loadTreasuryLedger({ companyId: 'co1' }, range);
    expect(payer).toHaveLength(1);
    expect(payer[0].legs).toEqual([{ key: 'INTERCOMPANY', side: 'D', amount: 2500000 }, { key: 'CASH:bank', side: 'C', amount: 2500000 }]);
    const receiver = await loadTreasuryLedger({ companyId: 'co2' }, range);
    expect(receiver[0].legs).toEqual([{ key: 'CASH:sister', side: 'D', amount: 2500000 }, { key: 'INTERCOMPANY', side: 'C', amount: 2500000 }]);
    const group = await loadTreasuryLedger({ companyId: { in: ['co1', 'co2'] } }, range);
    const net = group.flatMap((e) => e.legs).filter((l) => l.key === 'INTERCOMPANY').reduce((s, l) => s + (l.side === 'D' ? l.amount : -l.amount), 0);
    expect(net).toBe(0); // nets out on consolidation

    const bal = await transfers.intercompanyBalances(U.officer);
    expect(bal).toEqual(expect.arrayContaining([
      expect.objectContaining({ company: 'Haulage Co', counterparty: 'Logistics Ltd', net: 2500000 }),
      expect.objectContaining({ company: 'Logistics Ltd', counterparty: 'Haulage Co', net: -2500000 }),
    ]));
  });

  it('completes an internal transfer as a Cash & Bank transfer, and refuses one across currencies', async () => {
    await expect(transfers.create(reqOf(U.officer), { fromAccountId: 'bank', toAccountId: 'usd', amount: 100 })).rejects.toThrow(/same currency/);
    const t = await transfers.create(reqOf(U.officer), { fromAccountId: 'bank', toAccountId: 'bank2', amount: 400000 });
    await transfers.approve(reqOf(U.manager), t.id);
    await transfers.approve(reqOf(U.cfo), t.id);
    await transfers.complete(reqOf(U.officer), t.id, { reference: 'INT-1' });
    const legs = holder.db.tables.finCashTransaction;
    expect(legs.every((c) => c.sourceType === 'TRANSFER' && c.transferGroup === legs[0].transferGroup)).toBe(true);
    expect(await loadTreasuryLedger({ companyId: 'co1' }, { gte: new Date(0), lte: day(2) })).toEqual([]); // the existing transfer posting covers it
  });

  it('sent back, it is a draft to fix and resubmit; rejected, it is cancelled', async () => {
    const t = await transfers.create(reqOf(U.officer), { fromAccountId: 'bank', toAccountId: 'bank2', amount: 100000 });
    await transfers.sendBack(reqOf(U.manager), t.id, { reason: 'Wrong account' });
    expect((await transfers.detail(reqOf(U.officer), t.id))).toMatchObject({ status: 'DRAFT', returnedReason: 'Wrong account', me: expect.objectContaining({ canEdit: true }) });
    await transfers.update(reqOf(U.officer), t.id, { amount: 120000 });
    await transfers.reject(reqOf(U.manager), t.id, { reason: 'Not needed now' });
    expect((await transfers.detail(reqOf(U.officer), t.id)).status).toBe('CANCELLED');
  });
});

describe('liquidity alerts and the forecast', () => {
  it('warns about minimums, overdue repayments and expiring guarantees, and tells Treasury and the GCFO daily', async () => {
    await liquidity.setMinimum(reqOf(U.officer), 'bank', { minimumBalance: 12000000 });
    const f = await financing.createFacility(reqOf(U.officer), 'co1', { name: 'Truck loan', lender: 'CRDB Bank', kind: 'TERM_LOAN', limitAmount: 1000000, startDate: '2026-01-01', accountId: 'bank' });
    await financing.recordDrawdown(reqOf(U.officer), f.id, { principal: 950000, date: '2026-12-01' });
    await financing.addInstalment(reqOf(U.officer), f.id, { dueDate: day(-3), principal: 100000, interest: 9000 });
    await financing.createGuarantee(reqOf(U.officer), 'co1', { kind: 'BID_BOND', reference: 'BB-1', issuingBank: 'NMB', beneficiary: 'TPA', amount: 50000, issueDate: '2026-11-01', expiryDate: day(5) });
    const list = await liquidity.alerts(U.officer);
    const codes = list.map((a) => a.code);
    expect(codes).toEqual(expect.arrayContaining(['BELOW_MINIMUM', 'INSTALMENT_OVERDUE', 'NEAR_LIMIT', 'GUARANTEE_EXPIRING']));
    expect(list[0].severity).toBe('CRITICAL');

    const out = await liquidity.runLiquidityAlerts();
    expect(out.sent).toBeGreaterThan(0);
    const recipients = new Set(notes.map((n) => n.userId));
    expect([...recipients].sort()).toEqual(['u-cfo', 'u-off', 'u-tm']);
    expect(notes.some((n) => /Cash shortfall forecast/.test(n.title))).toBe(true); // 12m must stay, ~1m forecast
  });

  it('adds what only Treasury knows to the forecast: loan instalments and recurring payments not yet raised', async () => {
    const f = await financing.createFacility(reqOf(U.officer), 'co1', { name: 'Truck loan', lender: 'CRDB Bank', kind: 'TERM_LOAN', limitAmount: 1000000, startDate: '2026-01-01', accountId: 'bank' });
    await financing.addInstalment(reqOf(U.officer), f.id, { dueDate: day(20), principal: 100000, interest: 5000 });
    holder.db.tables.treasuryRecurringPayment = [{ id: 'rec1', companyId: 'co1', name: 'Office rent', payee: 'Landlord', amount: 800000, currency: 'TZS', frequency: 'MONTHLY', nextDueDate: day(3), isActive: true, lastRaisedFor: null, endDate: null }];
    const data = await liquidity.forecast(U.officer);
    const extra = forecastCalls[0].extraLines;
    expect(extra.filter((l) => l.source === 'FACILITY')).toEqual([expect.objectContaining({ amount: 105000, category: 'LOAN_REPAYMENTS' })]);
    expect(extra.filter((l) => l.source === 'RECURRING').length).toBeGreaterThanOrEqual(3); // rent every month of the 13 weeks
    expect(data).toMatchObject({ floor: 0, treasuryLines: extra.length });
  });

  it('finds the first week below the floor (pure)', () => {
    const weeks = [{ week: 1, from: 'a', closingExpected: 500 }, { week: 2, from: 'b', closingExpected: 90 }, { week: 3, from: 'c', closingExpected: -5 }];
    expect(liquidity.belowFloor(weeks, 100)).toEqual({ week: 2, from: 'b', closing: 90, gap: 10 });
    expect(liquidity.belowFloor(weeks, -10)).toBeNull();
  });
});

describe('company scope', () => {
  it('shows only the companies the user can reach, and lists petty cash without shared records', async () => {
    const { companyScopeWhere } = await import('../src/utils/companyScope.js');
    const pettyCash = await import('../src/services/treasury/pettyCash.service.js');
    holder.db.tables.pettyCashFund = [
      { id: 'pc1', companyId: 'co1', name: 'HQ petty cash', currency: 'TZS', floatAmount: 100, lowBalanceThreshold: 10, bankAccountId: null, isActive: true },
      { id: 'pc2', companyId: 'co2', name: 'Logistics petty cash', currency: 'TZS', floatAmount: 100, lowBalanceThreshold: 10, bankAccountId: null, isActive: true },
    ];
    companyScopeWhere.mockImplementation(async (_u, field, _acting, opts) => (opts?.includeShared === false ? { [field]: 'co1' } : { OR: [{ [field]: 'co1' }, { [field]: null }] }));
    expect((await svc.treasuryCompanies(U.officer)).map((c) => c.id)).toEqual(['co1']);
    const { rows } = await pettyCash.list(U.officer);
    expect(rows.map((f) => f.id)).toEqual(['pc1']);
    companyScopeWhere.mockImplementation(async () => ({}));
  });
});
