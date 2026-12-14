import { describe, expect, it } from 'vitest';
import { MANUAL_ACCOUNTS, POSTING_KEYS, buildJournal } from '../src/services/finance/journal.service.js';
import { categoryOf } from '../src/services/payments/categories.js';

// Supplier advances (procurement payment terms) in the books.
describe('supplier advances', () => {
  it('is an asset account Finance can map, and advances post to it', () => {
    expect(MANUAL_ACCOUNTS.find((a) => a.key === 'SUPPLIER_ADVANCES')).toMatchObject({ type: 'ASSET' });
    expect(POSTING_KEYS.some(([k]) => k === 'SUPPLIER_ADVANCES')).toBe(true);
    expect(categoryOf('SUPPLIER_ADVANCE')).toMatchObject({ debit: 'SUPPLIER_ADVANCES', credit: 'AP' });
  });

  it('pays the advance from the bank, and clears it against the bill', () => {
    const lines = buildJournal({
      paymentRequests: [{ id: 'r1', number: 'PMT-1', description: 'Advance to Parts Ltd for PO-1', amount: 300, currency: 'TZS', debit: 'SUPPLIER_ADVANCES', credit: 'AP', approvedAt: '2026-12-01' }],
      paymentExecutions: [{ id: 'x1', number: 'PMT-1', amount: 300, currency: 'TZS', accountId: 'bank', credit: 'AP', paidAt: '2026-12-02' }],
      payments: [{ id: 'p1', number: 'PAY-9', amount: 300, currency: 'TZS', method: 'ADVANCE', accountId: null, paidAt: '2026-12-20' }],
    });
    const net = {};
    for (const l of lines) net[l.key] = (net[l.key] || 0) + (Number(l.debit) || 0) - (Number(l.credit) || 0);
    // Advance paid then applied: the bank is down 300, AP is reduced 300 (the bill), Supplier advances back to nil.
    expect(net['CASH:bank']).toBe(-300);
    expect(net.SUPPLIER_ADVANCES).toBe(0);
    expect(net.AP).toBe(300);
    const applied = lines.filter((l) => l.doc === 'PAYMENT:p1');
    expect(applied.map((l) => [l.key, l.debit ? 'D' : 'C'])).toEqual([['AP', 'D'], ['SUPPLIER_ADVANCES', 'C']]);
    expect(lines.some((l) => l.key === 'SUSPENSE')).toBe(false);
  });
});
