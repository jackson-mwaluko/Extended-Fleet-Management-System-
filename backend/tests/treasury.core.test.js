import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryPrisma } from './helpers/memoryPrisma.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../src/config/prisma.js', () => ({ get default() { return holder.db; } }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => ({ id: 'n' })) }));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async () => true),
  companyScopeWhere: vi.fn(async () => ({})),
  accessibleCompanyIds: vi.fn(async () => 'ALL'),
}));
vi.mock('../src/services/finance/ledger.service.js', () => ({ converterFor: vi.fn(async () => ({ convert: (x) => x, currency: 'TZS' })) }));
// The sources pay through their own code; here we only check Treasury calls them once per line.
const paid = vi.hoisted(() => ({ requests: [], bills: [] }));
vi.mock('../src/services/payments/paymentRequest.service.js', () => ({
  recordPayment: vi.fn(async (id, user, p) => {
    paid.requests.push({ id, user: user.id, ...p });
    const r = holder.db.tables.paymentRequest.find((x) => x.id === id);
    r.paidAmount = Number(r.paidAmount) + p.amount; r.outstandingAmount = Number(r.totalAmount) - r.paidAmount; r.status = r.outstandingAmount <= 0 ? 'PAID' : 'PARTIALLY_PAID';
    return { execution: { id: `ex-${paid.requests.length}` } };
  }),
}));
vi.mock('../src/controllers/finance/payablesController.js', () => ({
  paySupplierBill: vi.fn(async (id, user, p) => { paid.bills.push({ id, ...p }); return { id: `sp-${paid.bills.length}` }; }),
}));

const svc = await import('../src/services/treasury/treasury.service.js');
const { recordPayment } = await import('../src/services/payments/paymentRequest.service.js');

const U = {
  officer: { id: 'u-off', role: 'TREASURY', actualRole: 'TREASURY', companyId: 'co1' },
  manager: { id: 'u-tm', role: 'TREASURY', actualRole: 'TREASURY_MANAGER', companyId: 'co1' },
  cfo: { id: 'u-cfo', role: 'GCFO', companyId: 'co1' },
  clerk: { id: 'u-fin', role: 'FINANCE_OFFICER', companyId: 'co1' },
};
const reqOf = (u) => ({ user: { ...u }, ip: '1.1.1.1', actingCompanyId: null });
const pr = (id, extra = {}) => ({ id, companyId: 'co1', number: `PR-2026-0000${id.slice(-1)}`, description: 'Road licence', status: 'READY_FOR_PAYMENT', totalAmount: 500000, paidAmount: 0, outstandingAmount: 500000, currency: 'TZS', dueDate: new Date('2026-12-20'), priority: 'NORMAL', deletedAt: null, riskFlags: { department: 'COMPLIANCE', payee: 'TRA' }, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  paid.requests = []; paid.bills = [];
  holder.db = memoryPrisma({
    relations: { paymentBatch: { items: ['paymentBatchItem', 'batchId'] }, paymentBatchItem: { batch: ['paymentBatch', 'batchId', 'one'] } },
    defaults: { paymentBatchItem: { status: 'PENDING', paidAt: null } },
  });
  const t = holder.db.tables;
  t.company = [{ id: 'co1', name: 'Test Co', deletedAt: null }, { id: 'co2', name: 'Other Co', deletedAt: null }];
  // Treasury is opt-in: on for co1 only.
  t.setting = [{ key: 'company.co1.module.treasury.enabled', value: 'true' }];
  t.user = [
    { id: 'u-off', role: 'TREASURY', isActive: true, companyId: 'co1', firstName: 'Olivia', lastName: 'Officer' },
    { id: 'u-tm', role: 'TREASURY_MANAGER', isActive: true, companyId: 'co1', firstName: 'Tom', lastName: 'Manager' },
    { id: 'u-cfo', role: 'GCFO', isActive: true, companyId: 'co1', firstName: 'Cara', lastName: 'CFO' },
  ];
  t.paymentRequest = [
    pr('pr1'),
    pr('pr2', { status: 'SUBMITTED' }), // still in approval: never payable
    pr('pr3', { companyId: 'co2' }), // Treasury off there: Finance pays it
  ];
  t.finSupplierBill = [
    { id: 'b1', companyId: 'co1', number: 'BILL-1', supplierName: 'Puma Energy', status: 'APPROVED', amount: 2000000, amountPaid: 500000, currency: 'TZS', dueDate: new Date('2026-12-01') },
    { id: 'b2', companyId: 'co1', number: 'BILL-2', supplierName: 'Garage', status: 'VERIFIED', amount: 100, amountPaid: 0, currency: 'TZS', dueDate: new Date('2026-12-01') },
  ];
  t.finAccount = [{ id: 'acc1', companyId: 'co1', name: 'CRDB Main', currency: 'TZS', isActive: true, openingBalance: 3000000 }, { id: 'acc-usd', companyId: 'co1', name: 'USD', currency: 'USD', isActive: true, openingBalance: 0 }];
  t.finCashTransaction = [{ id: 'ct1', accountId: 'acc1', direction: 'OUT', amount: 200000 }];
  t.finInvoice = [];
});

