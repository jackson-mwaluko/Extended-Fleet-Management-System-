import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));

const { fuelRequirement, resolveFuelProfile, fallbackRate, actualConsumption } = await import('../src/services/finance/fuelPlan.service.js');
const { reconciliationChecks, rollup, allocateMaintenance } = await import('../src/services/finance/tripFinance.service.js');
const { mergeCategories, resolveCategory, DEFAULT_EXPENSE_CATEGORIES } = await import('../src/services/finance/expenseCategories.js');
const { workshopKind, APPROVED_PAYABLE } = await import('../src/services/finance/ledger.service.js');
const { tripFilters } = await import('../src/controllers/finance/reportsController.js');
const { makeConverter } = await import('../src/services/finance/money.js');

describe('fuel requirement (spec formula)', () => {
  it('computes base, reserve and the amount to allocate', () => {
    // 1,000 km at 35 L/100 km = 350 L; +10% reserve = 385 L; 60 L in the tank → allocate 325 L.
    expect(fuelRequirement({ distanceKm: 1000, litresPer100Km: 35, reservePct: 10, availableLitres: 60, tankCapacityL: 400 }))
      .toMatchObject({ base: 350, withReserve: 385, available: 60, toAllocate: 325, exceedsTank: false });
  });

  it('never allocates below zero and flags trips needing more than one tank', () => {
    expect(fuelRequirement({ distanceKm: 100, litresPer100Km: 30, reservePct: 0, availableLitres: 80 }).toAllocate).toBe(0);
    expect(fuelRequirement({ distanceKm: 2000, litresPer100Km: 35, reservePct: 10, tankCapacityL: 500 }).exceedsTank).toBe(true);
  });

  it('returns nulls with a reason instead of invalid numbers', () => {
    expect(fuelRequirement({ distanceKm: 0, litresPer100Km: 35 })).toMatchObject({ toAllocate: null, reason: 'NO_DISTANCE' });
    expect(fuelRequirement({ distanceKm: 500, litresPer100Km: null })).toMatchObject({ toAllocate: null, reason: 'NO_CONSUMPTION_RATE' });
  });

  it('falls back to the truck, then the route, km-per-litre', () => {
    expect(fallbackRate({ kmPerLitre: 2.5 }, { fuelStandardKmPerL: 3 })).toEqual({ litresPer100Km: 40, source: 'TRUCK_KM_PER_LITRE' });
    expect(fallbackRate({}, { fuelStandardKmPerL: 4 })).toEqual({ litresPer100Km: 25, source: 'ROUTE_STANDARD' });
    expect(fallbackRate({}, {})).toBeNull();
    expect(actualConsumption(360, 1000)).toBe(36);
    expect(actualConsumption(0, 1000)).toBeNull();
  });
});

describe('fuel profile matching', () => {
  const profiles = [
    { id: 'generic', litresPer100Km: 33, isActive: true },
    { id: 'transit-loaded', operation: 'TRANSIT', loadState: 'LOADED', litresPer100Km: 38, isActive: true },
    { id: 'route', routeId: 'r1', litresPer100Km: 36, isActive: true },
    { id: 'truck', vehicleId: 'v1', litresPer100Km: 40, isActive: true },
    { id: 'off', vehicleId: 'v2', litresPer100Km: 50, isActive: false },
  ];
  it('picks the most specific match, truck over route over conditions', () => {
    expect(resolveFuelProfile(profiles, { vehicleId: 'v1', routeId: 'r1', operation: 'TRANSIT', loadState: 'LOADED' }).id).toBe('truck');
    expect(resolveFuelProfile(profiles, { vehicleId: 'v9', routeId: 'r1', operation: 'TRANSIT', loadState: 'LOADED' }).id).toBe('route');
    expect(resolveFuelProfile(profiles, { vehicleId: 'v9', routeId: 'r9', operation: 'TRANSIT', loadState: 'LOADED' }).id).toBe('transit-loaded');
    expect(resolveFuelProfile(profiles, { vehicleId: 'v9', routeId: 'r9', operation: 'LOCAL', loadState: 'EMPTY' }).id).toBe('generic');
  });
  it('ignores inactive profiles', () => {
    expect(resolveFuelProfile(profiles, { vehicleId: 'v2' }).id).toBe('generic');
  });
});

