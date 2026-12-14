import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Payment requests in the books: approval posts the cost and the payable,
 * each payment clears the payable from the bank, cancellations and reversals
 * mirror them; one posting key per document, all balanced.
 */
const db = vi.hoisted(() => ({ settings: new Map(), history: [], executions: [], reversals: [], cash: [] }));

vi.mock('../src/config/prisma.js', () => {
  const inRange = (d, r) => !r || ((!r.gte || new Date(d) >= new Date(r.gte)) && (!r.lte || new Date(d) <= new Date(r.lte)));
  return {
    default: {
      setting: {
        findUnique: vi.fn(async ({ where }) => (db.settings.has(where.key) ? { key: where.key, value: db.settings.get(where.key) } : null)),
        upsert: vi.fn(async ({ where, create }) => { db.settings.set(where.key, create.value); return create; }),
      },
      paymentStatusHistory: { findMany: vi.fn(async ({ where }) => db.history.filter((h) => where.action.in.includes(h.action) && inRange(h.createdAt, where.createdAt))) },
      paymentExecution: {
        findMany: vi.fn(async ({ where }) => db.executions.filter((e) => (where.id ? where.id.in.includes(e.id) : inRange(e.paymentDate, where.paymentDate)))),
      },
      paymentReversal: { findMany: vi.fn(async ({ where }) => db.reversals.filter((r) => inRange(r.reversalDate, where.reversalDate))) },
      finCashTransaction: { findMany: vi.fn(async ({ where }) => db.cash.filter((c) => c.sourceType === where.sourceType && where.sourceId.in.includes(c.sourceId))) },
    },
  };
});

const { buildJournal, unbalanced, loadPaymentRequestDocs, MANUAL_ACCOUNTS } = await import('../src/services/finance/journal.service.js');
const { classify } = await import('../src/services/finance/statements.service.js');
const { postingMap, savePostingMap, categoryForComplianceDoc } = await import('../src/services/payments/categories.js');
const { averageCosts } = await import('../src/services/payments/forecast.service.js');

const req = (over = {}) => ({ id: 'pr1', companyId: 'cA', number: 'PR-2026-00001', description: 'Road licence', totalAmount: 500000, currency: 'TZS', riskFlags: { category: 'COMPLIANCE_RENEWAL' }, ...over });
const dec = (d) => new Date(Date.UTC(2026, 11, d));
const month = { gte: dec(1), lte: dec(31) };

beforeEach(() => {
  db.settings.clear();
  for (const k of ['history', 'executions', 'reversals', 'cash']) db[k].length = 0;
});

