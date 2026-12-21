import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    trip: { findUnique: vi.fn(), count: vi.fn(), findMany: vi.fn() },
    tripBilling: { findUnique: vi.fn() },
    route: { findUnique: vi.fn() },
    fuelTransaction: { findMany: vi.fn() },
    fleetEarning: { findMany: vi.fn(), aggregate: vi.fn() },
    tripExpense: { findMany: vi.fn(), aggregate: vi.fn() },
    fine: { findMany: vi.fn(), aggregate: vi.fn() },
    vehicle: { findMany: vi.fn() },
  },
}));

const profit = vi.hoisted(() => ({ row: null, calls: [] }));
vi.mock('../src/services/finance/tripFinance.service.js', () => ({
  tripProfit: vi.fn(async (id, opts) => { profit.calls.push([id, opts]); return profit.row; }),
}));

import prisma from '../src/config/prisma.js';
import { haversine, pointInCircle, pointInPolygon, deriveEvents, isInside } from '../src/services/fleet/geofence.service.js';
import { tripProfitability } from '../src/services/fleet/profitability.service.js';
import { maintenanceRisk } from '../src/services/fleet/maintenance.service.js';
import { fleetAnalytics } from '../src/services/fleet/analytics.service.js';

beforeEach(() => vi.clearAllMocks());

describe('geofence math', () => {
  it('haversine ~ real-world distance (Dar es Salaam ~ 1° lat ≈ 111km)', () => {
    const d = haversine(-6.8, 39.28, -5.8, 39.28);
    expect(d).toBeGreaterThan(109000);
    expect(d).toBeLessThan(112000);
  });
  it('pointInCircle inside/outside', () => {
    expect(pointInCircle(-6.80, 39.28, -6.80, 39.28, 100)).toBe(true);
    expect(pointInCircle(-6.90, 39.28, -6.80, 39.28, 100)).toBe(false);
  });
  it('pointInPolygon ray casting', () => {
    const square = [[0, 0], [0, 10], [10, 10], [10, 0]];
    expect(pointInPolygon(5, 5, square)).toBe(true);
    expect(pointInPolygon(15, 5, square)).toBe(false);
    expect(pointInPolygon(5, 5, [[0, 0]])).toBe(false); // too few points
  });
  it('deriveEvents emits ENTER then EXIT respecting alert flags', () => {
    const fences = [{ id: 'g1', type: 'CIRCLE', centerLat: 0, centerLng: 0, radiusM: 200, alertOnEnter: true, alertOnExit: true }];
    // Start outside → move inside → ENTER
    const enter = deriveEvents({ lat: 0, lng: 0 }, fences, new Set());
    expect(enter.events).toEqual([{ geofenceId: 'g1', type: 'ENTER' }]);
    expect(enter.nowInside.has('g1')).toBe(true);
    // Was inside → move far away → EXIT
    const exit = deriveEvents({ lat: 5, lng: 5 }, fences, new Set(['g1']));
    expect(exit.events).toEqual([{ geofenceId: 'g1', type: 'EXIT' }]);
  });
  it('respects alertOnEnter=false (no ENTER event)', () => {
    const fences = [{ id: 'g1', type: 'CIRCLE', centerLat: 0, centerLng: 0, radiusM: 200, alertOnEnter: false, alertOnExit: true }];
    const r = deriveEvents({ lat: 0, lng: 0 }, fences, new Set());
    expect(r.events).toEqual([]);
    expect(r.nowInside.has('g1')).toBe(true);
  });
});