describe('trip reconciliation checks', () => {
  const clean = { delivered: true, pendingCount: 0, missingReceipts: 0, unreconciledFuel: 0, revenue: 1000, overBudget: false, fuelVariancePct: 2, contribution: 300, actualLines: 4, variancePct: 0 };
  it('is ready when nothing is outstanding', () => {
    expect(reconciliationChecks(clean, 5)).toMatchObject({ blocked: false, needsNote: false, suggested: 'PENDING' });
  });
  it('waits for approvals before documents, and documents before variances', () => {
    expect(reconciliationChecks({ ...clean, pendingCount: 2, missingReceipts: 1 }).suggested).toBe('AWAITING_APPROVAL');
    expect(reconciliationChecks({ ...clean, unreconciledFuel: 1 }).suggested).toBe('AWAITING_DOCUMENTS');
    const v = reconciliationChecks({ ...clean, overBudget: true, variancePct: 9 }, 5);
    expect(v).toMatchObject({ blocked: false, needsNote: true, suggested: 'VARIANCE_IDENTIFIED' });
  });
  it('blocks trips not yet delivered and flags missing revenue for review', () => {
    expect(reconciliationChecks({ ...clean, delivered: false }).blocked).toBe(true);
    expect(reconciliationChecks({ ...clean, revenue: 0, contribution: null }).suggested).toBe('REQUIRES_REVIEW');
    expect(reconciliationChecks({ ...clean, fuelVariancePct: 12 }, 5).issues.map((i) => i.code)).toContain('FUEL_VARIANCE');
  });
});

describe('profitability rollups', () => {
  const rows = [
    { routeId: 'r1', route: 'Dar → Lubumbashi', delivered: true, revenue: 6000, fuelCost: 2000, totalCost: 3000, distanceKm: 1000, fuelLitres: 360 },
    { routeId: 'r1', route: 'Dar → Lubumbashi', delivered: true, revenue: 6000, fuelCost: 2200, totalCost: 3400, distanceKm: 1000, fuelLitres: 380 },
    { routeId: 'r2', route: 'Dar → Morogoro', delivered: true, revenue: 1000, fuelCost: 600, totalCost: 1200, distanceKm: 200, fuelLitres: 70 },
    { routeId: null, route: null, revenue: 50 },
  ];
  it('groups by route with per-trip, per-km and consumption figures', () => {
    const out = rollup(rows, (r) => r.routeId, (r) => r.route);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ key: 'r1', trips: 2, revenue: 12000, totalCost: 6400, contribution: 5600, avgCostPerTrip: 3200, costPerKm: 3.2, revenuePerKm: 6, litresPer100Km: 37 });
    expect(out[1]).toMatchObject({ key: 'r2', contribution: -200 });
  });

  it('spreads general maintenance over a truck’s trips by distance only when asked', () => {
    const tripRows = [
      { vehicleId: 'v1', distanceKm: 300, revenue: 1000, totalCost: 400 },
      { vehicleId: 'v1', distanceKm: 100, revenue: 500, totalCost: 100 },
    ];
    allocateMaintenance(tripRows, [{ vehicleId: 'v1', tripId: null, amount: 800, currency: 'TZS' }, { vehicleId: 'v1', tripId: 't1', amount: 999, currency: 'TZS' }], makeConverter('TZS'));
    expect(tripRows[0]).toMatchObject({ allocatedMaintenance: 600, totalCost: 1000, contribution: 0 });
    expect(tripRows[1]).toMatchObject({ allocatedMaintenance: 200, totalCost: 300, contribution: 200 });
  });
});