describe('payment request postings', () => {
  it('approval: Dr licensing expense / Cr payables; payment: Dr payables / Cr the bank, charges to finance costs', async () => {
    const r = req();
    db.history.push({ action: 'APPROVED', createdAt: dec(2), previousStatus: 'SUBMITTED', request: r });
    db.executions.push({ id: 'ex1', companyId: 'cA', paymentDate: dec(5), paidAmount: 200000, bankCharges: 3000, bankReference: 'TT1', request: r });
    db.executions.push({ id: 'ex2', companyId: 'cA', paymentDate: dec(9), paidAmount: 300000, bankCharges: 0, request: r });
    db.cash.push({ sourceType: 'PAYMENT_REQUEST', sourceId: 'ex1', accountId: 'bank1' }, { sourceType: 'PAYMENT_REQUEST', sourceId: 'ex2', accountId: 'bank1' });

    const docs = await loadPaymentRequestDocs({ companyId: 'cA' }, month);
    const lines = buildJournal(docs);
    expect(unbalanced(lines)).toEqual([]);
    const of = (doc) => lines.filter((l) => l.doc === doc).map((l) => [l.key, l.debit, l.credit]);
    expect(of('PAYREQ:pr1')).toEqual([['LICENSING_EXPENSE', 500000, 0], ['AP', 0, 500000]]);
    expect(of('PAYEXEC:ex1')).toEqual([['AP', 200000, 0], ['CASH:bank1', 0, 200000], ['FINANCE_COSTS', 3000, 0], ['CASH:bank1', 0, 3000]]);
    expect(of('PAYEXEC:ex2')).toEqual([['AP', 300000, 0], ['CASH:bank1', 0, 300000]]);
    // Payables net to nil once fully paid.
    const ap = lines.filter((l) => l.key === 'AP').reduce((s, l) => s + l.credit - l.debit, 0);
    expect(ap).toBe(0);
  });

  it('insurance premiums post to insurance expense, and Finance can change the accounts', async () => {
    const r = req({ id: 'pr2', riskFlags: { category: 'INSURANCE_PREMIUM' } });
    db.history.push({ action: 'APPROVED', createdAt: dec(2), request: r });
    let lines = buildJournal(await loadPaymentRequestDocs({ companyId: 'cA' }, month));
    expect(lines.find((l) => l.debit).key).toBe('INSURANCE_EXPENSE');

    await savePostingMap('cA', { INSURANCE_PREMIUM: { debit: 'LICENSING_EXPENSE' } }, ['LICENSING_EXPENSE', 'INSURANCE_EXPENSE', 'AP']);
    lines = buildJournal(await loadPaymentRequestDocs({ companyId: 'cA' }, month));
    expect(lines.find((l) => l.debit).key).toBe('LICENSING_EXPENSE');
    expect((await postingMap('cA')).INSURANCE_PREMIUM.credit).toBe('AP');
    await expect(savePostingMap('cA', { GENERAL: { debit: 'NOPE' } }, ['AP'])).rejects.toThrow(/not an account/);
    await expect(savePostingMap('cA', { GENERAL: { credit: 'CASH:bank1' } }, ['CASH:bank1'])).rejects.toThrow(/bank account/);
  });

  it('a cancelled approved request is taken back out; one cancelled before approval posts nothing', async () => {
    const r = req();
    const unposted = req({ id: 'pr3' });
    db.history.push(
      { action: 'APPROVED', createdAt: dec(2), request: r },
      { action: 'CANCEL', createdAt: dec(4), previousStatus: 'APPROVED', request: r },
      { action: 'CANCEL', createdAt: dec(4), previousStatus: 'SUBMITTED', request: unposted },
    );
    const lines = buildJournal(await loadPaymentRequestDocs({ companyId: 'cA' }, month));
    expect(unbalanced(lines)).toEqual([]);
    expect([...new Set(lines.map((l) => l.doc))]).toEqual(['PAYREQ:pr1', 'PAYREQ_CANCEL:pr1']);
    expect(lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
    expect(lines.filter((l) => l.key === 'LICENSING_EXPENSE').reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it('a reversal next month posts only the mirror, not the payment again', async () => {
    const r = req();
    db.executions.push({ id: 'ex1', companyId: 'cA', paymentDate: dec(28), paidAmount: 500000, bankCharges: 0, request: r });
    db.reversals.push({ executionId: 'ex1', reversalDate: new Date(Date.UTC(2027, 0, 3)) });
    db.cash.push({ sourceType: 'PAYMENT_REQUEST', sourceId: 'ex1', accountId: 'bank1' });
    const jan = { gte: new Date(Date.UTC(2027, 0, 1)), lte: new Date(Date.UTC(2027, 0, 31)) };
    const lines = buildJournal(await loadPaymentRequestDocs({ companyId: 'cA' }, jan));
    expect(lines.map((l) => [l.doc, l.key, l.debit, l.credit]).sort()).toEqual([
      ['PAYEXEC_REVERSAL:ex1', 'AP', 0, 500000],
      ['PAYEXEC_REVERSAL:ex1', 'CASH:bank1', 500000, 0],
    ]);
  });

  it('the new expense accounts sit in the overheads of the statements', () => {
    for (const key of ['LICENSING_EXPENSE', 'INSURANCE_EXPENSE']) {
      expect(MANUAL_ACCOUNTS.some((a) => a.key === key)).toBe(true);
      expect(classify(key).type).toBe('EXPENSE');
    }
  });
});

describe('categories and forecast helpers', () => {
  it('insurance documents are insurance premiums, others are renewals', () => {
    expect(categoryForComplianceDoc({ kind: 'INSURANCE' })).toBe('INSURANCE_PREMIUM');
    expect(categoryForComplianceDoc({ kind: 'ROAD_LICENCE' })).toBe('COMPLIANCE_RENEWAL');
  });

  it('averages what was paid per document type, company and currency', () => {
    const docs = new Map([['d1', { typeCode: 'ROAD_LICENCE' }], ['d2', { typeCode: 'ROAD_LICENCE' }], ['d3', { kind: 'INSURANCE' }]]);
    const avg = averageCosts([
      { companyId: 'cA', sourceRecordId: 'd1', totalAmount: 100, currency: 'TZS' },
      { companyId: 'cA', sourceRecordId: 'd2', totalAmount: 200, currency: 'TZS' },
      { companyId: 'cA', sourceRecordId: 'd3', totalAmount: 50, currency: 'USD' },
      { companyId: 'cA', sourceRecordId: 'gone', totalAmount: 999, currency: 'TZS' },
    ], docs);
    expect(avg.get('cA|ROAD_LICENCE|TZS')).toBe(150);
    expect(avg.get('cA|INSURANCE|USD')).toBe(50);
    expect(avg.size).toBe(2);
  });
});
