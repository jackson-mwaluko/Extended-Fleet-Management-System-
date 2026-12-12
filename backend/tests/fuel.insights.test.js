// Fuel Dashboard for a date range: totals against the period before, trend, budget, requests, stations, alerts, trucks, drivers.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  return {
    default: {
      fuelTransaction: { findMany: fn() },
      fuelRequest: { groupBy: fn() },
      vehicle: { findMany: fn() },
      fuelStation: { findMany: fn() },
    },
  };
});
vi.mock('../src/services/finance/ledger.service.js', () => ({
  // Reports in TZS; 1 USD = 2500 TZS; no ZMW rate.
  converterFor: vi.fn(async () => ({ currency: 'TZS', convert: (a, c) => (c === 'TZS' ? Number(a) : c === 'USD' ? Number(a) * 2500 : null) })),
}));
vi.mock('../src/services/finance/tripFinance.service.js', () => ({
  driverNames: vi.fn(async () => new Map([['d1', 'J. Mrema'], ['d2', 'A. Kessy']])),
}));
vi.mock('../src/services/fuel/efficiency.service.js', () => ({
  efficiency: vi.fn(async (_c, { groupBy, from }) => {
    if (new Date(from) < new Date('2026-11-25T00:00:00Z')) return { rows: [], total: { kmPerL: 4, trips: 3 } }; // the period before
    if (groupBy === 'driver') return { rows: [{ key: 'd1', kmPerL: 4.73 }], total: {} };
    return { rows: [{ key: 'v1', label: 'T1187', kmPerL: 4.5, trips: 3 }, { key: 'v2', label: 'T1024', kmPerL: 3, trips: 2 }], total: { kmPerL: 4.18, trips: 5 } };
  }),
}));
vi.mock('../src/services/fuel/station.service.js', () => ({
  creditPositions: vi.fn(async () => new Map([['s1', { used: 2000, currency: 'USD' }]])),
}));
const settings = vi.hoisted(() => ({ value: { monthlyFuelBudget: 3_100_000, fuelBudgetCurrency: 'TZS' } }));
vi.mock('../src/services/fuel/settings.service.js', () => ({ getFuelSettings: vi.fn(async () => settings.value) }));

import prisma from '../src/config/prisma.js';
import { converterFor } from '../src/services/finance/ledger.service.js';
import { bucketOf, bucketsBetween, budgetFor, insightWindows, insights } from '../src/services/fuel/insights.service.js';

const NOW = new Date('2026-12-10T09:00:00Z');
const fill = (id, iso, litres, amount, extra = {}) => ({ id, filledAt: new Date(iso), litres, totalAmount: amount, currency: 'TZS', vehicleId: 'v1', driverId: 'd1', stationId: 's1', stationName: null, reconciled: false, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  settings.value = { monthlyFuelBudget: 3_100_000, fuelBudgetCurrency: 'TZS' };
  prisma.fuelTransaction.findMany.mockResolvedValue([
    fill('f5', '2026-12-09T22:30:00Z', 50, 100, { currency: 'ZMW', vehicleId: 'v2', driverId: null, stationId: null, stationName: 'Oryx Mbeya' }), // 01:30 EAT on the 10th
    fill('f4', '2026-12-08T10:00:00Z', 900, 2_700_000),
    fill('f3', '2026-12-08T05:00:00Z', 100, 300_000),
    fill('f2', '2026-12-02T05:00:00Z', 100, 120, { currency: 'USD', driverId: 'd2' }), // 300,000 TZS
    fill('f1', '2026-12-01T05:00:00Z', 100, 300_000),
    fill('f0', '2026-11-28T05:00:00Z', 200, 600_000), // the period before
  ]);
  prisma.fuelRequest.groupBy.mockResolvedValue([
    { status: 'REQUESTED', _count: { _all: 6 } }, { status: 'APPROVED', _count: { _all: 28 } }, { status: 'REJECTED', _count: { _all: 3 } },
    { status: 'ISSUED', _count: { _all: 30 } }, { status: 'RECONCILED', _count: { _all: 11 } },
  ]);
  prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T1187' }, { id: 'v2', registrationNumber: 'T1024' }]);
  prisma.fuelStation.findMany.mockResolvedValue([{ id: 's1', name: 'Total Energies' }]);
});

