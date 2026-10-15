import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: Object.fromEntries(
  ['loadingRecord', 'offloadingRecord', 'cargoMonthlyTarget', 'user', 'client', 'vehicle']
    .map((name) => [name, { findMany: vi.fn() }]),
) }));
vi.mock('../src/services/fleet/cargoSettings.service.js', () => ({
  getFleetCargoSettings: vi.fn().mockResolvedValue({ defaultCurrency: 'USD', varianceTonnageThreshold: 0.5, variancePercentThreshold: 2 }),
}));
import prisma from '../src/config/prisma.js';
import { buildCargoAnalytics, monthBounds } from '../src/services/fleet/cargoAnalytics.service.js';

const trip = (id, extra = {}) => ({
  id, companyId: 'c1', shipmentNumber: `SHP-${id}`, clientId: 'cl1', vehicleId: 'v1', loadingPoint: 'DAR', offloadingPoint: 'LUSAKA',
  currency: 'USD', status: 'OFFLOADED', expectedRevenue: 1000, actualRevenue: null, loadedTonnes: 30, offloadedTonnes: null, ...extra,
});
const offload = (id, delivered, revenue, loaderId, offloaderId, day = 10) => ({
  tripId: id,
  offloadedDate: new Date(Date.UTC(2026, 9, day)),
  offloadedById: offloaderId,
  offloadedTonnes: delivered,
  actualRevenue: revenue,
  trip: { ...trip(id), loadingRecords: [{ loadedById: loaderId, actualTonnage: 30 }] },
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const model of Object.values(prisma)) model.findMany.mockResolvedValue([]);
  prisma.user.findMany.mockResolvedValue([
    { id: 'L1', firstName: 'Ana', lastName: 'Loader' }, { id: 'L2', firstName: 'Ben', lastName: 'Loader' },
    { id: 'O1', firstName: 'Cy', lastName: 'Off' }, { id: 'O2', firstName: 'Di', lastName: 'Off' },
  ]);
});

it('computes month bounds and rejects bad months', () => {
  expect(monthBounds('2026-10').start.toISOString()).toBe('2026-10-01T00:00:00.000Z');
  expect(monthBounds('2026-10').end.toISOString()).toBe('2026-11-01T00:00:00.000Z');
  expect(monthBounds('2026-13')).toBeNull();
});

it('reports revenue against target with cumulative pace', async () => {
  prisma.offloadingRecord.findMany
    .mockResolvedValueOnce([offload('a', 30, 4000, 'L1', 'O1', 2), offload('b', 30, 6000, 'L1', 'O1', 20)])
    .mockResolvedValueOnce([{ offloadedDate: new Date(Date.UTC(2026, 9, 2)), actualRevenue: 10000, offloadedTonnes: 60, trip: { currency: 'USD' } }]);
  prisma.cargoMonthlyTarget.findMany.mockResolvedValue([{ month: '2026-10', revenueTarget: 20000, currency: 'USD' }]);

  const d = await buildCargoAnalytics({ companyId: 'c1' }, { month: '2026-10' });
  expect(d.totals.actualRevenue).toBe(10000);
  expect(d.target).toMatchObject({ revenue: 20000, achieved: 10000, pct: 50, remaining: 10000, daysInMonth: 31 });
  expect(d.trend[1].cumulativeRevenue).toBe(4000);
  expect(d.trend[30]).toMatchObject({ cumulativeRevenue: 10000, targetPace: 20000 });
  expect(d.months.at(-1)).toMatchObject({ month: '2026-10', revenue: 10000, target: 20000 });
});

it('flags variance and points at the loading officer flagged across several offloaders', async () => {
  prisma.offloadingRecord.findMany.mockResolvedValueOnce([
    offload('a', 27, 900, 'L1', 'O1'), // 3 MT short -> flagged
    offload('b', 27, 900, 'L1', 'O2'), // 3 MT short -> flagged, different offloader
    offload('c', 30, 1000, 'L2', 'O1'), // exact
    offload('d', 29.9, 1000, 'L2', 'O2'), // 0.1 MT, under threshold
  ]);

  const d = await buildCargoAnalytics({ companyId: 'c1' }, { month: '2026-10' });
  expect(d.totals).toMatchObject({ comparedShipments: 4, flagged: 2, flaggedPct: 50 });
  const l1 = d.loadingOfficers.find((o) => o.userId === 'L1');
  expect(l1).toMatchObject({ name: 'Ana Loader', shipments: 2, flagged: 2, flaggedPct: 100, shortTonnes: 6, flaggedWithDifferentCounterparts: 2 });
  const o1 = d.offloadingOfficers.find((o) => o.userId === 'O1');
  expect(o1).toMatchObject({ shipments: 2, flagged: 1, flaggedWithDifferentCounterparts: 1 });
  expect(d.flaggedShipments.map((s) => s.tripId).sort()).toEqual(['a', 'b']);
  expect(d.flaggedShipments[0]).toMatchObject({ variance: 3, variancePct: 10, loader: 'Ana Loader' });
});

it('labels shipments without a recorded officer as imports', async () => {
  prisma.offloadingRecord.findMany.mockResolvedValueOnce([offload('a', 20, 500, null, null)]);
  const d = await buildCargoAnalytics({ companyId: 'c1' }, { month: '2026-10' });
  expect(d.loadingOfficers[0].name).toBe('Not recorded (import)');
});
