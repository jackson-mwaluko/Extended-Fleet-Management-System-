import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryPrisma } from './helpers/memoryPrisma.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../src/config/prisma.js', () => ({ get default() { return holder.db; } }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => n) }));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async () => true),
  companyScopeWhere: vi.fn(async () => ({})),
  accessibleCompanyIds: vi.fn(async () => 'ALL'),
  resolveWriteCompanyId: vi.fn(async () => 'co1'),
}));
vi.mock('../src/services/finance/ledger.service.js', () => ({ converterFor: vi.fn(async () => ({ convert: (x) => x, currency: 'TZS' })), getFinanceSettings: vi.fn(async () => ({ invoiceTin: '100-200-300' })) }));
vi.mock('../src/utils/companyBrand.js', () => ({ loadBrand: vi.fn(async () => ({ company: { name: 'Haulage Co' }, brand: { primary: '#0A3AA9' }, addressLines: ['Plot 1, Dar es Salaam'] })), fetchLogo: vi.fn(async () => null) }));
vi.mock('../src/services/finance/guards.js', async (orig) => ({ ...(await orig()), assertPeriodOpen: vi.fn(async () => {}), assertPostingPeriodOpen: vi.fn(async () => {}) }));
vi.mock('../src/controllers/finance/cashController.js', () => ({
  recordCashMovement: vi.fn(async (_tx, m) => holder.db.finCashTransaction.create({ data: { companyId: m.companyId, accountId: m.accountId, direction: m.direction, amount: m.amount, currency: m.currency, txnDate: m.txnDate, description: m.description, reference: m.reference || null, sourceType: m.sourceType, sourceId: m.sourceId || null } })),
}));
vi.mock('../src/services/payments/paymentRequest.service.js', () => ({ recordPayment: vi.fn(), createPaymentRequest: vi.fn() }));
vi.mock('../src/controllers/finance/payablesController.js', () => ({ paySupplierBill: vi.fn() }));

const svc = await import('../src/services/treasury/treasury.service.js');
const docs = await import('../src/services/treasury/documents.service.js');
const reports = await import('../src/services/treasury/reports.service.js');

const U = {
  officer: { id: 'u-off', role: 'TREASURY', actualRole: 'TREASURY', companyId: 'co1' },
  manager: { id: 'u-tm', role: 'TREASURY', actualRole: 'TREASURY_MANAGER', companyId: 'co1' },
  cfo: { id: 'u-cfo', role: 'GCFO', companyId: 'co1' },
};
const reqOf = (u) => ({ user: { ...u }, ip: '1.1.1.1', actingCompanyId: null });

beforeEach(() => {
  holder.db = memoryPrisma({
    relations: { paymentBatch: { items: ['paymentBatchItem', 'batchId'] }, paymentBatchItem: { batch: ['paymentBatch', 'batchId', 'one'] } },
    defaults: { paymentBatchItem: { status: 'PENDING', paidAt: null }, finExpense: { paidAt: null }, finAccount: { minimumBalance: 0 } },
  });
  const t = holder.db.tables;
  t.company = [{ id: 'co1', name: 'Haulage Co', deletedAt: null }];
  t.setting = [{ key: 'company.co1.module.treasury.enabled', value: 'true' }];
  t.user = [
    { id: 'u-off', role: 'TREASURY', isActive: true, companyId: 'co1', firstName: 'Olivia', lastName: 'Officer' },
    { id: 'u-tm', role: 'TREASURY_MANAGER', isActive: true, companyId: 'co1', firstName: 'Tom', lastName: 'Manager' },
    { id: 'u-cfo', role: 'GCFO', isActive: true, companyId: 'co1', firstName: 'Cara', lastName: 'CFO' },
  ];
  t.finAccount = [{ id: 'bank', companyId: 'co1', name: 'CRDB Main', kind: 'BANK', bankName: 'CRDB Bank', accountNumber: '0150-111', currency: 'TZS', isActive: true, openingBalance: 5000000, minimumBalance: 0 }];
  t.finCashTransaction = [];
  t.finExpense = [
    { id: 'fx1', companyId: 'co1', number: 'EXP-0007', description: 'Office electricity', payee: 'TANESCO', amount: 210000, currency: 'TZS', status: 'APPROVED', accountId: null, expenseDate: new Date('2026-12-10'), createdById: 'u-off' },
    { id: 'fx2', companyId: 'co1', number: 'EXP-0008', description: 'Water', payee: 'DAWASA', amount: 90000, currency: 'TZS', status: 'APPROVED', accountId: null, expenseDate: new Date('2026-12-11'), createdById: 'u-off' },
  ];
});

