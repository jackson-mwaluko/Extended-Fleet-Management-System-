import { beforeEach, describe, expect, it, vi } from 'vitest';

// Smart routing assessment 2026-12-13: the saved-route recommendation ignored
// route fuel volumes and station prices and picked the dearer route.
const db = vi.hoisted(() => ({
  route: { findMany: vi.fn(async () => []) },
  location: { findMany: vi.fn(async () => [{ id: 'dar', name: 'Dar es Salaam', country: 'TZ' }, { id: 'mor', name: 'Morogoro', country: 'TZ' }]) },
  routeChargeTemplate: { findMany: vi.fn(async () => [{ id: 'toll', routeId: null, code: 'TOLL', label: 'Toll', basis: 'PER_TRIP', amount: 10000, currency: 'TZS' }]) },
  fuelPrice: { findMany: vi.fn(async () => [{ id: 'fp1', stationId: 's1', depotId: null, fuelType: 'DIESEL', pricePerLitre: 2000, currency: 'TZS', effectiveFrom: new Date('2026-11-01'), effectiveTo: null }]) },
  trip: { findMany: vi.fn(async () => []) },
  cargoRate: { findMany: vi.fn(async () => []) },
  fuelTransaction: { groupBy: vi.fn(async () => []) },
  tripCompliance: { findMany: vi.fn(async () => []) },
  fuelProfile: { findMany: vi.fn(async () => []) },
  vehicle: { findMany: vi.fn(async () => []) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/finance/ledger.service.js', () => ({
  converterFor: vi.fn(async () => ({ currency: 'TZS', convert: (v) => Number(v), settings: { fuelPriceSource: 'SETTING', fuelPricePerLitre: 3000, fuelPriceCurrency: 'TZS' } })),
  loadCostLines: vi.fn(async () => []), revenueForTrips: vi.fn(async () => []), TRIP_SELECT: { id: true },
}));
vi.mock('../src/services/finance/tripCalibration.service.js', () => ({
  recentFuelPrice: vi.fn(async () => null),
  chargeLines: (entered) => ({ lines: entered.map((c) => ({ ...c })), warnings: [] }),
}));

const R = await import('../src/services/finance/routeEconomics.service.js');

const lowPrice = { id: 'a', name: 'Lower-price station', origin: 'Dar es Salaam', destination: 'Morogoro', originLocationId: 'dar', destinationLocationId: 'mor', distanceKm: 240, expectedHours: 6, plannedFuelLitres: 80, currency: 'TZS', borders: [], refuelPoints: [{ id: 'p1', sequence: 1, locationName: 'Chalinze', stationName: 'Cheap station', stationId: 's1', expectedLitres: 80, pricePerLitre: null }] };
const highPrice = { id: 'b', name: 'Higher-price station', origin: 'Dar es Salaam', destination: 'Morogoro', originLocationId: 'dar', destinationLocationId: 'mor', distanceKm: 180, expectedHours: 4, plannedFuelLitres: 60, currency: 'TZS', borders: [], refuelPoints: [{ id: 'p2', sequence: 1, locationName: 'Kibaha', stationName: 'Dear station', stationId: 's2', expectedLitres: 60, pricePerLitre: 4000, currency: 'TZS' }] };
const rate = (clientId, amount) => ({ clientId, client: { name: clientId }, rateBasis: 'PER_CONTAINER', rate: amount, currency: 'TZS' });

beforeEach(() => {
  db.route.findMany.mockResolvedValue([highPrice, lowPrice]);
  db.cargoRate.findMany.mockResolvedValue([rate('c1', 600000)]);
});

describe('route recommendation with route fuel plans', () => {
  it('costs each route on its own litres at its stations and recommends the cheaper one', async () => {
    const r = await R.recommendPaths({ companyId: 'co', origin: 'Dar es Salaam', destination: 'Morogoro' });
    const by = Object.fromEntries(r.paths.map((p) => [p.routeId, p.economics]));
    // 80 L × 2,000 (station price) + 10,000 toll; 60 L × 4,000 (stop price) + 10,000 toll.
    expect(by.a.costs).toMatchObject({ fuel: 160000, total: 170000 });
    expect(by.b.costs).toMatchObject({ fuel: 240000, total: 250000 });
    expect([by.a.contribution, by.b.contribution]).toEqual([430000, 350000]);
    expect(r.recommended).toMatchObject({ routeId: 'a' });
    expect(r.cheapest).toEqual({ routeId: 'a', name: 'Lower-price station', cost: 170000 });
    expect(r.fastest).toMatchObject({ routeId: 'b', days: 0.17 });
    expect(r.paths.find((p) => p.routeId === 'a').refuelStops).toBe(1);
  });

  it("prices a shipment on its own client's rate and payload", async () => {
    db.cargoRate.findMany.mockResolvedValue([rate('c1', 600000), rate('c2', 900000), { ...rate('c3', 20000), rateBasis: 'PER_TON' }]);
    const all = await R.recommendPaths({ companyId: 'co', origin: 'Dar es Salaam', destination: 'Morogoro' });
    expect(all.paths[0].economics.income.source).toBe('median of 3 client rate(s)');
    const forC2 = await R.recommendPaths({ companyId: 'co', origin: 'Dar es Salaam', destination: 'Morogoro', clientId: 'c2' });
    expect(forC2.paths[0].economics.income).toMatchObject({ expected: 900000, source: "this client's rate" });
    const perTon = await R.recommendPaths({ companyId: 'co', origin: 'Dar es Salaam', destination: 'Morogoro', clientId: 'c3', tonnes: 28 });
    expect(perTon.paths[0].economics.income.expected).toBe(560000);
  });

  it('flags a refuel stop with no price', async () => {
    db.route.findMany.mockResolvedValue([{ ...lowPrice, refuelPoints: [{ ...lowPrice.refuelPoints[0], stationId: 'unknown' }] }]);
    const r = await R.recommendPaths({ companyId: 'co', origin: 'Dar es Salaam', destination: 'Morogoro' });
    expect(r.paths[0].economics.warnings).toContain('No fuel price for Cheap station: priced at the average instead');
  });
});

describe('pricedRefuelPoints', () => {
  it("uses the stop's own price, else the station's, else the region's", () => {
    const prices = [
      { stationId: 's1', fuelType: 'DIESEL', pricePerLitre: 2000, currency: 'TZS', effectiveFrom: '2026-11-01' },
      { stationId: null, depotId: null, region: 'Mbeya', country: 'TZ', fuelType: 'DIESEL', pricePerLitre: 3300, currency: 'TZS', effectiveFrom: '2026-11-01' },
    ];
    const { points, missing } = R.pricedRefuelPoints([
      { sequence: 1, stationName: 'Own', pricePerLitre: 2500, currency: 'TZS', expectedLitres: 10 },
      { sequence: 2, stationName: 'Station', stationId: 's1', expectedLitres: 10 },
      { sequence: 3, locationName: 'Mbeya', region: 'Mbeya', country: 'TZ', expectedLitres: 10 },
      { sequence: 4, locationName: 'Nowhere', expectedLitres: 10 },
    ], prices, new Date('2026-12-01'));
    expect(points.map((p) => [p.pricePerLitre, p.priceSource])).toEqual([[2500, 'route'], [2000, 'station'], [3300, 'region'], [null, null]]);
    expect(missing).toEqual(['Nowhere']);
  });
});
