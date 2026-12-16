import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryPrisma } from './helpers/memoryPrisma.js';

// Payment requests phase 3: Treasury pays each beneficiary line; funding is a transfer (2026-12-16).
const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../src/config/prisma.js', () => ({ get default() { return holder.db; } }));
const notes = vi.hoisted(() => []);
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { notes.push(n); return n; }) }));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async () => true),
  companyScopeWhere: vi.fn(async (_u, field) => ({ [field]: 'co1' })),
  accessibleCompanyIds: vi.fn(async () => ['co1']),
  resolveWriteCompanyId: vi.fn(async () => 'co1'),
}));
vi.mock('../src/services/finance/ledger.service.js', () => ({ converterFor: vi.fn(async () => ({ convert: (x) => x, currency: 'TZS' })), getFinanceSettings: vi.fn(async () => ({ paymentRequestCharges: [
  { code: 'A250', label: 'Allowance', currency: 'TZS', basis: 'ONCE', amount: 250000 }, { code: 'A150', label: 'Allowance', currency: 'TZS', basis: 'ONCE', amount: 150000 },
  { code: 'TYRE', label: 'Tyre repair', currency: 'TZS', basis: 'ONCE', amount: 120000 }, { code: 'FLOAT', label: 'Site float', currency: 'TZS', basis: 'ONCE', amount: 2000000 },
] })) }));
vi.mock('../src/services/finance/guards.js', async (orig) => ({ ...(await orig()), withNumberRetry: (fn) => fn(), assertPeriodOpen: vi.fn(async () => {}), assertPostingPeriodOpen: vi.fn(async () => {}) }));
vi.mock('../src/controllers/finance/cashController.js', () => ({
  recordCashMovement: vi.fn(async (_tx, m) => holder.db.finCashTransaction.create({ data: { companyId: m.companyId, accountId: m.accountId, direction: m.direction, amount: m.amount, currency: m.currency, txnDate: m.txnDate, description: m.description, reference: m.reference || null, sourceType: m.sourceType, sourceId: m.sourceId || null, transferGroup: m.transferGroup || null } })),
}));
vi.mock('../src/controllers/finance/payablesController.js', () => ({ paySupplierBill: vi.fn() }));

const hub = await import('../src/services/payments/requestHub.service.js');
const treasury = await import('../src/services/treasury/treasury.service.js');
const pr = await import('../src/services/payments/paymentRequest.service.js');

const U = {
  clerk: { id: 'u-clerk', role: 'OPERATIONS_OFFICER', companyId: 'co1', firstName: 'Neema' },
  officer: { id: 'u-off', role: 'TREASURY', actualRole: 'TREASURY', companyId: 'co1' },
  manager: { id: 'u-tm', role: 'TREASURY', actualRole: 'TREASURY_MANAGER', companyId: 'co1' },
  cfo: { id: 'u-cfo', role: 'GCFO', companyId: 'co1' },
  fm: { id: 'u-fm', role: 'FINANCE_MANAGER', companyId: 'co1' },
};
const reqOf = (u) => ({ user: { ...u }, ip: '1.1.1.1', actingCompanyId: null });
const CODE = { 250000: 'A250', 150000: 'A150', 120000: 'TYRE' };
const bank = (name, accountNumber, amount) => ({ beneficiaryName: name, paymentMethod: 'BANK_TRANSFER', bankName: 'NMB', accountName: name, accountNumber, chargeCodes: [CODE[amount]], purpose: 'Allowance' });