describe('route profitability', () => {
  // Fleet shows Finance's trip P&L, so the two never disagree.
  it('revenue − (fuel+earnings+expenses+company fines) with margin & cost/km, from Finance\'s figures', async () => {
    profit.row = {
      number: 'TRIP-1', currency: 'TZS', revenue: 5000000, revenueSource: 'INVOICE', totalCost: 2400000, distanceKm: 1000,
      costGroups: { FUEL: 1200000, FINES: 100000, DRIVER: 1100000 }, costBySource: { DRIVER_EARNING: 800000, TRIP_EXPENSE: 300000 },
      baseline: { revenue: 4800000, totalCost: 2200000, contribution: 2600000 }, vsBaseline: { totalCost: 200000 }, provisional: false, provisionalReasons: [],
    };
    const p = await tripProfitability('t1', { display: { currency: 'USD' } });
    expect(profit.calls.at(-1)).toEqual(['t1', { currency: 'USD' }]);
    expect(p.revenue).toBe('5000000.00');
    expect(p.costs).toEqual({ fuel: '1200000.00', earnings: '800000.00', expenses: '300000.00', fines: '100000.00', total: '2400000.00' });
    expect(p.margin).toBe('2600000.00');
    expect(p.marginPercent).toBe('52.0');
    expect(p.costPerKm).toBe('2400.00');
    expect(p.profitable).toBe(true);
    expect(p.provisional).toBe(false);
    expect(p.vsBaseline.totalCost).toBe(200000);
  });
  it('never invents revenue: a trip with no rate shows none, and says it is provisional', async () => {
    profit.row = { number: 'TRIP-2', currency: 'TZS', revenue: 0, revenueSource: 'NONE', totalCost: 0, distanceKm: 500, costGroups: {}, costBySource: {}, baseline: null, vsBaseline: null, provisional: true, provisionalReasons: ['No revenue: the trip has no rate'] };
    const p = await tripProfitability('t2');
    expect(p.revenue).toBe('0.00');
    expect(p.revenueSource).toBe('NONE');
    expect(p.provisionalReasons).toEqual(['No revenue: the trip has no rate']);
  });
  it('is null for a trip that does not exist', async () => {
    profit.row = null;
    expect(await tripProfitability('nope')).toBeNull();
  });
});

describe('predictive maintenance', () => {
  it('overdue by km → dueNow + high pressure', () => {
    const r = maintenanceRisk({ vehicle: { currentOdometer: 155000 }, schedule: { intervalKm: 15000, lastServiceKm: 135000 }, openIssues: [] });
    expect(r.kmRemaining).toBeLessThanOrEqual(0);
    expect(r.dueNow).toBe(true);
  });
  it('a critical open issue forces HIGH', () => {
    const r = maintenanceRisk({ vehicle: { currentOdometer: 10 }, schedule: { intervalKm: 15000, lastServiceKm: 0 }, openIssues: [{ severity: 'CRITICAL' }] });
    expect(r.level).toBe('HIGH');
    expect(r.dueNow).toBe(true);
  });
  it('fresh vehicle, no issues → LOW', () => {
    const r = maintenanceRisk({ vehicle: { currentOdometer: 1000 }, schedule: { intervalKm: 15000, lastServiceKm: 0 }, openIssues: [] });
    expect(r.level).toBe('LOW');
    expect(r.dueNow).toBe(false);
  });
});

describe('fleet analytics aggregation', () => {
  it('summarises vehicles, fuel spend and utilisation', async () => {
    prisma.vehicle.findMany.mockResolvedValue([
      { id: 'v1', status: 'IN_TRANSIT', currentOdometer: '100', kmPerLitre: '3' },
      { id: 'v2', status: 'AVAILABLE', currentOdometer: '200', kmPerLitre: '3' },
    ]);
    prisma.trip.count.mockResolvedValueOnce(10).mockResolvedValueOnce(6);
    prisma.fuelTransaction.findMany.mockResolvedValue([{ totalAmount: '500000', litres: '200' }]);
    prisma.fleetEarning.aggregate.mockResolvedValue({ _sum: { amount: '300000' } });
    prisma.tripExpense.aggregate.mockResolvedValue({ _sum: { amount: '100000' } });
    prisma.fine.aggregate.mockResolvedValue({ _sum: { amount: '50000' } });
    const a = await fleetAnalytics({ companyId: 'c1' });
    expect(a.vehicles).toBe(2);
    expect(a.utilisationPercent).toBe(50);
    expect(a.fuel.spend).toBe('500000.00');
    expect(a.totalOperatingCost).toBe('950000.00'); // 500k+300k+100k+50k
  });
});
