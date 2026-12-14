// The Finance dashboard builds on an empty database (catches mistakes in how its loads are ordered).
import { it, expect, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => {
  const method = (name) => vi.fn(async () => (name === 'count' ? 0 : name === 'groupBy' || name === 'findMany' ? [] : name === 'aggregate' ? { _sum: {}, _count: {} } : null));
  const model = new Proxy({}, { get: (t, k) => (t[k] ||= method(String(k))) });
  const client = new Proxy({}, { get: (t, k) => (k === 'then' ? undefined : k.startsWith?.('$') ? vi.fn(async () => []) : (t[k] ||= new Proxy({}, { get: (m, kk) => (m[kk] ||= method(String(kk))) }))) });
  return { default: client };
});
vi.mock('../src/utils/companyScope.js', async (orig) => ({ ...(await orig()), canAccessCompany: () => true }));
const { dashboard, routeProfitability, filterOptions, recentTransactions, transactions } = await import('../src/controllers/finance/reportsController.js');
const { default: prisma } = await import('../src/config/prisma.js');
it('builds the dashboard on an empty database', async () => {
  const req = { user: { id: 'u1', role: 'SUPER_ADMIN', companyId: 'c1' }, query: { from: '2026-12-01', to: '2026-12-12' }, headers: { 'x-acting-company': 'c1' }, get: () => 'c1' };
  let out; let err;
  const res = { json: (d) => { out = d; }, status() { return this; } };
  await dashboard(req, res, (e) => { err = e; });
  if (err) console.error(err);
  expect(err).toBeUndefined();
  expect(out.success).toBe(true);
  expect(out.data.kpis.revenue).toBe(0);
  expect(out.data.losses.fuel).toMatchObject({ lost: 0, recovered: 0, outstanding: 0 });
  expect(out.data.recentTransactions).toEqual([]);
  expect(out.data.trend).toHaveLength(6);
});

it('returns the headline figures before loading dashboard details', async () => {
  vi.clearAllMocks();
  const date = new Date('2026-12-04T08:00:00Z');
  prisma.trip.findMany.mockResolvedValueOnce([{ id: 't1', vehicleId: 'v1', status: 'DELIVERED', offloadedAt: date, actualRevenue: 6500, currency: 'TZS', standardDistanceKm: 3900 }]);
  prisma.fuelTransaction.findMany.mockResolvedValueOnce([{ id: 'f1', tripId: 't1', vehicleId: 'v1', driverId: 'd1', filledAt: date, totalAmount: 1324, currency: 'TZS', litres: 300 }]);
  const req = { user: { id: 'u1', role: 'SUPER_ADMIN', companyId: 'c1' }, query: { from: '2026-12-01', to: '2026-12-12', currency: 'TZS', view: 'summary' }, headers: {}, get: () => null };
  const res = { json: vi.fn() };
  const next = vi.fn();
  await dashboard(req, res, next);
  expect(next).not.toHaveBeenCalled();
  const { data } = res.json.mock.calls[0][0];
  expect(data.kpis).toMatchObject({ revenue: 6500, operatingCost: 1324, contribution: 5176, costDistanceKm: 3900, costTrips: 1 });
  expect(data.series.points.find((point) => point.bucket === '2026-12-04')).toMatchObject({ revenue: 6500, cost: 1324 });
  expect(prisma.fuelTransaction.findMany).toHaveBeenCalledTimes(1);
  expect(prisma.trip.findMany.mock.calls.filter(([query]) => query.select.standardDistanceKm)).toHaveLength(1);
  expect(prisma.finAccount.findMany).not.toHaveBeenCalled();
  expect(prisma.tripFinancialReview.findMany).not.toHaveBeenCalled();
});

it('loads the web details without the extra six-month ledger or truck estimates', async () => {
  vi.clearAllMocks();
  const req = { user: { id: 'u1', role: 'SUPER_ADMIN', companyId: 'c1' }, query: { from: '2026-12-01', to: '2026-12-12', view: 'web' }, headers: {}, get: () => null };
  const res = { json: vi.fn() };
  const next = vi.fn();
  await dashboard(req, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.json.mock.calls[0][0].data).toMatchObject({ previous: { revenue: 0 }, trend: [], topRoutes: [], accounts: [] });
  expect(prisma.fuelTransaction.findMany).toHaveBeenCalledTimes(2);
  expect(prisma.trip.groupBy).not.toHaveBeenCalled();
});