beforeEach(() => {
  notes.length = 0;
  holder.db = memoryPrisma({
    relations: {
      paymentBatch: { items: ['paymentBatchItem', 'batchId'] }, paymentBatchItem: { batch: ['paymentBatch', 'batchId', 'one'] },
      paymentRequestLine: { request: ['paymentRequest', 'requestId', 'one'] },
    },
    defaults: {
      paymentBatchItem: { status: 'PENDING', paidAt: null }, paymentRequest: { deletedAt: null, paidAmount: 0, requestType: 'PAYMENT', mobileMoneyNumber: null },
      paymentRequestLine: { status: 'PENDING', paidAmount: 0, paidAt: null }, finAccount: { minimumBalance: 0 }, paymentExecution: { status: 'SUCCESS' },
    },
  });
  // Row locks (SELECT … FOR UPDATE) have nothing to lock in memory.
  holder.db.$queryRaw = vi.fn(async () => []);
  const t = holder.db.tables;
  t.company = [{ id: 'co1', name: 'Haulage Co', deletedAt: null }];
  t.setting = [{ key: 'company.co1.module.treasury.enabled', value: 'true' }];
  t.user = [
    { id: 'u-clerk', role: 'OPERATIONS_OFFICER', isActive: true, companyId: 'co1', firstName: 'Neema', lastName: 'Paul' },
    { id: 'u-off', role: 'TREASURY', isActive: true, companyId: 'co1', firstName: 'Olivia', lastName: 'Officer' },
    { id: 'u-tm', role: 'TREASURY_MANAGER', isActive: true, companyId: 'co1', firstName: 'Tom', lastName: 'Manager' },
    { id: 'u-cfo', role: 'GCFO', isActive: true, companyId: 'co1', firstName: 'Cara', lastName: 'CFO' },
    { id: 'u-fm', role: 'FINANCE_MANAGER', isActive: true, companyId: 'co1', firstName: 'Fatma', lastName: 'Ali' },
  ];
  t.finAccount = [
    { id: 'bank', companyId: 'co1', name: 'CRDB Main', kind: 'BANK', bankName: 'CRDB', currency: 'TZS', isActive: true, openingBalance: 50000000, minimumBalance: 0 },
    { id: 'site', companyId: 'co1', name: 'Mbeya site account', kind: 'BANK', bankName: 'NMB', accountNumber: '0150-9', currency: 'TZS', isActive: true, openingBalance: 0, minimumBalance: 0 },
  ];
  t.finCashTransaction = [];
  t.paymentCategory = []; t.paymentRequest = []; t.paymentRequestLine = []; t.paymentStatusHistory = []; t.paymentSupportingDocument = []; t.paymentExecution = [];
});

/** A request raised and approved, then verified and scheduled by Finance. */
async function ready(body) {
  const d = await hub.create(reqOf(U.clerk), body);
  const row = holder.db.tables.paymentRequest.find((r) => r.id === d.id);
  row.status = 'READY_FOR_PAYMENT';
  return d;
}
async function payThrough(lines, extra = {}) {
  const b = await treasury.prepare(reqOf(U.officer), { lines, accountId: 'bank', method: 'BANK_TRANSFER' });
  await treasury.submitForRelease(reqOf(U.officer), b.id);
  await treasury.approveRelease(reqOf(U.manager), b.id);
  await treasury.approveRelease(reqOf(U.cfo), b.id);
  return { b, out: extra.fail ? null : await treasury.confirmPaid(reqOf(U.officer), b.id, { reference: 'FT-77', paidAt: new Date().toISOString(), receiptKey: 'proof-1', receiptName: 'slip.pdf', ...extra }) };
}

