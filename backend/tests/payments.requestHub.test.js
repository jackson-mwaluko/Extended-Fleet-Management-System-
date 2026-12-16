import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryPrisma } from './helpers/memoryPrisma.js';

// The Payment Requests page: types, beneficiary lines, imports, drafts, tabs (2026-12-16).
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
vi.mock('../src/services/finance/ledger.service.js', () => ({
  converterFor: vi.fn(async () => ({ convert: (x) => x, currency: 'TZS' })),
  getFinanceSettings: vi.fn(async () => ({
    paymentLimits: { MOBILE_MONEY: 5000000 },
    paymentRequestCharges: [
      ['TRIP', 250000], ['LOCAL', 150000], ['TYRE', 120000], ['REPAIR', 135000], ['FLOAT', 2000000], ['EXTRA', 50000],
      ['TRUCK', 100000, 'PER_TRUCK'], ['TRAILER', 40000, 'PER_TRAILER'],
    ].map(([code, amount, basis = 'ONCE']) => ({ code, label: code, amount, basis, currency: 'TZS' })),
  })),
}));
vi.mock('../src/services/finance/guards.js', async (orig) => ({ ...(await orig()), withNumberRetry: (fn) => fn(), assertPeriodOpen: vi.fn(async () => {}) }));

const lines = await import('../src/services/payments/requestLines.js');
const imp = await import('../src/services/payments/requestImport.js');
const hub = await import('../src/services/payments/requestHub.service.js');
const amendSvc = await import('../src/services/payments/requestAmend.service.js');

const U = {
  clerk: { id: 'u-clerk', role: 'OPERATIONS_OFFICER', companyId: 'co1', firstName: 'Neema' },
  fm: { id: 'u-fm', role: 'FINANCE_MANAGER', companyId: 'co1', firstName: 'Fatma' },
};
const reqOf = (u) => ({ user: { ...u }, actingCompanyId: null });
const bank = (name, accountNumber, amount, extra = {}) => ({ beneficiaryName: name, paymentMethod: 'BANK_TRANSFER', bankName: 'NMB', accountName: name, accountNumber, amount, purpose: 'Allowance', ...extra });
const allowances = () => [
  bank('Asha Juma', '2011', 1, { chargeCodes: ['TRIP'] }),
  bank('Peter Mushi', '3022', undefined, { chargeCodes: ['LOCAL'] }),
];

beforeEach(() => {
  notes.length = 0;
  holder.db = memoryPrisma({
    relations: {
      paymentRequestLine: { request: ['paymentRequest', 'requestId', 'one'] },
      paymentBatchItem: { batch: ['paymentBatch', 'batchId', 'one'] },
    },
    defaults: { paymentRequest: { deletedAt: null, paidAmount: 0, requestType: 'PAYMENT' }, paymentRequestLine: { status: 'PENDING', paidAmount: 0 } },
  });
  const t = holder.db.tables;
  t.company = [{ id: 'co1', name: 'Haulage Co', deletedAt: null }];
  t.vehicle = [
    { id: 'truck1', companyId: 'co1', registrationNumber: 'T100AAA', deletedAt: null, isActive: true },
    { id: 'truck2', companyId: 'co1', registrationNumber: 'T200AAA', deletedAt: null, isActive: true },
    { id: 'foreign', companyId: 'co2', registrationNumber: 'T400BBB', deletedAt: null, isActive: true },
  ];
  t.trailer = [{ id: 'trailer1', companyId: 'co1', registrationNumber: 'T300AAA', deletedAt: null, isActive: true }];
  t.user = [
    { id: 'u-clerk', role: 'OPERATIONS_OFFICER', isActive: true, companyId: 'co1', firstName: 'Neema', lastName: 'Paul' },
    { id: 'u-fm', role: 'FINANCE_MANAGER', isActive: true, companyId: 'co1', firstName: 'Fatma', lastName: 'Ali' },
    { id: 'u-cfo', role: 'GCFO', isActive: true, companyId: 'co1', firstName: 'Cara', lastName: 'CFO' },
  ];
  t.finAccount = [
    { id: 'site', companyId: 'co1', name: 'Mbeya site account', kind: 'BANK', bankName: 'CRDB', accountNumber: '0150-9', currency: 'TZS', isActive: true },
    { id: 'usd', companyId: 'co1', name: 'USD account', kind: 'BANK', currency: 'USD', isActive: true },
  ];
  t.paymentCategory = [];
  t.paymentRequest = []; t.paymentRequestLine = []; t.paymentStatusHistory = []; t.paymentSupportingDocument = [];
});

