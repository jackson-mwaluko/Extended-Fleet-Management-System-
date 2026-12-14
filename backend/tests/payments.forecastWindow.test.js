import { beforeEach, describe, expect, it, vi } from 'vitest';

// Finance assessment (2026-12-13): a commitment due after the selected window
// must not appear in that window's forecast, and unpaid payroll (net pay and
// statutory amounts such as NSSF) belongs in the cash view.
const db = vi.hoisted(() => ({
  complianceDocument: { findMany: vi.fn(async () => []) },
  paymentRequest: { findMany: vi.fn() },
  vehicle: { findMany: vi.fn(async () => []) },
  trailer: { findMany: vi.fn(async () => []) },
  driverProfile: { findMany: vi.fn(async () => []) },
  payrollRun: { findMany: vi.fn(async () => []) },
  payrollPeriod: { findMany: vi.fn(async () => []) },
  payrollPaymentBatch: { findMany: vi.fn(async () => []) },
  payrollLiability: { findMany: vi.fn(async () => []) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const { renewalForecast, payrollMonths, UNPAID_PAYROLL_RUN } = await import('../src/services/payments/forecast.service.js');

const NOW = new Date('2026-12-13T09:00:00Z');
const committedRows = [
  { dueDate: new Date('2027-02-15'), outstandingAmount: 120000, currency: 'TZS' }, // premium, day 64
  { dueDate: new Date('2026-12-30'), outstandingAmount: 50000, currency: 'TZS' },  // day 17
  { dueDate: new Date('2026-12-01'), outstandingAmount: 7000, currency: 'TZS' },   // overdue
  { dueDate: null, outstandingAmount: 3000, currency: 'TZS' },                       // undated
];
const run = (days) => {
  db.paymentRequest.findMany.mockImplementation(async ({ where }) => (where.status?.in ? committedRows : []));
  return renewalForecast({ companyId: 'c1' }, { days, now: NOW });
};
beforeEach(() => {
  vi.clearAllMocks();
  db.payrollRun.findMany.mockResolvedValue([]);
  db.payrollPeriod.findMany.mockResolvedValue([]);
  db.payrollPaymentBatch.findMany.mockResolvedValue([]);
  db.payrollLiability.findMany.mockResolvedValue([]);
});

describe('committed payments follow the forecast window', () => {
  it('leaves out a premium due after a 30-day window', async () => {
    const f = await run(30);
    expect(f.committed).toEqual([{ month: '2026-12', outstanding: { TZS: 60000 }, requests: 3 }]);
  });

  it('includes it in a 120-day window, in its due month', async () => {
    const f = await run(120);
    expect(f.committed).toEqual([
      { month: '2026-12', outstanding: { TZS: 60000 }, requests: 3 },
      { month: '2027-02', outstanding: { TZS: 120000 }, requests: 1 },
    ]);
  });
});

describe('payroll in the forecast', () => {
  const until = new Date(NOW.getTime() + 30 * 864e5);

  it('groups net pay and statutory amounts by due month, inside the window', () => {
    const out = payrollMonths([
      { kind: 'NET_PAY', amount: 1800000, currency: 'TZS', dueDate: new Date('2026-12-28') },
      { kind: 'NSSF', amount: 200000, currency: 'TZS', dueDate: new Date('2026-12-31') },
      { kind: 'PAYE', amount: 150000, currency: 'TZS', dueDate: new Date('2027-01-07') },
      { kind: 'SDL', amount: 40000, currency: 'TZS', dueDate: new Date('2027-03-07') }, // after the window
      { kind: 'WCF', amount: 5000, currency: 'TZS', dueDate: new Date('2026-11-30') },  // overdue: now
      { kind: 'HESLB', amount: 0, currency: 'TZS', dueDate: null },                       // nothing owed
    ], { now: NOW, until });
    expect(out).toEqual([
      { month: '2026-12', netPay: { TZS: 1800000 }, statutory: { TZS: 205000 }, byType: { NSSF: 200000, WCF: 5000 }, total: { TZS: 2005000 } },
      { month: '2027-01', netPay: {}, statutory: { TZS: 150000 }, byType: { PAYE: 150000 }, total: { TZS: 150000 } },
    ]);
  });

  it('reads unpaid net pay and open liabilities of locked runs only', async () => {
    db.payrollRun.findMany.mockResolvedValue([
      { id: 'r1', periodId: 'p1', status: 'PARTIALLY_PAID', totalNet: 1000000, currency: 'TZS' },
      { id: 'r2', periodId: 'p1', status: 'STATUTORY_REMITTANCE_PENDING', totalNet: 500000, currency: 'TZS' },
    ]);
    db.payrollPeriod.findMany.mockResolvedValue([{ id: 'p1', payDate: new Date('2026-12-28'), endDate: new Date('2026-12-31') }]);
    db.payrollPaymentBatch.findMany.mockResolvedValue([{ payrollRunId: 'r1', totalAmount: 600000 }]);
    db.payrollLiability.findMany.mockResolvedValue([{ type: 'NSSF', amount: 200000, currency: 'TZS', dueDate: new Date('2026-12-31') }]);
    const f = await run(30);
    // r1: 1,000,000 net less 600,000 paid; r2's net pay is already paid, only its NSSF is open.
    expect(f.payroll).toEqual([{ month: '2026-12', netPay: { TZS: 400000 }, statutory: { TZS: 200000 }, byType: { NSSF: 200000 }, total: { TZS: 600000 } }]);
    const runWhere = db.payrollRun.findMany.mock.calls[0][0].where;
    expect(runWhere.status.in).toEqual(UNPAID_PAYROLL_RUN);
    expect(UNPAID_PAYROLL_RUN).not.toContain('REVERSED');
    expect(UNPAID_PAYROLL_RUN).not.toContain('PAID');
    expect(db.payrollLiability.findMany.mock.calls[0][0].where.status).toEqual({ in: ['PENDING', 'FILED'] });
  });

  it('returns no payroll months when nothing is locked', async () => {
    const f = await run(120);
    expect(f.payroll).toEqual([]);
    expect(db.payrollLiability.findMany).not.toHaveBeenCalled();
  });
});
