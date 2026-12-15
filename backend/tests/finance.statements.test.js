import { beforeEach, describe, expect, it, vi } from 'vitest';

// Customer and vendor ledgers, financial statements from the journal, and
// bank reconciliation. The database is mocked.
const store = vi.hoisted(() => new Map());
const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(async () => []),
  $transaction: vi.fn(async (run) => run(db)),
  setting: {
    findUnique: vi.fn(async ({ where }) => (store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null)),
    upsert: vi.fn(async ({ where, create, update }) => { store.set(where.key, (store.has(where.key) ? update : create).value); return {}; }),
  },
  finCashTransaction: { findMany: vi.fn(async () => []), updateMany: vi.fn(async ({ where }) => ({ count: where.id.in.length })) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));

const { buildLedger, customerEntries, vendorEntries, openItemAgeing } = await import('../src/services/finance/ledgers.service.js');
const {
  balanceSheet, cashFlow, classify, convertLines, openingEntries, profitAndLoss, trialBalance, overview,
} = await import('../src/services/finance/statements.service.js');
const { buildJournal } = await import('../src/services/finance/journal.service.js');
const { finishReconciliation, undoLastReconciliation, worksheet } = await import('../src/services/finance/bankRec.service.js');
const { statementRows, monthsIn, cashActivities } = await import('../src/controllers/finance/statementsController.js');
const { statementLayout, renderStatementPdf, renderLedgerPdf } = await import('../src/services/finance/statementPdf.service.js');

const d = (s) => new Date(`${s}T10:00:00Z`);
beforeEach(() => { vi.clearAllMocks(); store.clear(); });

describe('customer ledger', () => {
  const invoices = [
    { id: 'i1', number: 'INV-1', clientId: 'c1', customerName: 'Acme', currency: 'TZS', total: 1000, amountPaid: 600, issueDate: d('2026-10-05'), dueDate: d('2026-11-04') },
    { id: 'i2', number: 'INV-2', clientId: 'c1', customerName: 'Acme', currency: 'TZS', total: 500, amountPaid: 0, issueDate: d('2026-11-10'), dueDate: d('2026-12-10') },
    { id: 'i3', number: 'INV-3', clientId: 'c1', customerName: 'Acme', currency: 'USD', total: 80, amountPaid: 0, issueDate: d('2026-11-12'), dueDate: d('2026-12-12') },
  ];
  const receipts = [
    { id: 'r1', number: 'RCT-1', invoiceId: 'i1', amount: 600, receivedAt: d('2026-10-20') },
    { id: 'r2', number: 'RCT-2', invoiceId: 'i1', amount: 200, receivedAt: d('2026-11-15'), reversedAt: d('2026-11-16'), reversalReason: 'bounced' },
  ];

  it('keeps one ledger per currency, never adding USD to TZS', () => {
    const parties = customerEntries({ invoices, receipts });
    expect(parties.map((p) => p.currency).sort()).toEqual(['TZS', 'USD']);
    expect(parties.find((p) => p.currency === 'TZS').entries).toHaveLength(5);
  });

  it('brings the balance forward and runs it through the period', () => {
    const tzs = customerEntries({ invoices, receipts }).find((p) => p.currency === 'TZS');
    const l = buildLedger(tzs.entries, { from: d('2026-11-01'), to: d('2026-11-30') });
    expect(l.opening).toBe(400); // 1,000 invoiced less 600 received in October
    expect(l.lines.map((x) => [x.type, x.balance])).toEqual([['INVOICE', 900], ['RECEIPT', 700], ['RECEIPT_REVERSAL', 900]]);
    expect(l).toMatchObject({ debit: 700, credit: 200, closing: 900 });
  });

  it('ages what is still open by due date', () => {
    const tzs = customerEntries({ invoices, receipts }).find((p) => p.currency === 'TZS');
    expect(openItemAgeing(tzs.invoices, d('2026-12-11'))).toMatchObject({ current: 0, d1_30: 500, d31_60: 400, total: 900 });
  });

  it('builds a vendor ledger the other way round: bills raise what we owe', () => {
    const parties = vendorEntries({
      bills: [{ id: 'b1', number: 'BILL-1', vendorId: 'v1', supplierName: 'Tyres Ltd', supplierInvoiceNo: 'T-77', currency: 'TZS', amount: 300, amountPaid: 100, billDate: d('2026-11-01'), dueDate: d('2026-11-30') }],
      payments: [{ id: 'p1', number: 'PAY-1', billId: 'b1', amount: 100, paidAt: d('2026-11-05') }],
    });
    const l = buildLedger(parties[0].entries, { side: 'vendor' });
    expect(l.lines.map((x) => [x.memo, x.balance])).toEqual([['Bill T-77', 300], ['Payment for T-77', 200]]);
  });
});