describe('lines (pure)', () => {
  it('asks for what each payment method needs, and keeps only those fields', () => {
    const out = lines.validateLines([
      { beneficiaryName: 'Asha', paymentMethod: 'BANK_TRANSFER', amount: 100, mobileNumber: '0754' },
      { beneficiaryName: 'Peter', paymentMethod: 'MOBILE_MONEY', amount: 6000000, mobileNetwork: 'M-Pesa', mobileNumber: '0754123456' },
      { beneficiaryName: 'Acme GmbH', paymentMethod: 'INTERNATIONAL_TRANSFER', amount: 900, bankName: 'Deutsche', accountName: 'Acme', swiftCode: 'DEUTDEFF', country: 'Germany' },
      { beneficiaryName: 'Joe', paymentMethod: 'CORPORATE_CARD', amount: 50 },
    ], { type: 'BULK_PAYMENT', limits: { MOBILE_MONEY: 5000000 } });
    const msgs = out.errors.map((e) => `${e.line}:${e.message}`);
    expect(msgs).toEqual(expect.arrayContaining([
      '1:Bank is needed for bank transfer.', '1:Account number is needed for bank transfer.',
      '2:Mobile money pays at most TZS 5,000,000 a payment.',
      '4:Card (last 4 digits or name) is needed for corporate card.',
    ]));
    expect(out.errors.filter((e) => e.line === 3)).toEqual([]);
    expect(out.lines[0].mobileNumber).toBeNull(); // not a bank-transfer field
    expect(out.total).toBe(6001050);
  });

  it('refuses the same account and amount twice in one batch, and more than one line on a single payment', () => {
    const twice = lines.validateLines([bank('Asha', '2011', 500), bank('Asha J', '20-11', 500)], { type: 'BULK_PAYMENT' });
    expect(twice.errors).toEqual([expect.objectContaining({ line: 2, message: expect.stringMatching(/Same beneficiary and amount as line 1/) })]);
    expect(lines.validateLines([bank('A', '1', 1), bank('B', '2', 2)], { type: 'PAYMENT' }).errors[0].message).toMatch(/use a bulk request/);
  });

  it('funds one of the company\'s own accounts, in the request\'s currency', () => {
    const accounts = new Map([['site', { id: 'site', name: 'Mbeya site account', currency: 'TZS', accountNumber: '0150-9', bankName: 'CRDB' }], ['usd', { id: 'usd', name: 'USD account', currency: 'USD' }]]);
    const ok = lines.validateLines([{ fundAccountId: 'site', amount: 2000000, purpose: 'Site float' }], { type: 'ACCOUNT_FUNDING', fundAccounts: accounts });
    expect(ok.errors).toEqual([]);
    expect(ok.lines[0]).toMatchObject({ beneficiaryName: 'Mbeya site account', beneficiaryType: 'OWN_ACCOUNT', paymentMethod: 'INTERNAL_TRANSFER', accountNumber: '0150-9' });
    expect(lines.validateLines([{ fundAccountId: 'usd', amount: 5 }], { type: 'ACCOUNT_FUNDING', fundAccounts: accounts }).errors[0].message).toMatch(/is in USD/);
  });

  it('reads a CSV schedule with its own column names and method words', () => {
    const rows = imp.parseCsv('Payee;Charges;Method;Mobile;Network;Purpose\n"Juma, H";FUEL|TOLL;M-Pesa;0754123456;Vodacom;Fuel\nAsha;RENT;bank;;;"Rent ""Dec"""\n');
    const out = imp.rowsToLines(rows);
    expect(out).toEqual([
      expect.objectContaining({ beneficiaryName: 'Juma, H', chargeCodes: ['FUEL', 'TOLL'], paymentMethod: 'MOBILE_MONEY', mobileNumber: '0754123456', mobileNetwork: 'Vodacom' }),
      expect.objectContaining({ beneficiaryName: 'Asha', chargeCodes: ['RENT'], paymentMethod: 'BANK_TRANSFER', purpose: 'Rent "Dec"' }),
    ]);
    expect(() => imp.rowsToLines([['Name', 'Amount']])).toThrow(/Beneficiary and Charge codes/);
  });

  it('measures the time spent before each step', () => {
    const steps = hub.stepDurations([
      { type: 'STEP', action: 'SUBMIT', at: '2026-12-01T08:00:00Z' },
      { type: 'COMMENT', at: '2026-12-01T09:00:00Z' },
      { type: 'STEP', action: 'APPROVE_STEP', at: '2026-12-01T14:30:00Z' },
    ]);
    expect(steps.map((s) => [s.label, s.waitedHours])).toEqual([['Submitted', null], ['Approved', 6.5]]);
  });
});

