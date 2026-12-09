import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  $executeRaw: vi.fn(async () => 1),
  tripSubRoute: { create: vi.fn(), findFirst: vi.fn(async () => null) },
  trip: { update: vi.fn(), findUnique: vi.fn() },
}));
const db = vi.hoisted(() => ({
  route: { findUnique: vi.fn() },
  vehicle: { findUnique: vi.fn() },
  tripSubRoute: { findFirst: vi.fn(), findMany: vi.fn() },
  user: { findMany: vi.fn() },
  driverProfile: { findUnique: vi.fn() },
  employee: { findUnique: vi.fn() },
}));
const notify = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../src/config/prisma.js', () => { const d = { ...db, $transaction: async (fn) => fn(tx) }; return { default: d, prisma: d }; });
vi.mock('../src/services/notification.service.js', () => ({ notify, default: { notify } }));

const { computeSubRoute, recordSubRoute } = await import('../src/services/fleet/subRoute.service.js');
const { tripReportData } = await import('../src/services/fleet/tripPlan.service.js');

describe('sub route: what it does to the trip', () => {
  it('extra km × rate by default: km already driven plus km to the new point', () => {
    const r = computeSubRoute({ distanceKm: 900, revenue: 5000000, kmPerLitre: 2.5 }, { kmDone: 200, kmToNewPoint: 1300, chargeMode: 'EXTRA_KM', ratePerKm: 3000 });
    expect(r.newDistanceKm).toBe(1500);
    expect(r.extraKm).toBe(600);
    expect(r.chargeAmount).toBe(1800000);
    expect(r.newRevenue).toBe(6800000);
    expect(r.extraFuelLitres).toBe(240); // 600 km at 2.5 km/L
  });

  it('a shorter trip: negative extra km, no charge for extra km, less fuel', () => {
    const r = computeSubRoute({ distanceKm: 900, revenue: 5000000, kmPerLitre: 3 }, { newDistanceKm: 600, chargeMode: 'EXTRA_KM', ratePerKm: 3000 });
    expect(r.extraKm).toBe(-300);
    expect(r.chargeAmount).toBe(0);
    expect(r.newRevenue).toBe(5000000);
    expect(r.extraFuelLitres).toBe(-100);
  });

  it('fixed charge, re-rate and no charge', () => {
    expect(computeSubRoute({ distanceKm: 900, revenue: 100 }, { newDistanceKm: 1000, chargeMode: 'FIXED', chargeAmount: 50 }).newRevenue).toBe(150);
    const rr = computeSubRoute({ distanceKm: 900, revenue: 100 }, { newDistanceKm: 1000, chargeMode: 'RERATE', newRevenue: 180 });
    expect(rr.newRevenue).toBe(180);
    expect(rr.chargeAmount).toBe(80);
    expect(() => computeSubRoute({ distanceKm: 900, revenue: 100 }, { newDistanceKm: 1000, chargeMode: 'NONE' })).toThrow(/why/);
    expect(computeSubRoute({ distanceKm: 900, revenue: 100 }, { newDistanceKm: 1000, chargeMode: 'NONE', reason: 'Client contract' }).newRevenue).toBe(100);
  });

  it('needs a distance and, for extra km, a rate', () => {
    expect(() => computeSubRoute({ distanceKm: 900 }, { chargeMode: 'FIXED', chargeAmount: 1 })).toThrow(/km/);
    expect(() => computeSubRoute({ distanceKm: 900 }, { newDistanceKm: 1000, chargeMode: 'EXTRA_KM' })).toThrow(/rate per km/);
  });
});

