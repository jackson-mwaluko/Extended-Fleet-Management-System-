import { describe, expect, it, vi } from 'vitest';

const accounts = [];
vi.mock('../src/config/prisma.js', () => ({ default: { finAccount: { findMany: vi.fn(async () => accounts) } } }));
vi.mock('../src/services/finance/guards.js', async (orig) => ({ ...(await orig()), financeScope: vi.fn(async () => ({ companyId: 'c1' })) }));
vi.mock('../src/services/finance/ledger.service.js', () => ({
  converterFor: vi.fn(async () => ({ currency: 'TZS', convert: (v, ccy) => (v == null ? null : Number(v) * (ccy === 'USD' ? 2500 : 1)) })),
}));

const { cashSummary } = await import('../src/controllers/finance/cashController.js');

const run = async (query) => {
  let body;
  const res = { json: (b) => { body = b; return res; }, status: () => res };
  await new Promise((resolve, reject) => { cashSummary({ query, user: { companyId: 'c1' } }, res, (e) => (e ? reject(e) : resolve())); setTimeout(resolve, 20); });
  return body.data;
};

const tx = (direction, amount, txnDate, sourceType = 'MANUAL', currency = 'TZS', reconciled = false) => ({ direction, amount, currency, txnDate: new Date(txnDate), sourceType, reconciled });

describe('cash summary', () => {
  accounts.splice(0, accounts.length,
    {
      id: 'a1', kind: 'BANK', currency: 'TZS', openingBalance: 1000000,
      transactions: [
        tx('IN', 500000, '2026-10-20T08:00:00Z', 'RECEIPT', 'TZS', true), // previous period
        tx('IN', 800000, '2026-11-05T08:00:00Z', 'RECEIPT'),
        tx('OUT', 300000, '2026-11-06T08:00:00Z', 'SUPPLIER_PAYMENT'),
        tx('OUT', 200000, '2026-11-07T08:00:00Z', 'TRANSFER'),
      ],
    },
    {
      id: 'a2', kind: 'CASH', currency: 'USD', openingBalance: 0,
      transactions: [tx('IN', 80, '2026-11-07T08:00:00Z', 'TRANSFER', 'USD'), tx('OUT', 20, '2026-11-08T08:00:00Z', 'EXPENSE', 'USD')],
    });

  it('totals the position, leaves transfers out of in/out and compares with the period before', async () => {
    const d = await run({ from: '2026-11-01', to: '2026-11-30' });
    // 1,000,000 + 500,000 + 800,000 − 300,000 − 200,000 + (80 − 20) × 2,500
    expect(d.totals.balance).toBe(1950000);
    expect(d.totals.openingBalance).toBe(1500000);
    expect(d.totals.inflow).toBe(800000);
    expect(d.totals.outflow).toBe(350000); // 300,000 + 20 USD
    expect(d.totals.net).toBe(450000);
    expect(d.totals.unreconciled).toBe(5);
    expect(d.byKind).toEqual({ BANK: 1800000, CASH: 150000 });
    expect(d.previous.inflow).toBe(500000);
    expect(d.bySource.map((s) => s.source)).toEqual(['RECEIPT', 'SUPPLIER_PAYMENT', 'EXPENSE']);
  });

  it('carries a running balance through the days', async () => {
    const d = await run({ from: '2026-11-01', to: '2026-11-30' });
    expect(d.series.granularity).toBe('DAY');
    const at = (day) => d.series.points.find((p) => p.bucket === day);
    expect(at('2026-11-01').balance).toBe(1500000);
    expect(at('2026-11-05')).toMatchObject({ inflow: 800000, balance: 2300000 });
    expect(at('2026-11-30').balance).toBe(1950000);
  });
});