it('lists the latest costs, revenue, receipts and supplier payments newest first', () => {
  const convert = (amount, currency) => (currency === 'TZS' ? amount / 2500 : amount);
  const list = recentTransactions({
    costs: [
      { source: 'FUEL', sourceId: 'f1', date: '2026-12-12T07:24:00Z', group: 'FUEL', label: '300 L · Puma', amount: 2527500, currency: 'TZS', vehicleId: 'v1', tripId: 't1' },
      { source: 'FIN_EXPENSE', sourceId: 'e1', date: '2026-12-10T08:00:00Z', group: 'OTHER', label: 'Office rent', amount: 500, currency: 'USD', pending: true },
    ],
    revenue: [{ tripId: 't2', tripNumber: 'TRP-0456', vehicleId: 'v1', date: '2026-12-12T06:17:00Z', amount: 2850, currency: 'USD', invoiceNumber: null }],
    receipts: [{ id: 'r1', number: 'RCT-1', amount: 3650, currency: 'USD', receivedAt: '2026-12-11T08:05:00Z', invoice: { number: 'INV-0321', customerName: 'Copper Co' } }],
    supplierPayments: [{ id: 'p1', number: 'PAY-1', amount: 100, currency: 'USD', paidAt: '2026-12-09T08:00:00Z', bill: { supplierName: 'Puma Energy' } }],
    rows: [{ vehicleId: 'v1', registrationNumber: 'T 1187' }],
    convert,
  });
  expect(list.map((t) => t.type)).toEqual(['COST', 'REVENUE', 'RECEIPT', 'COST', 'PAYMENT']);
  expect(list[0]).toMatchObject({ description: 'Fuel · 300 L · Puma · T 1187', category: 'Fuel', amount: 1011, direction: 'OUT', status: 'COMPLETED', link: '/finance/trips?trip=t1' });
  expect(list[1]).toMatchObject({ description: 'Trip revenue · TRP-0456 · T 1187', category: 'Revenue', status: 'NOT_BILLED', direction: 'IN' });
  expect(list[2]).toMatchObject({ description: 'Customer payment · INV-0321 · Copper Co', status: 'RECEIVED', link: '/finance/receivables' });
  expect(list[3]).toMatchObject({ status: 'PENDING', link: '/finance/expenses' });
  expect(list[4]).toMatchObject({ description: 'Supplier payment · Puma Energy', status: 'PAID' });
});

it('builds route profitability and its previous period on an empty database', async () => {
  for (const handler of [routeProfitability, filterOptions]) {
    const req = { user: { id: 'u1', role: 'SUPER_ADMIN', companyId: 'c1' }, query: { from: '2026-10-01', to: '2026-12-12', fresh: '1' }, headers: {}, get: () => null };
    let out; let err;
    const res = { json: (d) => { out = d; }, status() { return this; } };
    await handler(req, res, (e) => { err = e; });
    if (err) console.error(err);
    expect(err).toBeUndefined();
    expect(out.success).toBe(true);
    if (handler === routeProfitability) {
      expect(out.data.totals).toMatchObject({ routes: 0, trips: 0 });
      expect(out.data.previous).toMatchObject({ trips: 0 });
      expect(out.data.trend.length).toBe(3);
    }
  }
});

it('lists all transactions with money in and out on an empty database', async () => {
  const req = { user: { id: 'u1', role: 'SUPER_ADMIN', companyId: 'c1' }, query: { from: '2026-12-01', to: '2026-12-12' }, headers: {}, get: () => null };
  let out; let err;
  const res = { json: (d) => { out = d; }, status() { return this; } };
  await transactions(req, res, (e) => { err = e; });
  if (err) console.error(err);
  expect(err).toBeUndefined();
  expect(out.data).toMatchObject({ count: 0, rows: [], totals: { in: 0, out: 0, net: 0, byType: { COST: 0, REVENUE: 0, RECEIPT: 0, PAYMENT: 0 } } });
});
