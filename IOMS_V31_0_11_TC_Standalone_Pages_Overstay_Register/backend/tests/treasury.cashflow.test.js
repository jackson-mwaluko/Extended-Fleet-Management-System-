import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    cashFlowForecast: { findUnique: vi.fn() },
    paymentRequest: { findMany: vi.fn() },
  },
}));

import prisma from '../src/config/prisma.js';
import { projectForecast } from '../src/services/treasury/cashflow.service.js';

const iso = (d) => new Date(d);

describe('Cash-flow projection', () => {
  beforeEach(() => { prisma.cashFlowForecast.findUnique.mockReset(); prisma.paymentRequest.findMany.mockReset(); });

  it('rolls opening balance forward with manual in/out entries and flags a shortfall', async () => {
    const start = '2026-07-01';
    prisma.cashFlowForecast.findUnique.mockResolvedValue({
      id: 'f1', name: 'July', currency: 'TZS', startDate: iso(start), horizonDays: 5, openingBalance: '100000',
      includeScheduledPayments: false,
      entries: [
        { entryDate: iso('2026-07-02'), direction: 'OUTFLOW', amount: '150000', description: 'Rent', certainty: 'CONFIRMED', source: 'MANUAL' },
        { entryDate: iso('2026-07-04'), direction: 'INFLOW', amount: '80000', description: 'Receivable', certainty: 'EXPECTED', source: 'MANUAL' },
      ],
    });
    const r = await projectForecast('f1');
    expect(r.series).toHaveLength(5);
    // day 0: 100000, day 1 (Jul2): 100000-150000 = -50000 (shortfall), day 3 (Jul4): -50000+80000 = 30000
    expect(r.series[0].closing).toBe('100000.00');
    expect(r.series[1].closing).toBe('-50000.00');
    expect(r.series[3].closing).toBe('30000.00');
    expect(r.summary.lowestBalance).toBe('-50000.00');
    expect(r.summary.shortfall).toBe(true);
    expect(r.summary.closingBalance).toBe('30000.00');
    expect(r.summary.totalOutflow).toBe('150000.00');
    expect(r.summary.totalInflow).toBe('80000.00');
  });

  it('folds scheduled payment requests in as outflows on their due date', async () => {
    prisma.cashFlowForecast.findUnique.mockResolvedValue({
      id: 'f2', name: 'Sched', currency: 'TZS', startDate: iso('2026-07-01'), horizonDays: 3, openingBalance: '500000',
      includeScheduledPayments: true, entries: [],
    });
    prisma.paymentRequest.findMany.mockResolvedValue([
      { number: 'PR-1', description: 'Supplier', outstandingAmount: '200000', totalAmount: '200000', dueDate: iso('2026-07-02'), status: 'READY_FOR_PAYMENT' },
    ]);
    const r = await projectForecast('f2');
    expect(r.series[1].outflow).toBe('200000.00');
    expect(r.series[2].closing).toBe('300000.00');
  });
});