describe('raising requests from the page', () => {
  it('prices attached trucks and trailers and adds extras using only the company catalogue', async () => {
    const body = {
      requestType: 'PAYMENT', description: 'Fleet permits and handling',
      fleetAssets: [{ id: 'truck1', type: 'TRUCK' }, { id: 'truck2', type: 'TRUCK' }, { id: 'trailer1', type: 'TRAILER' }],
      lines: [bank('Permits', '2011', 1, { chargeCodes: ['TRUCK', 'TRAILER', 'EXTRA'] })],
    };
    const request = await hub.create(reqOf(U.clerk), body);
    expect(request.amount).toBe(290000);
    expect(request.fleetAssets.map((asset) => asset.registrationNumber)).toEqual(['T100AAA', 'T200AAA', 'T300AAA']);
    expect(request.lines[0].charges.map(({ code, quantity, amount }) => [code, quantity, amount])).toEqual([
      ['TRUCK', 2, 200000], ['TRAILER', 1, 40000], ['EXTRA', 1, 50000],
    ]);
    await expect(hub.create(reqOf(U.clerk), { ...body, fleetAssets: [{ id: 'foreign', type: 'TRUCK' }] })).rejects.toThrow(/unavailable in this company/);
    await expect(hub.create(reqOf(U.clerk), { ...body, fleetAssets: [] })).rejects.toThrow(/Attach a truck/);
    await expect(hub.create(reqOf(U.clerk), { ...body, currency: 'USD' })).rejects.toThrow(/not available in USD/);
    await expect(hub.create(reqOf(U.clerk), { ...body, lines: [bank('Permits', '2011', 290000)] })).rejects.toThrow(/saved charges/);
  });

  it('a bulk payment needs its schedule attached, then goes to approval on the batch total with each line and line document kept', async () => {
    const body = { requestType: 'BULK_PAYMENT', description: 'December trip allowances', department: 'OPERATIONS', currency: 'TZS', lines: allowances() };
    await expect(hub.create(reqOf(U.clerk), body)).rejects.toThrow(/Attach payment schedule before submitting/);
    const d = await hub.create(reqOf(U.clerk), { ...body, documents: [{ docType: 'PAYMENT_SCHEDULE', fileName: 'schedule.xlsx', fileKey: 'k1' }, { docType: 'RECEIPT', fileName: 'asha.pdf', fileKey: 'k2', line: 1 }] });
    expect(d).toMatchObject({ status: 'SUBMITTED', amount: 400000, requestType: 'BULK_PAYMENT', typeLabel: 'Bulk payment', payee: '2 beneficiaries', department: 'OPERATIONS' });
    expect(d.lines.map((l) => [l.sequence, l.beneficiaryName, l.amount])).toEqual([[1, 'Asha Juma', 250000], [2, 'Peter Mushi', 150000]]);
    expect(d.lines[0].documents.map((x) => x.fileName)).toEqual(['asha.pdf']);
    expect(d.requestDocuments.map((x) => x.fileName)).toEqual(['schedule.xlsx']);
    expect(notes.some((n) => /Your approval: payment request/.test(n.title))).toBe(true);

    // The same account and amount again within 30 days: a warning, not a block.
    const again = await hub.check(reqOf(U.clerk), { requestType: 'PAYMENT', lines: [allowances()[0]] });
    expect(again.errors).toEqual([]);
    expect(again.warnings[0].message).toMatch(/Looks like PR-\d{4}-00001 \(Asha Juma, submitted\)/);
  });

  it('keeps a draft, lets the requester change and submit it, and lists it under the right tabs', async () => {
    const draft = await hub.create(reqOf(U.clerk), { requestType: 'PAYMENT', submit: false, description: 'Tyre repair at Makambako', paymentMethod: 'MOBILE_MONEY', lines: [{ beneficiaryName: 'Makambako Tyres', paymentMethod: 'MOBILE_MONEY', mobileNetwork: 'Airtel', mobileNumber: '0688123456', chargeCodes: ['TYRE'] }] });
    expect(draft.status).toBe('DRAFT');
    expect(notes).toEqual([]);
    let h = await hub.hub(reqOf(U.clerk), { tab: 'drafts' });
    expect(h.rows.map((r) => r.number)).toEqual([draft.number]);
    expect(h.counts).toMatchObject({ drafts: 1, mine: 0 });
    await expect(hub.updateDraft(reqOf(U.fm), draft.id, { description: 'x' })).rejects.toThrow(/Only the requester/);
    const changed = await hub.updateDraft(reqOf(U.clerk), draft.id, { lines: [{ beneficiaryName: 'Makambako Tyres', paymentMethod: 'MOBILE_MONEY', mobileNetwork: 'Airtel', mobileNumber: '0688123456', chargeCodes: ['REPAIR'] }] });
    expect(changed.amount).toBe(135000);
    const sent = await hub.submitDraft(reqOf(U.clerk), draft.id);
    expect(sent.status).toBe('SUBMITTED');
    h = await hub.hub(reqOf(U.clerk), { tab: 'mine' });
    expect(h.rows.map((r) => [r.number, r.lines, r.typeLabel])).toEqual([[draft.number, 1, 'Payment']]);
    // Someone outside Finance sees only their own requests in Finance's tabs.
    expect((await hub.hub(reqOf({ id: 'u-other', role: 'DISPATCHER', companyId: 'co1' }), { tab: 'mine' })).rows).toEqual([]);
  });

  it('an account funding request tops up an own account and posts nothing as an expense', async () => {
    const d = await hub.create(reqOf(U.fm), { requestType: 'ACCOUNT_FUNDING', description: 'Mbeya site float for January', lines: [{ fundAccountId: 'site', chargeCodes: ['FLOAT'] }] });
    expect(d).toMatchObject({ status: 'SUBMITTED', category: 'ACCOUNT_FUNDING', paymentMethod: 'INTERNAL_TRANSFER', payee: 'Mbeya site account' });
    const { loadPaymentRequestDocs } = await import('../src/services/finance/journal.service.js');
    holder.db.tables.paymentStatusHistory.push({ id: 'hx', companyId: 'co1', requestId: d.id, action: 'APPROVED', createdAt: new Date() });
    holder.db.tables.paymentExecution = [];
    holder.db.tables.paymentReversal = [];
    const docs = await loadPaymentRequestDocs({ companyId: 'co1' }, { gte: new Date(0), lte: new Date(Date.now() + 864e5) }, {
      ...holder.db,
      paymentStatusHistory: { findMany: async () => holder.db.tables.paymentStatusHistory.map((s) => ({ ...s, request: holder.db.tables.paymentRequest.find((r) => r.id === s.requestId) })) },
    });
    expect(docs.paymentRequests).toEqual([]);
  });
});