const lines = [
  { sourceType: 'FINANCE_EXPENSE', sourceId: 'fx1', amount: 210000, beneficiaryName: 'TANESCO', bankName: 'NMB', accountNumber: '2001' },
  { sourceType: 'FINANCE_EXPENSE', sourceId: 'fx2', amount: 90000, beneficiaryName: 'DAWASA', bankName: 'CRDB', accountNumber: '3001' },
];

describe('amount in words', () => {
  it('writes the amount the way a voucher does', () => {
    expect(docs.amountInWords(1234567.5, 'TZS')).toBe('TZS one million, two hundred and thirty-four thousand, five hundred and sixty-seven and 50/100 only');
    expect(docs.amountInWords(300000, 'TZS')).toBe('TZS three hundred thousand only');
    expect(docs.amountInWords(0, 'USD')).toBe('USD zero only');
  });
});

describe('payment documents', () => {
  it('prints a voucher at any stage, but the bank instruction and bank file only once released', async () => {
    const b = await svc.prepare(reqOf(U.officer), { lines, accountId: 'bank', method: 'BANK_TRANSFER' });
    const draft = await docs.voucherPdf(reqOf(U.officer), b.id);
    expect(draft.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(draft.status).toBe('DRAFT');
    await expect(docs.bankInstructionPdf(reqOf(U.officer), b.id)).rejects.toThrow(/once the payment is released/);
    await expect(docs.bankFileCsv(reqOf(U.officer), b.id)).rejects.toThrow(/released/);

    await svc.submitForRelease(reqOf(U.officer), b.id);
    await svc.approveRelease(reqOf(U.manager), b.id);
    await svc.approveRelease(reqOf(U.cfo), b.id);
    const letter = await docs.bankInstructionPdf(reqOf(U.officer), b.id);
    expect(letter.buffer.length).toBeGreaterThan(1000);
    expect(letter.title).toMatch(/Bank instruction TP-\d{4}-00001 · CRDB Bank/);
    const file = await docs.bankFileCsv(reqOf(U.officer), b.id);
    const rows = file.csv.split('\r\n');
    expect(rows[0]).toBe('Beneficiary,Bank,Account number,Amount,Currency,Reference,Narration,Pay on');
    expect(rows.slice(1).map((r) => r.split(',').slice(0, 4).join(','))).toEqual(['TANESCO,NMB,2001,210000.00', 'DAWASA,CRDB,3001,90000.00']);
  });
});

describe('reports', () => {
  it('sums what was paid by kind and account, with the turnaround', async () => {
    const b = await svc.prepare(reqOf(U.officer), { lines, accountId: 'bank', method: 'BANK_TRANSFER' });
    await svc.submitForRelease(reqOf(U.officer), b.id);
    await svc.approveRelease(reqOf(U.manager), b.id);
    await svc.approveRelease(reqOf(U.cfo), b.id);
    await svc.confirmPaid(reqOf(U.officer), b.id, { reference: 'FT-9', paidAt: new Date().toISOString() });
    const r = await reports.report(U.officer, {});
    expect(r.payments.totals).toEqual([{ currency: 'TZS', count: 2, amount: 300000 }]);
    expect(r.payments.bySource).toEqual([expect.objectContaining({ key: 'FINANCE_EXPENSE', amount: 300000 })]);
    expect(r.payments.byAccount[0]).toMatchObject({ account: 'CRDB Main', amount: 300000 });
    expect(r.turnaround.completed).toBe(1);
    expect(r.cash[0]).toMatchObject({ name: 'CRDB Main', out: 300000, closing: 4700000 });
    const csv = await reports.paymentsCsv(U.officer, {});
    expect(csv.csv.split('\r\n')).toHaveLength(3);
    await expect(reports.report(U.officer, { from: '2026-01-10', to: '2026-01-01' })).rejects.toThrow(/before the start/);
    await expect(reports.report({ id: 'x', role: 'DRIVER' }, {})).rejects.toThrow(/Treasury only/);
  });
});

describe('dashboard overview', () => {
  it('sums money in and out this month without own-account transfers, against last month, with running totals', () => {
    const now = new Date(2026, 11, 16, 12);
    const accounts = [{ id: 'bank', kind: 'BANK', currency: 'TZS', balance: 1000 }, { id: 'cash', kind: 'CASH', currency: 'TZS', balance: 100 }];
    const rows = [
      { accountId: 'bank', direction: 'IN', amount: 500, currency: 'TZS', txnDate: new Date(2026, 11, 2), sourceType: 'RECEIPT' },
      { accountId: 'bank', direction: 'OUT', amount: 200, currency: 'TZS', txnDate: new Date(2026, 11, 5), sourceType: 'TREASURY_PAYMENT' },
      { accountId: 'bank', direction: 'OUT', amount: 50, currency: 'TZS', txnDate: new Date(2026, 11, 6), sourceType: 'TRANSFER' },
      { accountId: 'cash', direction: 'IN', amount: 50, currency: 'TZS', txnDate: new Date(2026, 11, 6), sourceType: 'TRANSFER' },
      { accountId: 'bank', direction: 'IN', amount: 400, currency: 'TZS', txnDate: new Date(2026, 10, 10), sourceType: 'RECEIPT' },
      { accountId: 'bank', direction: 'IN', amount: 999, currency: 'TZS', txnDate: new Date(2026, 10, 20), sourceType: 'RECEIPT' }, // after the same days of last month
    ];
    const o = svc.flowSummary(rows, accounts, { now }).TZS;
    expect(o).toMatchObject({ cashAtBank: 1000, cashOnHand: 100, inflows: 500, outflows: 200, net: 300, inflowsChange: 25, outflowsChange: null });
    expect(o.cashAtBankChange).toBeCloseTo(((1000 - 750) / 750) * 100, 0); // 750 at the start of the month
    expect(o.cashOnHandChange).toBe(100); // 50 → 100
    expect(o.trend).toHaveLength(16);
    expect(o.trend.at(-1)).toMatchObject({ inflows: 500, outflows: 200 });
    expect(o.trend[2]).toMatchObject({ inflows: 500, outflows: 0 });
  });
});

describe('payments list and summary', () => {
  it('counts payments by status, completions and money paid this month, and lists each payment\'s payees and kinds', async () => {
    const b = await svc.prepare(reqOf(U.officer), { lines, accountId: 'bank', method: 'BANK_TRANSFER' });
    await svc.submitForRelease(reqOf(U.officer), b.id);
    await svc.approveRelease(reqOf(U.manager), b.id);
    await svc.approveRelease(reqOf(U.cfo), b.id);
    await svc.confirmPaid(reqOf(U.officer), b.id, { reference: 'FT-9', paidAt: new Date().toISOString() });
    const s = await svc.paymentSummary(U.officer);
    expect(s.counts).toEqual({ COMPLETED: 1 });
    expect(s.completed.thisMonth).toBe(1);
    expect(s.paid.thisMonth).toEqual({ TZS: 300000 });
    const [row] = await svc.list(U.officer, { status: 'COMPLETED' });
    expect(row).toMatchObject({ payee: '2 payees', kinds: ['FINANCE_EXPENSE'], description: 'EXP-0007, EXP-0008', failed: 0 });
  });
});
