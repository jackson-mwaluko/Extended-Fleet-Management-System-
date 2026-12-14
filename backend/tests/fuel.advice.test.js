import { describe, expect, it, vi } from 'vitest';

// Fuel stop advice: litres per refuel stop for the least cost, within the tank
// and above the reserve (smart routing assessment 2026-12-13, item 3).
const db = vi.hoisted(() => ({
  vehicle: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
  fuelProfile: { findFirst: vi.fn(async () => null) },
  fleetSetting: { findUnique: vi.fn(async () => ({ fuelReservePercent: 10 })) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/finance/ledger.service.js', () => ({ converterFor: vi.fn(async () => ({ currency: 'TZS', convert: (v, c) => (c === 'USD' ? v * 2500 : v) })) }));
const plans = vi.hoisted(() => ({ rows: [] }));
vi.mock('../src/services/fuel/routePlan.service.js', () => ({ listRoutePlans: vi.fn(async () => plans.rows) }));

const F = await import('../src/services/fuel/fuelAdvice.service.js');

describe('planFuelStops', () => {
  // 1,000 km at 0.4 L/km = 400 L. Tank 300 L, reserve 30 L, leaves with 100 L.
  const base = { distanceKm: 1000, litresPerKm: 0.4, tankLitres: 300, reserveLitres: 30, startLitres: 100 };

  it('buys only enough to reach a cheaper stop, then fills there', () => {
    const p = F.planFuelStops({ ...base, stops: [{ key: 'a', name: 'Dear', km: 100, price: 3300 }, { key: 'b', name: 'Cheap', km: 400, price: 3000 }, { key: 'c', name: 'Mid', km: 700, price: 3200 }] });
    // At Dear: arrive 60 L, need 120 + 30 to reach Cheap → buy 90. At Cheap: arrive 30, rest of trip 240 + 30 = 270 → buy 240 (tank 270 ≤ 300). Mid: nothing.
    expect(p.stops.map((s) => [s.name, s.arriveLitres, s.litres])).toEqual([['Dear', 60, 90], ['Cheap', 30, 240], ['Mid', 150, 0]]);
    expect(p.litres).toBe(330);
    expect(p.cost).toBe(90 * 3300 + 240 * 3000);
    expect(p.arriveEndLitres).toBe(30);
    expect(p.warnings).toEqual([]);
  });

  it('never fills above the tank and warns when a leg is longer than a tank covers', () => {
    const p = F.planFuelStops({ ...base, tankLitres: 200, stops: [{ key: 'a', name: 'Only', km: 100, price: 3000 }] });
    expect(p.stops[0].departLitres).toBe(200);
    expect(p.warnings).toEqual(['900 km after Only is more than a full tank covers above the reserve', 'Arrives with 0 L, below the 30 L reserve']);
  });

  it('warns when the truck leaves with too little to reach the first stop', () => {
    const p = F.planFuelStops({ ...base, startLitres: 40, stops: [{ key: 'a', name: 'First', km: 100, price: 3000 }] });
    expect(p.warnings[0]).toBe('Reaches First with 0 L, below the 30 L reserve: leave with more fuel');
  });
});

describe('routeFuelAdvice', () => {
  const route = {
    id: 'r1', name: 'Dar – Mbeya', origin: 'Dar', destination: 'Mbeya', distanceKm: 1000, fuelStandardKmPerL: 2.5, plannedFuelLitres: 400, unassignedLitres: 70, currency: 'TZS',
    refuelPoints: [
      { id: 'p1', sequence: 1, stationName: 'Dear', distanceFromOriginKm: 100, pricePerLitre: 3300, currency: 'TZS', expectedLitres: 200 },
      { id: 'p2', sequence: 2, stationName: 'Cheap', distanceFromOriginKm: 400, pricePerLitre: 1.2, currency: 'USD', expectedLitres: 130 },
      { id: 'p3', sequence: 3, stationName: 'No km', distanceFromOriginKm: null, pricePerLitre: 3000, currency: 'TZS', expectedLitres: 0 },
    ],
  };

  it("compares the advice with the route's plan, in the reporting currency, using the truck's tank", async () => {
    plans.rows = [route];
    db.vehicle.findFirst.mockResolvedValueOnce({ registrationNumber: 'T 123 ABC', tankCapacity: 300 });
    const a = await F.routeFuelAdvice('co', 'r1', { vehicleId: 'v1' });
    expect(a.assumptions).toMatchObject({ tripLitres: 400, tankLitres: 300, tankSource: 'truck T 123 ABC', reserveLitres: 30, startLitres: 100 });
    expect(a.plan.stops.map((s) => [s.name, s.price, s.litres])).toEqual([['Dear', 3300, 90], ['Cheap', 3000, 240]]);
    expect(a.current).toEqual({ litres: 330, cost: 200 * 3300 + 130 * 3000, pricePerLitre: 3181.82 });
    expect(a.advised.pricePerLitre).toBe(3081.82);
    expect(a.savingPerLitre).toBe(100);
    expect(a.caveats).toEqual(['No km has no distance from the origin, so it is left out']);
  });

  it('refuses a route without a distance or fuel standard, and notes a missing tank size', async () => {
    plans.rows = [{ ...route, distanceKm: null }];
    await expect(F.routeFuelAdvice('co', 'r1')).rejects.toMatchObject({ statusCode: 400 });
    plans.rows = [{ ...route, fuelStandardKmPerL: null, plannedFuelLitres: null }];
    await expect(F.routeFuelAdvice('co', 'r1')).rejects.toMatchObject({ statusCode: 400 });
    plans.rows = [route];
    const a = await F.routeFuelAdvice('co', 'r1');
    expect(a.caveats).toContain('No tank size is recorded: advice assumes the tank can hold what the trip needs');
    await expect(F.routeFuelAdvice('co', 'nope')).rejects.toMatchObject({ statusCode: 404 });
  });
});