describe('amendments', () => {
  const base = { header: { description: 'Allowances', total: 400 }, lines: [{ id: 'l1', sequence: 1, beneficiaryName: 'Asha', accountNumber: '2011', amount: 250 }, { id: 'l2', sequence: 2, beneficiaryName: 'Peter', accountNumber: '3022', amount: 150 }] };

  it('tells a material change from a correction (pure)', () => {
    const lower = amendSvc.diffRequest(base, { header: { total: 350 }, lines: [{ ...base.lines[0], amount: 200 }, base.lines[1]] });
    expect(lower).toMatchObject({ material: false, changes: [{ field: 'total', from: 400, to: 350 }, { field: 'amount', line: 1, from: 250, to: 200 }] });
    expect(amendSvc.diffRequest(base, { header: { total: 400 }, lines: [{ ...base.lines[0], accountNumber: '9999' }, base.lines[1]] }).material).toBe(true);
    expect(amendSvc.diffRequest(base, { header: { total: 450 }, lines: [...base.lines, { sequence: 3, beneficiaryName: 'Joe', amount: 50 }] }).material).toBe(true);
    expect(amendSvc.diffRequest(base, { header: { description: 'December allowances' }, lines: base.lines })).toMatchObject({ material: false, changes: [{ field: 'description', label: 'Purpose' }] });
    const removed = amendSvc.diffRequest(base, { header: { total: 250 }, lines: [base.lines[0]] });
    expect(removed.changes.at(-1)).toMatchObject({ label: 'Beneficiary removed', line: 2 });
    expect(removed.material).toBe(false);
  });

  async function approvedRequest() {
    const d = await hub.create(reqOf(U.clerk), { requestType: 'BULK_PAYMENT', description: 'December trip allowances', currency: 'TZS', lines: allowances(), documents: [{ docType: 'PAYMENT_SCHEDULE', fileName: 's.xlsx', fileKey: 'k' }] });
    const row = holder.db.tables.paymentRequest.find((r) => r.id === d.id);
    row.status = 'APPROVED';
    holder.db.tables.paymentStatusHistory.push({ id: 'ha', companyId: 'co1', requestId: d.id, action: 'APPROVED', newStatus: 'APPROVED', createdAt: new Date() });
    return hub.detail(reqOf(U.fm), d.id);
  }

  it('Finance corrects a purpose without new approval, and raises an amount only through a fresh approval round', async () => {
    const d = await approvedRequest();
    notes.length = 0;
    await expect(amendSvc.amend(reqOf(U.fm), d.id, { description: 'x y z' })).rejects.toThrow(/Say why the request is amended/);
    await amendSvc.amend(reqOf(U.fm), d.id, { reason: 'Clearer purpose', description: 'December trip allowances, Mbeya route' });
    let after = await hub.detail(reqOf(U.fm), d.id);
    expect(after.status).toBe('APPROVED');
    expect(after.amendments[0]).toMatchObject({ reason: 'Clearer purpose', material: false, reapproval: false, byFinance: true, by: 'Fatma Ali' });
    expect(notes.some((n) => n.userId === 'u-clerk' && /Amended by Finance/.test(n.title))).toBe(true);

    const lines = after.lines.map((l) => ({ ...l, chargeCodes: l.sequence === 1 ? ['TRIP', 'EXTRA'] : ['LOCAL'] }));
    await amendSvc.amend(reqOf(U.fm), d.id, { reason: 'Invoice shows 300,000', lines });
    after = await hub.detail(reqOf(U.fm), d.id);
    expect(after).toMatchObject({ status: 'SUBMITTED', amount: 450000, outstandingAmount: 450000 });
    expect(after.amendments[0]).toMatchObject({ material: true, reapproval: true, statusBefore: 'APPROVED', statusAfter: 'SUBMITTED' });
    expect(after.amendments[0].changes).toEqual(expect.arrayContaining([{ field: 'amount', label: 'Amount', line: 1, from: 250000, to: 300000 }]));
    expect(after.lines.map((l) => l.id)).toEqual(d.lines.map((l) => l.id)); // lines kept, with their documents
    expect(after.done).toBe(0); // the earlier approvals no longer count
    expect(after.steps.map((s) => s.action)).toEqual(expect.arrayContaining(['AMEND', 'REAPPROVAL']));
  });

  it('only Finance amends; the requester corrects a returned request; lines in a Treasury payment are locked', async () => {
    const d = await approvedRequest();
    await expect(amendSvc.amend(reqOf(U.clerk), d.id, { reason: 'mine', description: 'Changed by me' })).rejects.toThrow(/Only Finance amends/);
    holder.db.tables.paymentBatchItem = [{ id: 'bi', sourceType: 'PAYMENT_REQUEST', sourceId: d.id, status: 'PENDING', batchId: 'b1' }];
    holder.db.tables.paymentBatch = [{ id: 'b1', number: 'TP-2026-00009', status: 'PENDING_APPROVAL' }];
    await expect(amendSvc.amend(reqOf(U.fm), d.id, { reason: 'fix', lines: d.lines })).rejects.toThrow(/Treasury payment/);
    holder.db.tables.paymentBatchItem = [];
    holder.db.tables.paymentRequest.find((r) => r.id === d.id).status = 'RETURNED';
    await amendSvc.amend(reqOf(U.clerk), d.id, { lines: d.lines.map((l) => ({ ...l, chargeCodes: l.charges.map((charge) => charge.code), mobileNumber: null, bankName: 'CRDB' })) });
    const after = await hub.detail(reqOf(U.clerk), d.id);
    expect(after).toMatchObject({ status: 'RETURNED', me: expect.objectContaining({ canResubmit: true, canAmend: true }) });
    expect(after.amendments[0]).toMatchObject({ byFinance: false, reason: 'Corrected by the requester', reapproval: false });
  });
});

describe('currencies offered on the form', () => {
  it('lists TZS and USD first, then the company\'s other currencies, with their saved charges', async () => {
    const list = await hub.currenciesFor('c1', {
      settings: { paymentRequestCharges: [{ code: 'A', currency: 'USD' }, { code: 'B', currency: 'USD' }, { code: 'C', currency: 'KES' }] },
      accounts: [{ currency: 'EUR' }, { currency: 'tzs' }],
    });
    expect(list.map((c) => c.code).slice(0, 2)).toEqual(['TZS', 'USD']);
    expect(list.map((c) => c.code)).toEqual(expect.arrayContaining(['EUR', 'KES']));
    expect(list.find((c) => c.code === 'USD')).toMatchObject({ name: 'US dollar', charges: 2 });
    expect(list.find((c) => c.code === 'TZS')).toMatchObject({ charges: 0, rateToTzs: 1 });
  });
});