const lines = (...xs) => xs.map(([sourceType, sourceId, extra = {}]) => ({ sourceType, sourceId, beneficiaryName: 'Payee', bankName: 'CRDB', accountNumber: '0150123', ...extra }));

describe('the Treasury queue', () => {
  it('holds only what is approved and verified, for companies where Treasury pays', async () => {
    const { rows } = await svc.queue(U.officer);
    expect(rows.map((r) => r.number).sort()).toEqual(['BILL-1', 'PR-2026-00001']);
    const bill = rows.find((r) => r.number === 'BILL-1');
    expect(bill).toMatchObject({ outstanding: 1500000, status: 'PARTIALLY_PAID', overdue: true, beneficiary: 'Puma Energy' });
    await expect(svc.queue(U.clerk)).rejects.toThrow(/Treasury only/);
  });

  it('shares one status with every department (pure)', () => {
    expect(svc.treasuryStatus({ outstanding: 10, approved: 10 }, null)).toBe('AWAITING_TREASURY');
    expect(svc.treasuryStatus({ outstanding: 4, approved: 10 }, null)).toBe('PARTIALLY_PAID');
    expect(svc.treasuryStatus({ outstanding: 0, approved: 10 }, null)).toBe('PAID');
    expect(svc.treasuryStatus({ outstanding: 10, approved: 10 }, { status: 'PENDING', batch: { status: 'APPROVED' } })).toBe('SCHEDULED');
    expect(svc.treasuryStatus({ outstanding: 10, approved: 10 }, { status: 'PENDING', batch: { status: 'SUBMITTED' } })).toBe('PROCESSING');
  });
});

