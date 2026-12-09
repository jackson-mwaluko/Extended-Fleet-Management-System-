// Fuel dashboard: month against the same days of last month, trend, fuel by route, latest requests.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  return {
    default: {
      fuelTransaction: { findMany: fn() },
      fuelRequest: { groupBy: fn(), count: fn(), findMany: fn() },
      vehicle: { count: fn(), findMany: fn() },
      trip: { findMany: fn() },
      route: { findMany: fn() },
    },
  };
});
vi.mock('../src/services/finance/ledger.service.js', () => ({
  // 1 USD = 2500 TZS; the dashboard reports in USD.
  converterFor: vi.fn(async () => ({ currency: 'USD', convert: (amount, ccy) => (ccy === 'USD' ? Number(amount) : ccy === 'TZS' ? Number(amount) / 2500 : null) })),
}));
vi.mock('../src/services/finance/tripFinance.service.js', () => ({
  driverNames: vi.fn(async () => new Map([['d1', 'Asha Mrema']])),
}));

import prisma from '../src/config/prisma.js';
import { dashboard, dashboardWindows, eatDay } from '../src/services/fuel/dashboard.service.js';

// 10 Dec 2026, 12:00 EAT.
const NOW = new Date('2026-12-10T09:00:00Z');
const fill = (iso, litres, amount, extra = {}) => ({ filledAt: new Date(iso), litres, totalAmount: amount, currency: 'TZS', vehicleId: 'v1', tripId: null, fuelRequestId: null, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  prisma.fuelTransaction.findMany.mockResolvedValue([
    fill('2026-12-01T05:00:00Z', 400, 1_000_000, { tripId: 't1' }),
    fill('2026-12-09T05:00:00Z', 100, 250_000, { vehicleId: 'v2', fuelRequestId: 'q9' }),
    fill('2026-12-09T22:30:00Z', 50, 125_000, { vehicleId: 'v2', currency: 'ZMW' }), // 01:30 EAT on the 10th, no rate
    fill('2026-11-05T05:00:00Z', 200, 500_000, { tripId: 't1' }), // last month, inside the same stretch
    fill('2026-11-20T05:00:00Z', 900, 2_000_000), // last month, after the 10th: not compared
  ]);
  prisma.vehicle.count.mockResolvedValue(4);
  prisma.fuelRequest.groupBy.mockResolvedValue([{ status: 'REQUESTED', _count: { _all: 2 } }, { status: 'APPROVED', _count: { _all: 1 } }]);
  prisma.fuelRequest.count.mockResolvedValueOnce(6).mockResolvedValueOnce(4);
  prisma.fuelRequest.findMany.mockImplementation(async ({ where }) => (where.id
    ? [{ id: 'q9', routeId: 'r2' }]
    : [{ id: 'q1', vehicleId: 'v1', driverId: 'd1', routeId: null, tripId: 't1', requestedLitres: 500, approvedLitres: null, status: 'REQUESTED', isEmergency: false, createdAt: NOW }]));
  prisma.trip.findMany.mockResolvedValue([{ id: 't1', number: 'TR-1', routeId: 'r1' }]);
  prisma.route.findMany.mockResolvedValue([{ id: 'r1', name: 'DSM – Dodoma' }, { id: 'r2', name: null, origin: 'DSM', destination: 'Arusha' }]);
  prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T945DMT' }]);
});

describe('fuel dashboard', () => {
  it('counts months and days in East Africa Time', () => {
    const w = dashboardWindows(NOW, 7);
    expect(w.monthStart.toISOString()).toBe('2026-11-30T21:00:00.000Z');
    expect(w.prevStart.toISOString()).toBe('2026-10-31T21:00:00.000Z');
    expect(w.prevEnd.toISOString()).toBe('2026-11-10T09:00:00.000Z');
    expect(eatDay(w.trendStart)).toBe('2026-12-04');
    expect(dashboardWindows(NOW, 12).days).toBe(30);
  });

  it('compares this month with the same days of last month, in the reporting currency', async () => {
    const d = await dashboard('c1', { days: 7, now: NOW });
    expect(d.currency).toBe('USD');
    expect(d.month).toEqual({ litres: 550, cost: 500, fills: 3, unconverted: { ZMW: 125000 } });
    expect(d.previous).toMatchObject({ litres: 200, cost: 200, fills: 1 });
    expect(d.trucks).toEqual({ fuelled: 2, active: 4, pct: 50 });
    expect(d.requests).toEqual({ open: 3, requested: 2, approved: 1, raised: 6, raisedBefore: 4 });
  });

  it('builds the daily trend with empty days as zero', async () => {
    const d = await dashboard('c1', { days: 7, now: NOW });
    expect(d.trend.points.map((p) => p.date)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
    expect(d.trend.points.map((p) => p.litres)).toEqual([0, 0, 0, 0, 0, 100, 50]);
  });

  it('splits fuel by route from the trip, else the fuel request', async () => {
    const d = await dashboard('c1', { now: NOW });
    expect(d.byRoute).toEqual([
      { key: 'r1', name: 'DSM – Dodoma', litres: 400, pct: 72.73 },
      { key: 'r2', name: 'DSM – Arusha', litres: 100, pct: 18.18 },
      { key: 'none', name: 'No route recorded', litres: 50, pct: 9.09 },
    ]);
  });

  it('lists the latest requests with truck, driver, route and trip', async () => {
    const d = await dashboard('c1', { now: NOW });
    expect(d.recent).toEqual([{ id: 'q1', truck: 'T945DMT', driver: 'Asha Mrema', route: 'DSM – Dodoma', trip: 'TR-1', litres: 500, status: 'REQUESTED', isEmergency: false, createdAt: NOW }]);
  });
});