describe('Treasury pays a request line by line', () => {
  it('queues each beneficiary on its own, pays one, and tracks the request as partly paid', async () => {
    const d = await ready({ requestType: 'BULK_PAYMENT', description: 'December allowances', lines: [bank('Asha Juma', '2011', 250000), bank('Peter Mushi', '3022', 150000)], documents: [{ docType: 'PAYMENT_SCHEDULE', fileName: 's.xlsx', fileKey: 'k' }] });
    const { rows } = await treasury.queue(U.officer);
    const mine = rows.filter((r) => r.requestId === d.id);
    expect(mine.map((r) => [r.sourceType, r.beneficiary, r.outstanding, r.accountNumber])).toEqual([
      ['PAYMENT_REQUEST_LINE', 'Asha Juma', 250000, '2011'], ['PAYMENT_REQUEST_LINE', 'Peter Mushi', 150000, '3022'],
    ]);
    expect(rows.some((r) => r.sourceType === 'PAYMENT_REQUEST' && r.sourceId === d.id)).toBe(false); // never as a whole

    const asha = mine[0];
    const { out } = await payThrough([{ sourceType: 'PAYMENT_REQUEST_LINE', sourceId: asha.sourceId, amount: 250000 }]);
    expect(out.results).toEqual([expect.objectContaining({ ok: true })]);
    const after = await hub.detail(reqOf(U.clerk), d.id);
    expect(after).toMatchObject({ status: 'PARTIALLY_PAID', paidAmount: 250000, outstandingAmount: 150000, lineSummary: { paid: 1, failed: 0, total: 2 } });
    expect(after.lines[0]).toMatchObject({ state: 'PAID', paymentReference: 'FT-77', payments: [expect.objectContaining({ amount: 250000, reference: 'FT-77' })] });
    expect(after.lines[0].documents.map((x) => x.docType)).toEqual(['PROOF_OF_PAYMENT']); // the proof goes with the line
    expect(after.lines[1].state).toBe('AWAITING_TREASURY');
    expect(holder.db.tables.finCashTransaction.map((c) => [c.accountId, c.direction, c.amount])).toEqual([['bank', 'OUT', 250000]]);
    // Asha's line is gone from the queue; Peter's remains.
    expect((await treasury.queue(U.officer)).rows.filter((r) => r.requestId === d.id).map((r) => r.beneficiary)).toEqual(['Peter Mushi']);

    // Reversed: Asha's line is open again.
    const ex = holder.db.tables.paymentExecution[0];
    await pr.reversePayment(ex.id, U.fm, { reason: 'Wrong account' });
    const reopened = await hub.detail(reqOf(U.clerk), d.id);
    expect(reopened.lines[0]).toMatchObject({ status: 'PENDING', paidAmount: 0 });
    expect(reopened.lines[0].payments[0]).toMatchObject({ reversed: true, reversalReason: 'Wrong account' });
  });

  it('a line the bank refuses goes back to the queue and the requester is told why', async () => {
    const d = await ready({ requestType: 'PAYMENT', description: 'Tyre repair', lines: [bank('Makambako Tyres', '4040', 120000)] });
    const line = (await treasury.queue(U.officer)).rows.find((r) => r.requestId === d.id);
    const { b } = await payThrough([{ sourceType: 'PAYMENT_REQUEST_LINE', sourceId: line.sourceId, amount: 120000 }], { fail: true });
    const item = holder.db.tables.paymentBatchItem.find((i) => i.batchId === b.id);
    notes.length = 0;
    await treasury.failLine(reqOf(U.officer), b.id, item.id, { reason: 'Account closed' });
    expect(notes).toEqual([expect.objectContaining({ userId: 'u-clerk', title: expect.stringMatching(/Payment failed: PR-\d{4}-\d{5}, line 1/), message: expect.stringMatching(/Account closed/) })]);
    const after = await hub.detail(reqOf(U.clerk), d.id);
    expect(after.lines[0]).toMatchObject({ state: 'FAILED', failures: [expect.objectContaining({ reason: 'Account closed' })] });
    expect(after.lineSummary.failed).toBe(1);
    expect((await treasury.queue(U.officer)).rows.some((r) => r.sourceId === line.sourceId)).toBe(true);
  });

  it('funds an own account as a transfer between the two accounts, and refuses to reverse it as a payment', async () => {
    const d = await ready({ requestType: 'ACCOUNT_FUNDING', description: 'Mbeya site float', lines: [{ fundAccountId: 'site', chargeCodes: ['FLOAT'] }] });
    const line = (await treasury.queue(U.officer)).rows.find((r) => r.requestId === d.id);
    expect(line).toMatchObject({ beneficiary: 'Mbeya site account', requiresAccount: false, toAccountId: 'site' });
    await payThrough([{ sourceType: 'PAYMENT_REQUEST_LINE', sourceId: line.sourceId, amount: 2000000 }]);
    const cash = holder.db.tables.finCashTransaction;
    expect(cash.map((c) => [c.accountId, c.direction, c.amount, c.sourceType])).toEqual([['bank', 'OUT', 2000000, 'TRANSFER'], ['site', 'IN', 2000000, 'TRANSFER']]);
    expect(cash[0].transferGroup).toBe(cash[1].transferGroup);
    const after = await hub.detail(reqOf(U.clerk), d.id);
    expect(after).toMatchObject({ status: 'PAID', outstandingAmount: 0, lines: [expect.objectContaining({ state: 'PAID' })] });
    expect(notes.some((n) => n.userId === 'u-clerk' && /Funded: Mbeya site account/.test(n.title))).toBe(true);
    await expect(pr.reversePayment(holder.db.tables.paymentExecution[0].id, U.fm, { reason: 'Not needed' })).rejects.toThrow(/move the money back with a transfer/);
  });
});
