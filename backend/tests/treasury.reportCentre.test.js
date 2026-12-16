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
const centre = await import('../src/services/treasury/reportCentre.service.js');
const ExcelJS = (await import('exceljs')).default;

const U = {
  officer: { id: 'u-off', role: 'TREASURY', actualRole: 'TREASURY', companyId: 'co1', firstName: 'Olivia', lastName: 'Officer' },
  driver: { id: 'u-drv', role: 'DRIVER', companyId: 'co1' },
};
const reqOf = (u) => ({ user: { ...u }, ip: '1.1.1.1', actingCompanyId: null });
const NOW = new Date();
const daysAgo = (n) => new Date(NOW.getTime() - n * 864e5);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// A fixed window, so the 1st of a month does not drop the fixtures.
const WINDOW = { from: iso(daysAgo(10)), to: iso(NOW) };

beforeEach(() => {
  holder.db = memoryPrisma({
    relations: {
      paymentBatch: { items: ['paymentBatchItem', 'batchId'] }, paymentBatchItem: { batch: ['paymentBatch', 'batchId', 'one'] },
      paymentRequest: { lines: ['paymentRequestLine', 'requestId'], approvals: ['paymentApproval', 'requestId'], beneficiary: ['beneficiary', 'beneficiaryId', 'one'], category: ['paymentCategory', 'categoryId', 'one'] },
      paymentRequestLine: { request: ['paymentRequest', 'requestId', 'one'] },
    },
    defaults: { paymentBatchItem: { status: 'PENDING', paidAt: null, dueDate: null }, finExpense: { paidAt: null }, finAccount: { minimumBalance: 0 } },
  });
  holder.db.$queryRaw = vi.fn(async () => []);
  const t = holder.db.tables;
  t.company = [{ id: 'co1', name: 'Haulage Co', deletedAt: null }];
  t.setting = [{ key: 'company.co1.module.treasury.enabled', value: 'true' }];
  t.user = [
    { id: 'u-off', role: 'TREASURY', isActive: true, companyId: 'co1', firstName: 'Olivia', lastName: 'Officer' },
    { id: 'u-req', role: 'OPERATIONS_MANAGER', isActive: true, companyId: 'co1', firstName: 'Rehema', lastName: 'Requester' },
    { id: 'u-fm', role: 'FINANCE_MANAGER', isActive: true, companyId: 'co1', firstName: 'Faraji', lastName: 'Finance' },
  ];
  t.finAccount = [{ id: 'bank', companyId: 'co1', name: 'CRDB Main', kind: 'BANK', currency: 'TZS', isActive: true, openingBalance: 5000000, minimumBalance: 0 }];
  t.finCashTransaction = [];
  t.finExpense = [
    { id: 'fx1', companyId: 'co1', number: 'EXP-0007', description: 'Office electricity', payee: 'TANESCO', amount: 210000, currency: 'TZS', status: 'PAID', accountId: null, expenseDate: daysAgo(2), createdById: 'u-req' },
    { id: 'fx2', companyId: 'co1', number: 'EXP-0008', description: 'Water', payee: 'DAWASA', amount: 90000, currency: 'TZS', status: 'APPROVED', accountId: null, expenseDate: daysAgo(1), createdById: 'u-req' },
    { id: 'fx3', companyId: 'co1', number: 'EXP-0009', description: 'Internet', payee: 'Zuku', amount: 50, currency: 'USD', status: 'APPROVED', accountId: null, expenseDate: daysAgo(1), createdById: 'u-off' },
  ];
  t.paymentBatch = [
    { id: 'b1', number: 'TP-0001', companyId: 'co1', name: 'Utilities', bankAccountId: 'bank', method: 'BANK_TRANSFER', currency: 'TZS', status: 'COMPLETED', createdById: 'u-off', createdAt: daysAgo(3), approvedAt: daysAgo(2), releaseApprovals: [{ by: { name: 'Tom Manager' } }] },
    { id: 'b2', number: 'TP-0002', companyId: 'co1', name: 'Water', bankAccountId: 'bank', method: 'BANK_TRANSFER', currency: 'TZS', status: 'PENDING_APPROVAL', createdById: 'u-off', createdAt: daysAgo(1) },
  ];
  t.paymentBatchItem = [
    { id: 'i1', companyId: 'co1', batchId: 'b1', sourceType: 'FINANCE_EXPENSE', sourceId: 'fx1', sourceNumber: 'EXP-0007', description: 'Office electricity', department: 'FINANCE', beneficiaryName: 'TANESCO', bankName: 'NMB', accountNumber: '2001', amount: 210000, currency: 'TZS', status: 'PAID', paidAt: daysAgo(2), reference: 'FT-1', createdAt: daysAgo(3), updatedAt: daysAgo(2) },
    { id: 'i2', companyId: 'co1', batchId: 'b2', sourceType: 'FINANCE_EXPENSE', sourceId: 'fx2', sourceNumber: 'EXP-0008', description: 'Water', department: 'FINANCE', beneficiaryName: 'DAWASA', bankName: 'CRDB', accountNumber: '3001', amount: 90000, currency: 'TZS', status: 'PENDING', createdAt: daysAgo(1), updatedAt: daysAgo(1) },
  ];
  t.paymentRequest = [
    { id: 'r1', number: 'PR-0001', companyId: 'co1', requestType: 'PAYMENT', requesterId: 'u-req', description: 'Tyres for T100', businessJustification: 'Worn out', currency: 'TZS', totalAmount: 800000, paidAmount: 0, outstandingAmount: 800000, paymentMethod: 'BANK_TRANSFER', status: 'REJECTED', priority: 'NORMAL', riskFlags: { department: 'WORKSHOP', payee: 'Tyre World' }, deletedAt: null, createdAt: daysAgo(2), updatedAt: daysAgo(1) },
    { id: 'r2', number: 'PR-0002', companyId: 'co1', requestType: 'BULK_PAYMENT', requesterId: 'u-req', description: 'Trip allowances', currency: 'TZS', totalAmount: 300000, paidAmount: 300000, outstandingAmount: 0, paymentMethod: 'MOBILE_MONEY', status: 'PAID', priority: 'NORMAL', riskFlags: { department: 'OPERATIONS' }, deletedAt: null, createdAt: daysAgo(1), updatedAt: daysAgo(1), paymentDate: daysAgo(1) },
  ];
  t.paymentRequestLine = [
    { id: 'l1', companyId: 'co1', requestId: 'r2', sequence: 1, beneficiaryName: 'Asha Juma', amount: 200000, status: 'PAID', paymentMethod: 'MOBILE_MONEY', mobileNumber: '0700' },
    { id: 'l2', companyId: 'co1', requestId: 'r2', sequence: 2, beneficiaryName: 'Ali Musa', amount: 100000, status: 'PAID', paymentMethod: 'MOBILE_MONEY', mobileNumber: '0711' },
  ];
  t.paymentApproval = [{ id: 'a1', companyId: 'co1', requestId: 'r1', stage: 'FINANCE_MANAGER', decision: 'REJECTED', decidedById: 'u-fm', decidedAt: daysAgo(1), comment: 'Get three quotations first' }];
  t.beneficiary = []; t.paymentCategory = [];
});

