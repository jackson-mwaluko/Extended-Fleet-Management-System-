import { describe, expect, it, vi } from 'vitest';

const line = (o) => ({ amount: 100, currency: 'TZS', group: 'FUEL', source: 'FUEL', vehicleId: 'v1', date: new Date('2026-11-05T08:00:00Z'), ...o });
const NOW = [
  line({ amount: 600000 }),
  line({ amount: 100000, group: 'BORDER', source: 'TRIP_EXPENSE', vehicleId: 'v2', date: new Date('2026-11-06T08:00:00Z') }),
  line({ amount: 40, currency: 'USD', group: 'COMPLIANCE', source: 'FIN_EXPENSE', vehicleId: null }), // 100,000 TZS
];
const BEFORE = [line({ amount: 400000, date: new Date('2026-10-10T08:00:00Z') })];

vi.mock('../src/config/prisma.js', () => ({
  default: {
    finExpense: { findMany: vi.fn(async () => [{ status: 'SUBMITTED', amount: 50000, currency: 'TZS', documentKey: null }, { status: 'VERIFIED', amount: 20, currency: 'USD', documentKey: 'k' }]) },
    vehicle: { findMany: vi.fn(async () => [{ id: 'v1', registrationNumber: 'T001ABC' }, { id: 'v2', registrationNumber: 'T002ABC' }]) },
  },
}));
vi.mock('../src/services/finance/guards.js', async (orig) => ({ ...(await orig()), financeScope: vi.fn(async () => ({ companyId: 'c1' })) }));
vi.mock('../src/services/finance/ledger.service.js', () => ({
  converterFor: vi.fn(async () => ({ currency: 'TZS', convert: (v, ccy) => (v == null ? null : Number(v) * (ccy === 'USD' ? 2500 : 1)) })),
  getFinanceSettings: vi.fn(),
  loadCostLines: vi.fn(async (_w, { from }) => (from.getUTCMonth() === 10 ? NOW : BEFORE)),
}));

const { expenseSummary } = await import('../src/controllers/finance/expensesController.js');

const run = async (query) => {
  let body;
  const res = { json: (b) => { body = b; return res; }, status: () => res };
  await new Promise((resolve, reject) => { expenseSummary({ query, user: { companyId: 'c1' } }, res, (e) => (e ? reject(e) : resolve())); setTimeout(resolve, 20); });
  return body.data;
};

describe('expense summary', () => {
  it('splits spend by category and source against the period before', async () => {
    const d = await run({ from: '2026-11-01', to: '2026-11-30' });
    expect(d.totals).toMatchObject({ total: 800000, operational: 700000, company: 100000, trucks: 2 });
    expect(d.previous.total).toBe(400000);
    expect(d.byGroup[0]).toMatchObject({ group: 'FUEL', amount: 600000, previous: 400000 });
    expect(d.bySource.map((x) => x.source)).toEqual(['FUEL', 'TRIP_EXPENSE', 'FIN_EXPENSE']);
    expect(d.topTrucks).toEqual([{ vehicleId: 'v1', vehicle: 'T001ABC', amount: 600000 }, { vehicleId: 'v2', vehicle: 'T002ABC', amount: 100000 }]);
  });

  it('shows the approval queue and a day-by-day split', async () => {
    const d = await run({ from: '2026-11-01', to: '2026-11-30' });
    expect(d.totals).toMatchObject({ awaitingVerification: 1, awaitingVerificationValue: 50000, awaitingApproval: 1, awaitingApprovalValue: 50000, withoutDocument: 1 });
    expect(d.series.points.find((p) => p.bucket === '2026-11-05')).toMatchObject({ total: 700000, FUEL: 600000, COMPLIANCE: 100000 });
  });
});