describe('configurable expense categories', () => {
  it('ships the categories the spec lists', () => {
    const codes = DEFAULT_EXPENSE_CATEGORIES.map((c) => c.code);
    for (const c of ['FUEL', 'DRIVER_ALLOWANCE', 'MEALS', 'ACCOMMODATION', 'TOLL', 'BORDER_FEE', 'WEIGHBRIDGE', 'LASHING', 'LOADING', 'OFFLOADING', 'PARKING', 'REPAIR', 'EMERGENCY_REPAIR', 'TYRES', 'OIL_LUBRICANTS', 'FILTERS', 'MAINTENANCE', 'INSURANCE', 'ROAD_PERMIT', 'POLICE_CHARGE', 'OTHER']) {
      expect(codes).toContain(c);
    }
  });
  it('lets a company rename, retire and add categories over the defaults', () => {
    const merged = mergeCategories([
      { companyId: null, code: 'LASHING', label: 'Lashing & securing', baseCategory: 'OTHER', costGroup: 'LOADING', isActive: true, sortOrder: 5 },
      { companyId: 'cA', code: 'PARKING', label: 'Parking', baseCategory: 'PARKING', costGroup: 'DRIVER', isActive: false, sortOrder: 150 },
      { companyId: 'cA', code: 'ESCORT', label: 'Police escort', baseCategory: 'OTHER', costGroup: 'BORDER', isActive: true, sortOrder: 600 },
      { companyId: 'cB', code: 'ONLY_B', label: 'Other company', baseCategory: 'OTHER', costGroup: 'OTHER', isActive: true, sortOrder: 1 },
    ], 'cA');
    expect(merged.find((c) => c.code === 'LASHING').label).toBe('Lashing & securing');
    expect(merged.find((c) => c.code === 'PARKING').isActive).toBe(false);
    expect(merged.find((c) => c.code === 'ESCORT')).toMatchObject({ costGroup: 'BORDER', builtIn: false });
    expect(merged.find((c) => c.code === 'ONLY_B')).toBeUndefined();
    expect(resolveCategory(merged, { categoryCode: 'ESCORT' })).toMatchObject({ category: 'OTHER', categoryCode: 'ESCORT' });
    expect(resolveCategory(merged, { categoryCode: 'PARKING' })).toBeNull();
    expect(resolveCategory(merged, { category: 'TOLL' })).toMatchObject({ category: 'TOLL', categoryCode: 'TOLL' });
    expect(resolveCategory(merged, { category: 'NOT_A_CATEGORY' })).toBeNull();
  });
});

describe('ledger rules', () => {
  it('only counts expenses Finance has verified', () => {
    expect(APPROVED_PAYABLE).toEqual(['FINANCE_APPROVED', 'APPROVED', 'SENT_TO_TREASURY', 'PAID']);
    expect(APPROVED_PAYABLE).not.toContain('MANAGER_APPROVED');
  });
  it('classifies workshop jobs for oil, filter and tyre reporting', () => {
    expect(workshopKind({ description: 'Replace 2 tyres' })).toBe('TYRES');
    expect(workshopKind({ description: 'Service', parts: [{ name: 'Oil filter' }] })).toBe('FILTERS');
    expect(workshopKind({ description: 'Engine oil change' })).toBe('OIL_LUBRICANTS');
    expect(workshopKind({ category: 'BREAKDOWN' })).toBe('EMERGENCY_REPAIR');
    expect(workshopKind({ description: 'Gearbox' })).toBe('REPAIR');
  });
  it('turns query filters into trip filters', () => {
    expect(tripFilters({ vehicleId: 'v', routeId: 'r', clientId: 'c', driverId: 'd', status: 'DELIVERED', junk: 1 })).toEqual({ vehicleId: 'v', routeId: 'r', clientId: 'c', driverId: 'd', status: 'DELIVERED' });
  });
});