describe('the period', () => {
  it('turns presets into dates', () => {
    const now = new Date(2026, 11, 16, 10); // a Wednesday
    const fmt = (p) => [p.from, p.to].map((d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`);
    expect(fmt(centre.periodFor({ period: 'today' }, now))).toEqual(['2026-12-16', '2026-12-16']);
    expect(fmt(centre.periodFor({ period: 'this_week' }, now))).toEqual(['2026-12-14', '2026-12-16']);
    expect(fmt(centre.periodFor({ period: 'last_month' }, now))).toEqual(['2026-11-1', '2026-11-30']);
    expect(fmt(centre.periodFor({ period: 'last_quarter' }, now))).toEqual(['2026-7-1', '2026-9-30']);
    expect(fmt(centre.periodFor({ from: '2026-12-01', to: '2026-12-05' }, now))).toEqual(['2026-12-1', '2026-12-5']);
    expect(() => centre.periodFor({ from: '2026-12-05', to: '2026-12-01' }, now)).toThrow(/end comes before/);
  });
});

describe('payments report', () => {
  it('lists every line with who asked for it, who prepared and released it, and the queue', async () => {
    const r = await centre.centre(U.officer, WINDOW);
    const paid = r.rows.find((x) => x.key === 'i1');
    expect(paid).toMatchObject({ stage: 'PAID', stageLabel: 'Paid', beneficiary: 'TANESCO', requestedBy: 'Rehema Requester', preparedBy: 'Olivia Officer', releasedBy: 'Tom Manager', paidFrom: 'CRDB Main', reference: 'FT-1', amount: 210000 });
    expect(r.rows.find((x) => x.key === 'i2')).toMatchObject({ stage: 'AWAITING_RELEASE' });
    // fx3 is approved and in no payment yet: the queue.
    expect(r.rows.find((x) => x.key === 'Q:FINANCE_EXPENSE:fx3')).toMatchObject({ stage: 'AWAITING_TREASURY', currency: 'USD', amount: 50, requestedBy: 'Olivia Officer' });
    expect(r.totals.find((t) => t.currency === 'TZS')).toMatchObject({ count: 2, amount: 300000, completed: 210000, pending: 90000 });
  });

  it('filters by status group, search, requester and amount, and groups by day and status', async () => {
    const completed = await centre.centre(U.officer, { ...WINDOW, status: 'completed' });
    expect(completed.rows.map((x) => x.key)).toEqual(['i1']);
    const pending = await centre.centre(U.officer, { ...WINDOW, status: 'pending' });
    expect(pending.rows.map((x) => x.key).sort()).toEqual(['Q:FINANCE_EXPENSE:fx3', 'i2']);
    expect((await centre.centre(U.officer, { ...WINDOW, q: 'dawasa' })).rows.map((x) => x.key)).toEqual(['i2']);
    expect((await centre.centre(U.officer, { ...WINDOW, requester: 'olivia' })).rows.map((x) => x.key)).toEqual(['Q:FINANCE_EXPENSE:fx3']);
    expect((await centre.centre(U.officer, { ...WINDOW, minAmount: '100000' })).rows.map((x) => x.key)).toEqual(['i1']);
    expect((await centre.centre(U.officer, { ...WINDOW, currency: 'USD' })).total).toBe(1);
    const byStatus = await centre.centre(U.officer, { ...WINDOW, groupBy: 'status' });
    expect(byStatus.groups.map((g) => g.label).sort()).toEqual(['Awaiting Treasury', 'Awaiting release', 'Paid']);
    const byDay = await centre.centre(U.officer, { ...WINDOW, groupBy: 'day', status: 'completed,AWAITING_RELEASE' });
    expect(byDay.groups).toHaveLength(2);
  });

  it('keeps Treasury reports to Treasury', async () => {
    await expect(centre.centre(U.driver, {})).rejects.toThrow(/Treasury only/);
  });
});

describe('payment requests report', () => {
  it('shows rejected requests with who rejected them and why, and bulk requests with their beneficiaries', async () => {
    const r = await centre.centre(U.officer, { ...WINDOW, report: 'requests' });
    expect(r.rows.find((x) => x.number === 'PR-0001')).toMatchObject({ stage: 'REJECTED', requestedBy: 'Rehema Requester', decidedBy: 'Faraji Finance', note: 'Get three quotations first', beneficiary: 'Tyre World', department: 'WORKSHOP' });
    expect(r.rows.find((x) => x.number === 'PR-0002')).toMatchObject({ stage: 'PAID', beneficiary: 'Asha Juma, Ali Musa', beneficiaries: 2 });
    const rejected = await centre.centre(U.officer, { ...WINDOW, report: 'requests', status: 'rejected' });
    expect(rejected.rows.map((x) => x.number)).toEqual(['PR-0001']);
    expect((await centre.centre(U.officer, { ...WINDOW, report: 'requests', q: 'ali musa' })).rows.map((x) => x.number)).toEqual(['PR-0002']);
    expect(r.totals[0]).toMatchObject({ currency: 'TZS', count: 2, amount: 1100000, completed: 300000, rejected: 800000 });
  });
});

describe('exports', () => {
  it('makes a landscape PDF and an Excel workbook with summary and detail sheets', async () => {
    const pdf = await centre.exportReport(U.officer, { ...WINDOW, format: 'pdf', groupBy: 'month' });
    expect(pdf.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.name).toMatch(/^treasury-payments-.*\.pdf$/);

    const xlsx = await centre.exportReport(U.officer, { ...WINDOW, format: 'xlsx', report: 'requests', groupBy: 'requester' });
    expect(xlsx.name).toMatch(/^payment-requests-.*\.xlsx$/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Details', 'Beneficiary lines']);
    const details = wb.getWorksheet('Details');
    expect(details.getRow(1).values).toEqual(expect.arrayContaining(['Requested by', 'Reason', 'Rejection / return reason']));
    expect(details.rowCount).toBe(3);
    expect(wb.getWorksheet('Beneficiary lines').rowCount).toBe(3);
    const summary = wb.getWorksheet('Summary').getSheetValues().flat().filter(Boolean);
    expect(summary).toEqual(expect.arrayContaining(['Payment requests report', 'By requested by', 'Rehema Requester']));
  });
});
