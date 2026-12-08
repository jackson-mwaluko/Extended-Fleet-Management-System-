import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));

const C = await import('../src/services/finance/tripCalibration.service.js');
const { makeConverter } = await import('../src/services/finance/money.js');
const { tripBudgetLines } = await import('../src/services/finance/ledger.service.js');

const tzs = makeConverter('TZS', { USD: 2500 });
const ctx = { routeId: 'r1', clientId: 'c1', operation: 'TRANSIT', loadState: 'LOADED', distanceKm: 1000, tonnes: 30, days: 4, crossings: 2 };

describe('route charge templates', () => {
  it('costs each basis from the trip', () => {
    expect(C.templateQuantity('PER_TRIP', ctx)).toBe(1);
    expect(C.templateQuantity('PER_KM', ctx)).toBe(1000);
    expect(C.templateQuantity('PER_TONNE', ctx)).toBe(30);
    expect(C.templateQuantity('PER_DAY', ctx)).toBe(4);
    expect(C.templateQuantity('PER_CROSSING', ctx)).toBe(2);
    expect(C.templateQuantity('PER_TONNE', { ...ctx, tonnes: null })).toBeNull();
  });

  it('prefers client over route over company-wide for the same charge and place', () => {
    const t = [
      { id: 'all', code: 'TOLL', location: 'Kibaha', amount: 10000, basis: 'PER_TRIP' },
      { id: 'route', routeId: 'r1', code: 'TOLL', location: 'Kibaha', amount: 12000, basis: 'PER_TRIP' },
      { id: 'client', routeId: 'r1', clientId: 'c1', code: 'TOLL', location: 'kibaha ', amount: 15000, basis: 'PER_TRIP' },
      { id: 'other-route', routeId: 'r2', code: 'WEIGHBRIDGE', amount: 5000, basis: 'PER_TRIP' },
      { id: 'local-only', code: 'PARKING', amount: 3000, basis: 'PER_DAY', operation: 'LOCAL' },
      { id: 'wb', routeId: 'r1', code: 'WEIGHBRIDGE', location: 'Vigwaza', amount: 5000, basis: 'PER_TRIP' },
      { id: 'off', routeId: 'r1', code: 'LASHING', amount: 1, basis: 'PER_TRIP', isActive: false },
    ];
    expect(C.matchTemplates(t, ctx).map((x) => x.id).sort()).toEqual(['client', 'wb']);
  });

  it('turns templates into lines and warns instead of guessing', () => {
    const { lines, warnings } = C.chargeLines([
      { id: 'a', code: 'TOLL', label: 'Toll gates', basis: 'PER_CROSSING', amount: 20000, currency: 'TZS' },
      { id: 'b', code: 'LOADING', label: 'Loading', basis: 'PER_TONNE', amount: 1500, currency: 'TZS' },
    ], { ...ctx, tonnes: null });
    expect(lines).toEqual([expect.objectContaining({ code: 'TOLL', quantity: 2, amount: 40000, source: 'ROUTE_TEMPLATE', templateId: 'a' })]);
    expect(warnings[0]).toMatch(/Loading: no tonnage/);
  });

  it('counts border crossings and trip days', () => {
    expect(C.borderCrossings({ borders: [{ borderIn: 'Tunduma' }, { borderIn: 'Kasumbalesa' }] })).toBe(2);
    expect(C.borderCrossings({})).toBe(0);
    expect(C.tripDays({ expectedDeparture: '2026-11-01T06:00:00Z', expectedArrival: '2026-11-04T18:00:00Z' }, {})).toBe(4);
    expect(C.tripDays({}, { expectedHours: 50 })).toBe(3);
  });
});

describe('calibration from history', () => {
  it('averages actual costs per trip and how often they occur', () => {
    const lines = [
      { tripId: 't1', source: 'TRIP_EXPENSE', category: 'FACILITATION', amount: 100000, currency: 'TZS' },
      { tripId: 't2', source: 'TRIP_EXPENSE', category: 'FACILITATION', amount: 80000, currency: 'TZS' },
      { tripId: 't2', source: 'FINE', category: 'FINE', amount: 50000, currency: 'TZS' },
      { tripId: 't3', source: 'WORKSHOP_JOB', tripSpecific: true, category: 'EMERGENCY_REPAIR', amount: 40, currency: 'USD' },
      { tripId: 't3', source: 'WORKSHOP_JOB', tripSpecific: false, category: 'MAINTENANCE', amount: 999999, currency: 'TZS' },
      { tripId: 't4', source: 'FUEL', category: 'FUEL', amount: 1, currency: 'TZS' },
    ];
    const avg = C.historyAverages(lines, 4, tzs);
    expect(avg.FACILITATION).toEqual({ perTrip: 45000, frequency: 50, trips: 2 });
    expect(avg.FINE).toEqual({ perTrip: 12500, frequency: 25, trips: 1 });
    expect(avg.EMERGENCY_REPAIR.perTrip).toBe(25000);
    expect(avg.MAINTENANCE).toBeUndefined(); // general maintenance is not a trip cost
  });

  it('needs enough past trips to calibrate consumption', () => {
    expect(C.historicalConsumption([{ km: 1000, litres: 370 }, { km: 1000, litres: 350 }])).toBeNull();
    expect(C.historicalConsumption([{ km: 1000, litres: 370 }, { km: 1000, litres: 350 }, { km: 500, litres: 180 }, { km: 0, litres: 99 }]))
      .toEqual({ litresPer100Km: 36, trips: 3 });
  });
});