describe('fuel dashboard windows and buckets', () => {
  it('takes EAT days, both ends included, and the same length just before', () => {
    const w = insightWindows({ from: '2026-12-01', to: '2026-12-10', now: NOW });
    expect(w.start.toISOString()).toBe('2026-11-30T21:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-12-10T21:00:00.000Z');
    expect(w.prevStart.toISOString()).toBe('2026-11-20T21:00:00.000Z');
    expect(w.days).toBe(10);
    expect(insightWindows({ now: NOW })).toMatchObject({ from: '2026-12-01', to: '2026-12-10' });
    expect(insightWindows({ from: '2026-12-10', to: '2026-12-01', now: NOW })).toMatchObject({ from: '2026-12-01', to: '2026-12-10' });
  });

  it('groups days into Monday weeks and months', () => {
    expect(bucketOf('2026-12-10', 'weekly')).toBe('2026-12-07');
    expect(bucketOf('2026-12-06', 'weekly')).toBe('2026-11-30');
    expect(bucketsBetween('2026-12-01', '2026-12-10', 'weekly')).toEqual(['2026-11-30', '2026-12-07']);
    expect(bucketsBetween('2026-11-20', '2026-12-03', 'monthly')).toEqual(['2026-11', '2026-12']);
  });

  it('spreads the monthly budget over the days of the range', () => {
    expect(budgetFor(3_100_000, '2026-12-01', '2026-12-31')).toBe(3_100_000);
    expect(budgetFor(3_100_000, '2026-12-01', '2026-12-10')).toBe(1_000_000);
    expect(budgetFor(null, '2026-12-01', '2026-12-10')).toBeNull();
  });
});

describe('fuel dashboard', () => {
  it('totals the range in the report currency against the period before', async () => {
    const d = await insights('c1', { from: '2026-12-01', to: '2026-12-10', now: NOW });
    expect(d.totals).toEqual({ litres: 1250, cost: 3_600_000, avgPrice: 3000, kmPerL: 4.18, fills: 5, unconverted: { ZMW: 100 } });
    expect(d.previous).toMatchObject({ litres: 200, cost: 600_000, avgPrice: 3000, kmPerL: 4 });
    expect(d.trend).toHaveLength(10);
    expect(d.trend[7]).toEqual({ key: '2026-12-08', litres: 1000, cost: 3_000_000 });
    expect(d.trend[9]).toEqual({ key: '2026-12-10', litres: 50, cost: 0 });
  });

  it('compares spend with the budget and counts requests by status', async () => {
    const d = await insights('c1', { from: '2026-12-01', to: '2026-12-10', now: NOW });
    expect(d.budget).toMatchObject({ allocated: 1_000_000, spent: 3_600_000, remaining: -2_600_000, usedPct: 360 });
    expect(d.requests).toEqual({ pending: 6, approved: 28, rejected: 3, fulfilled: 41 });
    settings.value = {};
    expect((await insights('c1', { now: NOW })).budget).toBeNull();
  });

  it('ranks stations with what is owed on account, in the report currency', async () => {
    const d = await insights('c1', { from: '2026-12-01', to: '2026-12-10', now: NOW });
    expect(d.stations).toEqual([
      { key: 's1', stationId: 's1', name: 'Total Energies', litres: 1200, spend: 3_600_000, outstanding: 5_000_000 },
      { key: 'name:oryx mbeya', stationId: null, name: 'Oryx Mbeya', litres: 50, spend: 0, outstanding: 0 },
    ]);
  });

  it('gives efficiency, heaviest and lightest trucks, drivers, alerts and the latest fills', async () => {
    const d = await insights('c1', { from: '2026-12-01', to: '2026-12-10', now: NOW });
    expect(d.efficiency).toEqual({ kmPerL: 4.18, costPerKm: 717.7, range: { min: 3, max: 4.5 }, trips: 5 });
    expect(d.vehicles.highest).toEqual({ id: 'v1', litres: 1200, truck: 'T1187' });
    expect(d.vehicles.lowest).toEqual({ id: 'v2', litres: 50, truck: 'T1024' });
    expect(d.drivers[0]).toEqual({ id: 'd1', litres: 1100, name: 'J. Mrema', kmPerL: 4.73 });
    expect(d.alerts.map((a) => [a.type, a.truck, a.count])).toEqual([['EXCESSIVE', 'T1024', 2], ['DUPLICATE', 'T1187', 1], ['UNUSUAL', 'T1187', 1]]);
    expect(d.recent[0]).toMatchObject({ id: 'f5', truck: 'T1024', station: 'Oryx Mbeya', litres: 50, currency: 'ZMW', status: 'COMPLETED' });
  });

  it('reports in the currency asked for, else the company currency', async () => {
    await insights('c1', { currency: 'USD', now: NOW });
    expect(converterFor).toHaveBeenLastCalledWith('c1', 'USD');
    await insights('c1', { now: NOW });
    expect(converterFor).toHaveBeenLastCalledWith('c1', undefined);
  });
});
