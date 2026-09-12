import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    paymentBatch: { findUnique: vi.fn(), update: vi.fn() },
    bankStatement: { findUnique: vi.fn(), update: vi.fn() },
    bankStatementLine: { findMany: vi.fn(), update: vi.fn(), count: vi.fn() },
    paymentExecution: { findMany: vi.fn() },
  },
}));

import prisma from '../src/config/prisma.js';
import { parseCsv, normalizeLines, reconciliationSummary } from '../src/services/treasury/reconciliation.service.js';
import batchSvc from '../src/services/treasury/batch.service.js';

describe('CSV parsing', () => {
  it('parses quoted fields and commas inside quotes', () => {
    const rows = parseCsv('Date,Description,Amount\n2026-06-01,"Payment, supplier",−100\n2026-06-02,Deposit,200');
    expect(rows.length).toBe(3);
    expect(rows[1][1]).toBe('Payment, supplier');
  });

  it('normalizes debit/credit columns into a signed amount', () => {
    const rows = parseCsv('Date,Narration,Debit,Credit,Balance\n2026-06-01,Supplier pmt,50000,0,150000\n2026-06-02,Customer,0,20000,170000');
    const lines = normalizeLines(rows);
    expect(lines).toHaveLength(2);
    expect(lines[0].debit).toBe('50000.00');
    expect(lines[0].amount).toBe('-50000.00'); // debit is money out → negative
    expect(lines[1].amount).toBe('20000.00');
  });

  it('handles a single signed Amount column', () => {
    const rows = parseCsv('Date,Details,Amount\n2026-06-01,Pmt,-50000\n2026-06-02,In,20000');
    const lines = normalizeLines(rows);
    expect(lines[0].debit).toBe('50000.00');
    expect(lines[0].amount).toBe('-50000.00');
    expect(lines[1].credit).toBe('20000.00');
  });
});

describe('Reconciliation summary math', () => {
  beforeEach(() => { prisma.bankStatement.findUnique.mockReset(); prisma.bankStatementLine.findMany.mockReset(); });
  it('computes matched/unmatched value and closing-balance difference', async () => {
    prisma.bankStatement.findUnique.mockResolvedValue({ id: 's1', openingBalance: '100000', closingBalance: '70000' });
    prisma.bankStatementLine.findMany.mockResolvedValue([
      { matchStatus: 'MATCHED', amount: '-50000' },
      { matchStatus: 'UNMATCHED', amount: '20000' },
      { matchStatus: 'IGNORED', amount: '0' },
    ]);
    const s = await reconciliationSummary('s1');
    expect(s.matched).toBe(1);
    expect(s.unmatched).toBe(1);
    expect(s.computedClosing).toBe('70000.00'); // 100000 - 50000 + 20000
    expect(s.difference).toBe('0.00');
    expect(s.balanced).toBe(true);
  });
});

describe('Bank file generation', () => {
  beforeEach(() => { prisma.paymentBatch.findUnique.mockReset(); prisma.paymentBatch.update.mockReset(); prisma.paymentBatch.update.mockResolvedValue({}); });
  const batch = {
    id: 'b1', number: 'BAT-2026-000001', status: 'APPROVED', currency: 'TZS',
    items: [
      { sequence: 1, beneficiaryName: 'TechSupply Ltd', bankName: 'CRDB Bank', accountNumber: '0150999888777', amount: '50000000.00', reference: 'PR-2026-000001' },
      { sequence: 2, beneficiaryName: 'TRA', bankName: 'NMB Bank', accountNumber: '20110000001', amount: '18500000.00', reference: 'PR-2026-000002' },
    ],
  };
  it('produces a CSV with header and one row per item', async () => {
    prisma.paymentBatch.findUnique.mockResolvedValue(batch);
    const file = await batchSvc.generateBankFile('b1', 'CSV', { id: 'u1' });
    const rows = file.content.split('\n');
    expect(rows[0]).toContain('Beneficiary');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toContain('TechSupply Ltd');
    expect(rows[1]).toContain('50000000.00');
    expect(file.fileName).toMatch(/\.csv$/);
  });
  it('produces pipe-delimited TZ_EFT format without a header', async () => {
    prisma.paymentBatch.findUnique.mockResolvedValue(batch);
    const file = await batchSvc.generateBankFile('b1', 'TZ_EFT', { id: 'u1' });
    const rows = file.content.split('\n');
    expect(rows).toHaveLength(2);
    expect(rows[0].split('|')[0]).toBe('TechSupply Ltd');
    expect(file.fileName).toMatch(/\.txt$/);
  });
  it('refuses to generate before approval', async () => {
    prisma.paymentBatch.findUnique.mockResolvedValue({ ...batch, status: 'DRAFT' });
    await expect(batchSvc.generateBankFile('b1', 'CSV', { id: 'u1' })).rejects.toThrow();
  });
});
