import { describe, expect, it, vi } from 'vitest';
import { currencyTotals, groupJournal, pendingPosting, postingToken } from '../src/services/finance/glRegister.service.js';
import { quotationPipeline, quoteAmounts } from '../src/services/finance/customerQuotes.service.js';
import { summarizeJobs } from '../src/controllers/finance/jobLedgerController.js';
import { renderStatementPdf } from '../src/services/finance/statementPdf.service.js';

const lines = (doc, date, debit = 80, credit = 80) => [
  { doc, date: new Date(date), currency: 'TZS', memo: doc, key: 'AR', debit, credit: 0 },
  { doc, date: new Date(date), currency: 'TZS', memo: doc, key: 'REVENUE', debit: 0, credit },
];
const group = (rows) => groupJournal(rows, (key) => ({ account: key, code: null }));

describe('G/L posting preparation', () => {
  it('skips posted documents and closed periods, and blocks unbalanced source entries', async () => {
    const client = {
      finGlDocument: { findMany: vi.fn(async () => group(lines('INVOICE:posted', '2026-12-01', 75, 75))) },
      finPeriod: { findMany: vi.fn(async () => [{ period: '2026-10' }]) },
    };
    const candidates = group([
      ...lines('INVOICE:posted', '2026-12-01'), ...lines('INVOICE:closed', '2026-10-01'),
      ...lines('INVOICE:unbalanced', '2026-12-01', 70, 80), ...lines('INVOICE_CANCEL:missing', '2026-12-01'),
    ]);
    const result = await pendingPosting(client, 'c1', candidates);
    expect(result).toMatchObject({ alreadyPosted: 1, closed: 1, waiting: 1, unbalanced: ['INVOICE:unbalanced'], changed: ['INVOICE:posted'] });
    expect(result.ready).toHaveLength(1);
    expect(client.finGlDocument.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId: 'c1' }) }));
  });

  it('changes the confirmation token when posting values change and totals currencies independently', () => {
    const first = group(lines('INVOICE:i1', '2026-12-01'));
    const next = group(lines('INVOICE:i1', '2026-12-01', 90, 90));
    expect(postingToken(first)).not.toBe(postingToken(next));
    expect(currencyTotals([...first[0].lines.map((row) => ({ ...row, currency: 'TZS' })), { debit: 15, credit: 0, currency: 'USD' }])).toEqual([
      { currency: 'TZS', debit: 80, credit: 80 }, { currency: 'USD', debit: 15, credit: 0 },
    ]);
  });

  it('reverses the original snapshot even if the source amount or account changed', async () => {
    const original = group(lines('RECEIPT:r1', '2026-12-01'))[0];
    original.lines[0].code = '1200';
    const reversal = group(lines('RECEIPT_REVERSAL:r1', '2026-12-02', 90, 90));
    const client = {
      finGlDocument: { findMany: async () => [original] },
      finPeriod: { findMany: async () => [] },
    };
    const result = await pendingPosting(client, 'c1', reversal);
    expect(result.ready[0].lines).toMatchObject([
      { accountKey: 'AR', code: '1200', debit: 0, credit: 80 },
      { accountKey: 'REVENUE', debit: 80, credit: 0 },
    ]);
  });
});

describe('customer quotations and business overview', () => {
  it('rounds lines before tax and omits expired or converted quotes from open value', async () => {
    expect(quoteAmounts([{ description: 'Transport', quantity: 1.25, unitPrice: 15.01 }], 18)).toMatchObject({ subtotal: 18.76, taxAmount: 3.38, total: 22.14 });
    expect(() => quoteAmounts([{ description: 'Transport', quantity: -1, unitPrice: 15 }], 0)).toThrow();
    const stage = (status, total, currency = 'TZS') => ({ status, total, currency, validUntil: new Date('2026-12-10'), createdAt: new Date('2026-12-01') });
    const pipeline = quotationPipeline([stage('DRAFT', 15), stage('SENT', 20), stage('ACCEPTED', 30), stage('CONVERTED', 10), stage('SENT', 45, 'USD')], (value, currency) => currency === 'USD' ? null : value, new Date('2026-12-15'));
    expect(pipeline.openValue).toBe(45);
    expect(pipeline.stages).toContainEqual({ status: 'EXPIRED', count: 2, amount: 20 });
    expect(pipeline.unconverted).toEqual(['USD']);

    const pdf = await renderStatementPdf({ kind: 'business-overview', currency: 'TZS', from: new Date('2026-12-01'), to: new Date('2026-12-15'), data: {
      quotationPipeline: pipeline, totals: { revenue: 100, netProfit: 70 }, cash: 600, payables: 10, receivables: 50, totalInvoiced: 118, topInvoicedCustomers: [{ name: 'Customer', amount: 118 }],
    } });
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });
});

it('attributes the invoice amount to its trip and shows linked workshop costs in the job view', () => {
  const entries = [
    { id: 'r', side: 'revenue', amount: 100, currency: 'TZS', tripId: 't' },
    { id: 'c', side: 'cost', amount: 34, currency: 'TZS', tripId: 't', jobId: 'j' },
    { id: 'other', side: 'cost', amount: 5, currency: 'USD', tripId: 't' },
  ];
  const trips = new Map([['t', { id: 't', number: 'TR-1' }]]);
  const jobs = new Map([['j', { id: 'j', jobNumber: 'JOB-1' }]]);
  expect(summarizeJobs(entries, trips, jobs)).toMatchObject([
    { kind: 'Trip', number: 'TR-1', currency: 'TZS', cost: 34, revenue: 100, margin: 66 },
    { kind: 'Trip', number: 'TR-1', currency: 'USD', cost: 5, revenue: 0 },
    { kind: 'Workshop', number: 'JOB-1', currency: 'TZS', cost: 34, revenue: 0 },
  ]);
});