describe('financial statements', () => {
  const ident = (amount) => Number(amount);
  const docs = {
    invoices: [{ id: 'i1', number: 'INV-1', customerName: 'Acme', currency: 'TZS', total: 1180, subtotal: 1000, discountAmount: 0, taxAmount: 180, issueDate: d('2026-11-02') }],
    receipts: [{ id: 'r1', number: 'RCT-1', accountId: 'bank', amount: 1180, currency: 'TZS', receivedAt: d('2026-11-20') }],
    bills: [{ id: 'b1', number: 'BILL-1', supplierName: 'Tyres Ltd', category: 'WORKSHOP', currency: 'TZS', amount: 300, billDate: d('2026-11-05') }],
    payments: [{ id: 'p1', number: 'PAY-1', accountId: 'bank', amount: 300, currency: 'TZS', paidAt: d('2026-11-25') }],
    expenses: [{ id: 'e1', number: 'EXP-1', description: 'Office rent', category: 'ADMINISTRATION', accountId: 'bank', amount: 200, currency: 'TZS', expenseDate: d('2026-11-10'), status: 'APPROVED' }],
  };
  const accounts = [{ id: 'bank', name: 'Main bank', currency: 'TZS', openingBalance: 5000, openingDate: d('2026-01-01') }];
  const raw = [...openingEntries(accounts), ...buildJournal(docs)];
  const { lines } = convertLines(raw, (a) => ident(a));
  const names = new Map([['CASH:bank', 'Main bank']]);

  it('classifies posting keys', () => {
    expect(classify('CASH:x', 'Main bank')).toMatchObject({ type: 'ASSET', label: 'Main bank' });
    expect(classify('COST:FUEL')).toMatchObject({ type: 'EXPENSE', group: 'Direct trip costs' });
    expect(classify('COST:ADMINISTRATION')).toMatchObject({ type: 'EXPENSE', group: 'Overheads' });
    expect(classify('PAYE_PAYABLE')).toMatchObject({ type: 'LIABILITY', group: 'Payroll payables' });
  });

  it('works out gross and net profit', () => {
    const pl = profitAndLoss(lines, names, { from: d('2026-11-01'), to: d('2026-11-30') });
    expect(pl.totals).toMatchObject({ revenue: 1000, direct: 300, grossProfit: 700, overheads: 200, netProfit: 500 });
    expect(pl.margins).toEqual({ gross: 70, net: 50 });
  });

  it('balances the balance sheet, with profit to date in equity', () => {
    const bs = balanceSheet(lines, names, { to: d('2026-11-30') });
    expect(bs.assets.total).toBe(5680); // 5,000 + 1,180 − 300 − 200
    expect(bs.liabilities.total).toBe(180); // output VAT
    expect(bs.equity.total).toBe(5500); // 5,000 opening + 500 profit
    expect(bs.balanced).toBe(true);
  });

  it('keeps split postings balanced after currency rounding', () => {
    const date = d('2026-11-02');
    const lines = [
      { doc: 'INV:USD', date, currency: 'USD', key: 'AR', debit: 1, credit: 0 },
      { doc: 'INV:USD', date, currency: 'USD', key: 'REVENUE', debit: 0, credit: 0.5 },
      { doc: 'INV:USD', date, currency: 'USD', key: 'TAX_OUTPUT', debit: 0, credit: 0.5 },
    ];
    const converted = convertLines(lines, (amount) => amount * 1.01).lines;
    expect(converted.map((line) => line.value)).toEqual([1.01, -0.51, -0.5]);
    expect(trialBalance(converted, new Map())).toMatchObject({ debit: 1.01, credit: 1.01, balanced: true });
  });

  it('lists cash in and out by what it was for', () => {
    const cf = cashFlow(lines, { from: d('2026-11-01'), to: d('2026-11-30') });
    expect(cf).toMatchObject({ opening: 5000, totalIn: 1180, totalOut: 500, net: 680, closing: 5680 });
    expect(cf.inflows).toEqual([{ label: 'Received from customers', amount: 1180 }]);
    expect(cf.outflows).toEqual([{ label: 'Paid to suppliers', amount: 300 }, { label: 'Operating expenses paid', amount: 200 }]);
  });

  it('has a trial balance whose debits equal its credits', () => {
    const tb = trialBalance(lines, names, { to: d('2026-11-30') });
    expect(tb).toMatchObject({ debit: 6180, credit: 6180, balanced: true });
  });

  it('leaves out whole documents in a currency with no rate', () => {
    const usd = buildJournal({ invoices: [{ ...docs.invoices[0], id: 'iu', currency: 'USD' }] });
    const res = convertLines([...raw, ...usd], (a, c) => (c === 'USD' ? null : Number(a)));
    expect(res.skippedDocuments).toBe(1);
    expect(res.unconverted).toEqual({ USD: 1180 });
    expect(trialBalance(res.lines, names, {}).balanced).toBe(true);
  });

  it('gives an overview with cash, working capital and a 12-month trend', () => {
    const o = overview(lines, names, { from: d('2026-11-01'), to: d('2026-11-30'), docs, convert: (a) => Number(a), now: d('2026-12-11') });
    expect(o).toMatchObject({ cash: 5680, receivables: 0, payables: 180, workingCapital: 5500 });
    expect(o.trend).toHaveLength(12);
    expect(o.trend.at(-1)).toMatchObject({ month: '2026-11', revenue: 1000, netProfit: 500 });
    expect(o.topCustomers).toEqual([{ name: 'Acme', amount: 1000, share: 100 }]);
  });

  it('lays a statement out as rows for Excel', () => {
    const pl = profitAndLoss(lines, names, { from: d('2026-11-01'), to: d('2026-11-30') });
    expect(statementRows('profit-and-loss', pl).find((r) => r.label === 'Net profit').amount).toBe(500);
  });

  it('splits a period into calendar months, clipped to the period', () => {
    const m = monthsIn(d('2026-10-15'), d('2026-12-12'));
    expect(m.map((x) => x.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(m[0].from.toISOString()).toBe(d('2026-10-15').toISOString());
    expect(m[2].to.toISOString()).toBe(d('2026-12-12').toISOString());
  });

  it('groups cash flow into operating, investing and financing activities', () => {
    const acts = cashActivities({
      inflows: [{ label: 'Received from customers', amount: 1000 }, { label: 'Loans and interest', amount: 500 }],
      outflows: [{ label: 'Paid to suppliers', amount: 300 }, { label: 'Fixed assets bought or sold', amount: 800 }],
    });
    expect(acts.map((a) => [a.key, a.net])).toEqual([['OPERATING', 700], ['INVESTING', -800], ['FINANCING', 500]]);
  });

  it('lays each statement out for the PDF, with headline figures and changes', () => {
    const pl = { ...profitAndLoss(lines, names, { from: d('2026-11-01'), to: d('2026-11-30') }), previous: profitAndLoss(lines, names, { from: d('2026-10-01'), to: d('2026-10-31') }) };
    const lay = statementLayout('profit-and-loss', pl);
    expect(lay.columns).toEqual(['This period', '% of revenue', 'Period before', 'Change']);
    expect(lay.rows.find((r) => r.label === 'Net profit')).toMatchObject({ kind: 'result', cells: ['500.00', '50.00%', '0.00', '-'] });
    expect(lay.kpis[0]).toMatchObject({ label: 'Total revenue', value: 1000 });
    const tb = statementLayout('trial-balance', trialBalance(lines, names, { to: d('2026-11-30') }));
    expect(tb.kpis.at(-1)).toMatchObject({ text: 'Balanced' });
  });

  it('renders every statement as a PDF', async () => {
    const from = d('2026-11-01'); const to = d('2026-11-30');
    const cf = cashFlow(lines, { from, to });
    const data = {
      'profit-and-loss': { ...profitAndLoss(lines, names, { from, to }), previous: profitAndLoss(lines, names, { from, to }) },
      'balance-sheet': balanceSheet(lines, names, { to }),
      'cash-flow': { ...cf, activities: cashActivities(cf) },
      'trial-balance': trialBalance(lines, names, { to }),
    };
    for (const [kind, dta] of Object.entries(data)) {
      const pdf = await renderStatementPdf({ kind, data: dta, currency: 'TZS', from, to, companyName: 'Test Co', primary: '#6D28D9' });
      expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    }
  });
});

describe('ledger PDF', () => {
  it('renders a customer and a vendor ledger, long ones over several pages', async () => {
    const from = d('2026-01-01'); const to = d('2026-11-30');
    const lines = Array.from({ length: 70 }, (_, i) => ({ date: d('2026-03-01'), type: i % 2 ? 'RECEIPT' : 'INVOICE', number: `DOC-${i}`, memo: `Line ${i} with a fairly long description that must be cut short`, debit: i % 2 ? 0 : 100, credit: i % 2 ? 50 : 0, balance: 50 * i }));
    const book = { key: 'id:c1', name: 'Acme Mining', currency: 'TZS', opening: 400, debit: 3500, credit: 1750, closing: 2150, lines, ageing: { current: 150, d1_30: 2000, d31_60: 0, d61_90: 0, d90_plus: 0, total: 2150 }, openInvoices: [{ id: 'i1', number: 'INV-1', dueDate: '2026-11-04', open: 2000 }] };
    const customer = await renderLedgerPdf({ side: 'customers', books: [book, { ...book, currency: 'USD', lines: [], openInvoices: [] }], from, to, companyName: 'Test Co' });
    expect(customer.subarray(0, 4).toString()).toBe('%PDF');
    expect((customer.toString('latin1').match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(1);
    const vendor = await renderLedgerPdf({ side: 'vendors', books: [{ ...book, name: 'Tyres Ltd', lines: [], openInvoices: undefined, openBills: [] }], from, to, companyName: 'Test Co', primary: '#0EA5E9' });
    expect(vendor.subarray(0, 4).toString()).toBe('%PDF');
  });
});

describe('bank reconciliation', () => {
  const account = { id: 'bank', currency: 'TZS', openingBalance: 1000 };
  const txns = [
    { id: 't0', txnDate: d('2026-10-30'), direction: 'IN', amount: 500, reconciled: true },
    { id: 't1', txnDate: d('2026-11-03'), direction: 'IN', amount: 2000, reconciled: false },
    { id: 't2', txnDate: d('2026-11-09'), direction: 'OUT', amount: 300, reconciled: false },
    { id: 't3', txnDate: d('2026-11-28'), direction: 'OUT', amount: 100, reconciled: false },
    { id: 't4', txnDate: d('2026-12-02'), direction: 'IN', amount: 50, reconciled: false },
  ];

  it('starts from the agreed balance and lists what is still to clear', () => {
    const s = worksheet(account, txns, new Date('2026-11-30T23:59:59Z'));
    expect(s.opening).toBe(1500);
    expect(s.book).toBe(3100);
    expect(s.items.map((i) => i.id)).toEqual(['t1', 't2', 't3']);
    expect(s.later).toBe(1);
  });

  it('refuses to finish while the ticked balance differs from the statement', async () => {
    db.finCashTransaction.findMany.mockResolvedValue(txns);
    // Only the deposit ticked: 1,500 + 2,000 = 3,500 against 3,200 on the statement.
    await expect(finishReconciliation(account, { statementDate: '2026-11-30', statementBalance: 3200, ids: ['t1'], userId: 'u1' }))
      .rejects.toThrow('The ticked balance 3,500.00 TZS does not match the statement 3,200.00 TZS (difference -300.00)');
    expect(db.finCashTransaction.updateMany).not.toHaveBeenCalled();
  });

  it('finishes when they agree, keeps a record and can be undone', async () => {
    db.finCashTransaction.findMany.mockResolvedValue(txns);
    // Cheque t3 has not reached the bank: it stays outstanding.
    const rec = await finishReconciliation(account, { statementDate: '2026-11-30', statementBalance: 3200, ids: ['t1', 't2'], userId: 'u1' });
    expect(rec).toMatchObject({ opening: 1500, cleared: 3200, count: 2, outstanding: 1, moneyIn: 2000, moneyOut: 300 });
    expect(db.finCashTransaction.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: { in: ['t1', 't2'] } }) }));
    await expect(finishReconciliation(account, { statementDate: '2026-11-15', statementBalance: 0, ids: [], userId: 'u1' })).rejects.toThrow(/last reconciliation was to 2026-11-30/);
    const undone = await undoLastReconciliation(account);
    expect(undone.id).toBe(rec.id);
    expect(JSON.parse(store.get('finance.bankrec:bank')).history).toEqual([]);
  });

  it('refuses movements from after the statement date', async () => {
    db.finCashTransaction.findMany.mockResolvedValue(txns);
    await expect(finishReconciliation(account, { statementDate: '2026-11-30', statementBalance: 1550, ids: ['t4'], userId: 'u1' })).rejects.toThrow(/dated after the statement/);
  });
});