describe('trip estimate', () => {
  const base = {
    convert: tzs, currency: 'TZS', distanceKm: 1000,
    fuel: { litres: 350, pricePerLitre: 3200, priceCurrency: 'TZS', rateSource: 'profile' },
    driver: [{ source: 'DRIVER_RATE', code: 'DRIVER_MILEAGE', label: 'Mileage', amount: 200000, currency: 'TZS' }],
    templateLines: [{ source: 'ROUTE_TEMPLATE', code: 'TOLL', label: 'Tolls', amount: 40000, currency: 'TZS' }],
    history: {
      FACILITATION: { perTrip: 45000, frequency: 50 },
      TOLL: { perTrip: 60000, frequency: 100 }, // already a standard charge: not added twice
      PARKING: { perTrip: 5000, frequency: 10 }, // too rare
      FINE: { perTrip: 12500, frequency: 30 },
    },
    contingencies: [{ code: 'EMERGENCY_REPAIR', label: 'Workshop emergencies', amount: 30000, currency: 'TZS' }],
    revenue: { amount: 1000, currency: 'USD', source: 'EXPECTED' },
    settings: { historyMinFrequencyPct: 25 },
  };

  it('adds fuel, driver, standard charges, history and contingencies into contribution', () => {
    const e = C.buildEstimate(base);
    expect(e.fuelCost).toBe(1120000);
    expect(e.driverCost).toBe(200000);
    expect(e.chargesCost).toBe(85000); // tolls 40,000 + facilitation 45,000
    expect(e.contingencyCost).toBe(42500); // fines 12,500 + workshop emergencies 30,000
    expect(e.totalCost).toBe(1447500);
    expect(e.revenue).toBe(2500000);
    expect(e.contribution).toBe(1052500);
    expect(e.marginPct).toBe(42.1);
    expect(e.costPerKm).toBe(1447.5);
    expect(e.lines.filter((l) => l.code === 'TOLL')).toHaveLength(1);
    expect(e.lines.some((l) => l.code === 'PARKING')).toBe(false);
  });

  it('lets manual trip-plan lines win and can leave contingencies out', () => {
    const e = C.buildEstimate({ ...base, manualCodes: new Set(['TOLL', 'FACILITATION']), manualTotal: 70000, settings: { includeContingencies: false } });
    expect(e.lines.some((l) => l.code === 'TOLL' || l.code === 'FACILITATION')).toBe(false);
    expect(e.contingencyCost).toBe(0);
    expect(e.manualCost).toBe(70000);
    expect(e.totalCost).toBe(1120000 + 200000 + 70000);
  });

  it('warns when revenue or fuel cannot be estimated', () => {
    const e = C.buildEstimate({ ...base, revenue: null, fuel: { litres: null } });
    expect(e.contribution).toBeNull();
    expect(e.warnings.join(' ')).toMatch(/Fuel could not be costed/);
    expect(e.warnings.join(' ')).toMatch(/No agreed rate/);
  });

  it('feeds the trip budget: estimate fuel and driver pay, categories grouped', () => {
    const lines = tripBudgetLines({ companyId: 'cA', fuelAllocationLitres: 400 }, [
      { category: 'OTHER', categoryCode: 'FINE', plannedAmount: 12500, source: 'CONTINGENCY' },
      { category: 'OTHER', categoryCode: 'LASHING', plannedAmount: 20000, source: 'ROUTE_TEMPLATE' },
    ], { fuelPricePerLitre: 3000 }, {
      estimate: { lines: [{ source: 'FUEL', amount: 1120000, currency: 'TZS', label: 'fuel' }, { source: 'DRIVER_RATE', amount: 200000, label: 'mileage' }] },
      categoryOf: (_c, code) => (code === 'LASHING' ? { costGroup: 'LOADING' } : null),
    });
    expect(lines.map((l) => [l.group, l.amount])).toEqual([['FUEL', 1120000], ['DRIVER', 200000], ['FINES', 12500], ['LOADING', 20000]]);
  });
});

describe('what triggers recalibration', () => {
  it('reacts to trip creation, cost-relevant edits, sub-routes and manual charges only', () => {
    expect(C.tripsToCalibrate({ model: 'Trip', action: 'create', args: {} }, { id: 't1' })).toEqual(['t1']);
    expect(C.tripsToCalibrate({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { routeId: 'r2' } } }, { id: 't1' })).toEqual(['t1']);
    expect(C.tripsToCalibrate({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { status: 'IN_TRANSIT' } } }, { id: 't1' })).toEqual([]);
    expect(C.tripsToCalibrate({ model: 'TripSubRoute', action: 'create', args: { data: { tripId: 't1' } } }, { tripId: 't1' })).toEqual(['t1']);
    expect(C.tripsToCalibrate({ model: 'TripPlannedCharge', action: 'createMany', args: { data: [{ tripId: 't1' }] } })).toEqual(['t1']);
    expect(C.tripsToCalibrate({ model: 'TripPlannedCharge', action: 'createMany', args: { data: [{ tripId: 't1', source: 'ROUTE_TEMPLATE' }] } })).toEqual([]);
    expect(C.tripsToCalibrate({ model: 'Vehicle', action: 'create', args: {} }, { id: 'v' })).toEqual([]);
  });
});
