import { describe, expect, it, vi } from 'vitest';

// Finance assessment (2026-12-13): a commitment due after the selected window
// must not appear in that window's forecast.
const db = vi.hoisted(() => ({
  complianceDocument: { findMany: vi.fn(async () => []) },
  paymentRequest: { findMany: vi.fn() },
  vehicle: { findMany: vi.fn(async () => []) },
  trailer: { findMany: vi.fn(async () => []) },
  driverProfile: { findMany: vi.fn(async () => []) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const { renewalForecast } = await import('../src/services/payments/forecast.service.js');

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