describe('recording a sub route', () => {
  const trip = { id: 't1', companyId: 'c1', number: 'TRP-1', status: 'IN_TRANSIT', offloadingPoint: 'Tunduma', standardDistanceKm: 900, expectedRevenue: 5000000, fuelAllocationLitres: 400, planOverstayDays: 10, currency: 'TZS', vehicleId: 'v1', driverId: 'd1' };
  beforeEach(() => {
    vi.clearAllMocks();
    db.route.findUnique.mockResolvedValue(null);
    db.vehicle.findUnique.mockResolvedValue({ registrationNumber: 'T 100 AAA', kmPerLitre: 2.5 });
    db.tripSubRoute.findFirst.mockResolvedValue(null);
    db.user.findMany.mockResolvedValue([{ id: 'tm1' }]);
    db.driverProfile.findUnique.mockResolvedValue({ employeeId: 'e1' });
    db.employee.findUnique.mockResolvedValue({ userId: 'du1' });
    tx.tripSubRoute.create.mockImplementation(async ({ data }) => ({ id: 's1', ...data }));
    tx.tripSubRoute.findFirst.mockResolvedValue(null);
    tx.trip.findUnique.mockResolvedValue(trip);
  });

  it('keeps where it was going, and moves the trip to the new point with its new distance, revenue, fuel and days', async () => {
    const row = await recordSubRoute(trip, { toPoint: 'Lusaka', kmDone: 200, kmToNewPoint: 1300, ratePerKm: 3000, extraDays: 3, clientReference: 'EMAIL-55' }, { id: 'tc1', firstName: 'Neema' });
    expect(row.sequence).toBe(1);
    expect(row.fromPoint).toBe('Tunduma');
    const update = tx.trip.update.mock.calls[0][0].data;
    expect(update).toMatchObject({ offloadingPoint: 'Lusaka', destination: 'Lusaka', standardDistanceKm: 1500, expectedRevenue: 6800000, fuelAllocationLitres: 640, planOverstayDays: 13 });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'tm1' }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'du1', title: 'New offloading point' }));
  });

  it('is refused once the trip has offloaded, or when the point does not change', async () => {
    await expect(recordSubRoute({ ...trip, status: 'COMPLETED' }, { toPoint: 'Lusaka', newDistanceKm: 1 }, { id: 'u' })).rejects.toThrow(/offloaded/);
    await expect(recordSubRoute(trip, { toPoint: 'tunduma', newDistanceKm: 1, chargeMode: 'FIXED', chargeAmount: 0 }, { id: 'u' })).rejects.toThrow(/same/);
  });
});

describe('the trip report', () => {
  it('shows the sub routes and the trip as sold beside what it became', () => {
    const data = {
      trip: { number: 'TRP-1', status: 'IN_TRANSIT', currency: 'TZS', origin: 'Dar', destination: 'Lusaka', originalDestination: 'Tunduma', originalDistanceKm: 900, originalRevenue: 5000000, expectedRevenue: 6800000 },
      route: null,
      plan: { distanceKm: 1500, overstayDays: 13, stages: [], fuelPoints: [], stops: [], charges: [] },
      actual: { overstay: null, fuelIssuedLitres: 0, expenses: [], fines: [] },
      totals: { plannedFuelLitres: 0, plannedCharges: 0, spent: 0, fines: 0, plannedNights: 0, chargeCompare: [] },
      subRoutes: [{ sequence: 1, changedAt: '2026-11-14', fromPoint: 'Tunduma', toPoint: 'Lusaka', previousDistanceKm: 900, newDistanceKm: 1500, extraKm: 600, chargeMode: 'EXTRA_KM', ratePerKm: 3000, chargeAmount: 1800000, currency: 'TZS', extraFuelLitres: 240, extraDays: 3, clientReference: 'EMAIL-55' }],
    };
    const r = tripReportData(data);
    expect(r.summary['Original offloading point']).toBe('Tunduma');
    expect(r.summary['Distance as sold → now (km)']).toBe('900 → 1500');
    expect(r.sections[0].title).toMatch(/Sub routes/);
    expect(r.sections[0].rows[0].change).toBe('Tunduma → Lusaka');
  });
});