describe('preparing a payment', () => {
  it('never pays more than was approved, never anything unapproved, and needs the beneficiary\'s account', async () => {
    await expect(svc.prepare(reqOf(U.clerk), { lines: lines(['PAYMENT_REQUEST', 'pr1']), accountId: 'acc1' })).rejects.toThrow(/Only a Treasury officer/);
    await expect(svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1', { amount: 600000 }]), accountId: 'acc1' })).rejects.toThrow(/cannot pay more than was approved/);
    await expect(svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr2']), accountId: 'acc1' })).rejects.toThrow(/not approved and verified/);
    await expect(svc.prepare(reqOf(U.officer), { lines: lines(['SUPPLIER_BILL', 'b2']), accountId: 'acc1' })).rejects.toThrow(/not approved and verified/);
    await expect(svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr3']), accountId: 'acc1' })).rejects.toThrow(/not switched on/);
    await expect(svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1', { accountNumber: '' }]), accountId: 'acc1', method: 'BANK_TRANSFER' })).rejects.toThrow(/bank account number/);
    await expect(svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1']), accountId: 'acc-usd' })).rejects.toThrow(/is in USD/);
  });

  it('puts a line in one live payment only, and flags a look-alike payment', async () => {
    const a = await svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1']), accountId: 'acc1' });
    expect(a.number).toMatch(/^TP-\d{4}-00001$/);
    await expect(svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1']), accountId: 'acc1' })).rejects.toThrow(/already in payment TP-/);
    // Same beneficiary, same amount, different bill: allowed, but flagged for the approver.
    const b = await svc.prepare(reqOf(U.officer), { lines: lines(['SUPPLIER_BILL', 'b1', { amount: 500000 }]), accountId: 'acc1' });
    const item = holder.db.tables.paymentBatchItem.find((i) => i.batchId === b.id);
    expect(item.duplicateOf).toEqual([expect.objectContaining({ sourceNumber: 'PR-2026-00001', amount: 500000 })]);
    const { rows } = await svc.queue(U.officer);
    expect(rows.find((r) => r.number === 'PR-2026-00001')).toMatchObject({ status: 'SCHEDULED', instruction: { number: a.number } });
  });
});

describe('maker-checker release and execution', () => {
  async function released() {
    const b = await svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1'], ['SUPPLIER_BILL', 'b1', { amount: 1000000 }]), accountId: 'acc1', payOn: '2026-12-18' });
    await svc.submitForRelease(reqOf(U.officer), b.id);
    await svc.approveRelease(reqOf(U.manager), b.id, { note: 'ok' });
    await svc.approveRelease(reqOf(U.cfo), b.id, {});
    return b;
  }

  it('is released on the chain (Treasury Manager, then Group CFO), never by its preparer', async () => {
    const b = await svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1']), accountId: 'acc1' });
    const sent = await svc.submitForRelease(reqOf(U.officer), b.id);
    expect(sent.status).toBe('PENDING_APPROVAL');
    expect(sent.releaseLevels.map((l) => l.roles)).toEqual([['TREASURY_MANAGER'], ['GCFO']]);
    await expect(svc.approveRelease(reqOf(U.officer), b.id)).rejects.toThrow(/someone else must release/);
    await expect(svc.approveRelease(reqOf(U.cfo), b.id)).rejects.toThrow(/This step is for Treasury Manager/);
    // The CFO sees it in the approvals inbox, not yet as their turn.
    expect((await svc.releaseInbox(U.cfo)).map((x) => [x.kind, x.canAct])).toEqual([]);
    expect((await svc.releaseInbox(U.manager))[0]).toMatchObject({ kind: 'PAYMENT_RELEASE', canAct: true, actionPath: `/treasury/payments/${b.id}/release` });
    await svc.approveRelease(reqOf(U.manager), b.id);
    await expect(svc.approveRelease(reqOf(U.manager), b.id)).rejects.toThrow(/This step is for Group CFO/);
    const done = await svc.approveRelease(reqOf(U.cfo), b.id);
    expect(done.status).toBe('APPROVED');
    expect(done.releaseApprovals.map((a) => a.by.id)).toEqual(['u-tm', 'u-cfo']);
  });

  it('a returned payment goes back to the preparer as a draft', async () => {
    const b = await svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1']), accountId: 'acc1' });
    await svc.submitForRelease(reqOf(U.officer), b.id);
    await expect(svc.returnRelease(reqOf(U.manager), b.id, { reason: '' })).rejects.toThrow(/Say why/);
    const back = await svc.returnRelease(reqOf(U.manager), b.id, { reason: 'Wrong account number' });
    expect(back).toMatchObject({ status: 'DRAFT', returnedReason: 'Wrong account number' });
  });

  it('will not be sent for release without the funds, counting what is already committed', async () => {
    await released(); // commits 1,500,000 of the 2,800,000 balance
    holder.db.tables.paymentRequest.push(pr('pr4', { totalAmount: 1400000, outstandingAmount: 1400000 }));
    const b = await svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr4']), accountId: 'acc1' });
    await expect(svc.submitForRelease(reqOf(U.officer), b.id)).rejects.toThrow(/Not enough available.*1,300,000.*1,500,000 already committed/);
    const accts = await svc.accounts(U.officer);
    expect(accts.find((a) => a.id === 'acc1')).toMatchObject({ balance: 2800000, committed: 1500000, available: 1300000 });
  });

  it('pays each line once through its own source, then completes; a failed line goes back to the queue', async () => {
    const b = await released();
    await expect(svc.confirmPaid(reqOf(U.officer), b.id, {})).rejects.toThrow(/reference/);
    const lineIds = holder.db.tables.paymentBatchItem.filter((i) => i.batchId === b.id).map((i) => i.id);
    await svc.failLine(reqOf(U.officer), b.id, lineIds[1], { reason: 'Account closed at the bank' });
    const out = await svc.confirmPaid(reqOf(U.officer), b.id, { reference: 'FT2612345', paidAt: '2026-12-16' });
    expect(out.results).toEqual([expect.objectContaining({ ok: true, number: 'PR-2026-00001' })]);
    expect(paid.requests).toEqual([expect.objectContaining({ id: 'pr1', amount: 500000, accountId: 'acc1', reference: 'FT2612345', viaTreasury: true })]);
    expect(paid.bills).toEqual([]);
    expect(out.payment.status).toBe('COMPLETED');
    await expect(svc.confirmPaid(reqOf(U.officer), b.id, { reference: 'x' })).rejects.toThrow(/can be confirmed/);
    // The failed bill is payable again; the paid request is gone from the queue.
    const { rows } = await svc.queue(U.officer);
    expect(rows.map((r) => [r.number, r.status])).toEqual([['BILL-1', 'PARTIALLY_PAID']]);
    expect(await svc.statusFor('SUPPLIER_BILL', 'b1')).toMatchObject({ status: 'FAILED', failure: 'Account closed at the bank' });
  });

  it('only a Treasury officer executes, and a cancelled payment frees its lines', async () => {
    const b = await released();
    await expect(svc.confirmPaid(reqOf(U.cfo), b.id, { reference: 'x' })).rejects.toThrow(/Only a Treasury officer/);
    await expect(svc.cancel(reqOf(U.officer), b.id, { reason: '' })).rejects.toThrow(/Say why/);
    await svc.cancel(reqOf(U.officer), b.id, { reason: 'Supplier asked to be paid next week' });
    const again = await svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1']), accountId: 'acc1' });
    expect(again.status).toBe('DRAFT');
  });

  it('keeps a line claimed until its payment finishes', async () => {
    const b = await svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1']), accountId: 'acc1' });
    await svc.submitForRelease(reqOf(U.officer), b.id);
    await svc.approveRelease(reqOf(U.manager), b.id);
    await svc.approveRelease(reqOf(U.cfo), b.id);
    const line = holder.db.tables.paymentBatchItem.find((i) => i.batchId === b.id);

    const persist = recordPayment.getMockImplementation();
    let signalStarted;
    const started = new Promise((resolve) => { signalStarted = resolve; });
    let finishPayment;
    const paused = new Promise((resolve) => { finishPayment = resolve; });
    recordPayment.mockImplementationOnce(async (...args) => {
      signalStarted();
      await paused;
      return persist(...args);
    });
    const pending = svc.confirmPaid(reqOf(U.officer), b.id, { reference: 'First' });
    try {
      await started;
      await expect(svc.confirmPaid(reqOf(U.officer), b.id, { reference: 'Second' })).rejects.toThrow(/nothing left/);
      await expect(svc.failLine(reqOf(U.officer), b.id, line.id, { reason: 'Bank rejected' })).rejects.toThrow(/pending line/);
      await expect(svc.cancel(reqOf(U.officer), b.id, { reason: 'Cancelled' })).rejects.toThrow(/being confirmed/);
    } finally {
      finishPayment();
      await pending;
    }
    expect(paid.requests).toEqual([expect.objectContaining({ reference: 'First' })]);
  });
});

describe('the dashboard', () => {
  it('adds up cash, what is committed and available, and what waits', async () => {
    await (async () => {
      const b = await svc.prepare(reqOf(U.officer), { lines: lines(['PAYMENT_REQUEST', 'pr1']), accountId: 'acc1' });
      await svc.submitForRelease(reqOf(U.officer), b.id);
    })();
    const d = await svc.dashboard(U.officer);
    expect(d.cash).toEqual({ TZS: 2800000, USD: 0 });
    expect(d.committed.TZS).toBe(500000);
    expect(d.available.TZS).toBe(2300000);
    expect(d.awaitingTreasury).toMatchObject({ count: 1, amount: { TZS: 1500000 } });
    expect(d.awaitingRelease).toMatchObject({ count: 1, amount: { TZS: 500000 } });
    expect(d.overdue.count).toBe(1);
  });
});
