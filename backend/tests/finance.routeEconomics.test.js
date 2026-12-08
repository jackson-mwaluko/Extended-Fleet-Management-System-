import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));

const R = await import('../src/services/finance/routeEconomics.service.js');

describe('route economics', () => {
  it('adds fuel, driver pay and each charge, and predicts contribution from rate cards', () => {
    const e = R.summarize({
      currency: 'TZS', distanceKm: 1000,
      fuel: { litres: 350, cost: 1120000 },
      driver: [{ label: 'mileage', value: 200000 }],
      charges: [{ code: 'TOLL_GATE', label: 'Kibaha toll gate', value: 20000 }, { code: 'WEIGHBRIDGE', label: 'Vigwaza', value: 10000 }],
      income: { expected: 2500000, low: 2300000, high: 2750000, rates: 3 },
      history: { trips: 1, revenuePerTrip: 2000000 },
    });
    expect(e.costs).toEqual({ fuel: 1120000, driver: 200000, charges: 30000, total: 1350000 });
    expect(e.income).toMatchObject({ expected: 2500000, low: 2300000, high: 2750000, source: 'median of 3 client rate(s)' });
    expect(e.contribution).toBe(1150000);
    expect(e.marginPct).toBe(46);
    expect(e.costPerKm).toBe(1350);
    expect(e.fuelCostPerKm).toBe(1120);
    expect(e.revenuePerKm).toBe(2500);
    expect(e.breakEvenIncome).toBe(1350000);
  });

  it('trusts actual trip earnings over rate cards once there are 3 trips', () => {
    const e = R.summarize({ currency: 'TZS', distanceKm: 500, fuel: null, driver: [], charges: [], income: { expected: 900, rates: 1 }, history: { trips: 4, revenuePerTrip: 800 } });
    expect(e.income).toMatchObject({ expected: 800, source: 'average of 4 past trips' });
  });

  it('leaves income and contribution empty when nothing predicts them', () => {
    const e = R.summarize({ currency: 'TZS', distanceKm: 0, fuel: null, driver: [], charges: [], income: null, history: null });
    expect(e.contribution).toBeNull();
    expect(e.costPerKm).toBeNull();
  });
});

describe('route fuel at station prices', () => {
  const convert = (v) => v;
  const consumption = { litresPer100Km: 35, source: 'fleet history' };
  const price = { value: 3000, currency: 'TZS', source: 'recent' };

  it('costs litres bought at each station at its price, the rest at their average', () => {
    const f = R.fuelPlan({ distanceKm: 1000, consumption, price, convert, plannedLitres: 400, points: [
      { stationName: 'Lake Oil – Chalinze', expectedLitres: 200, pricePerLitre: 3100, currency: 'TZS' },
      { stationName: 'Puma – Mbeya', expectedLitres: 100, pricePerLitre: 3250, currency: 'TZS' },
      { stationName: 'Unpriced', expectedLitres: 50 },
    ] });
    // 200×3100 + 100×3250 = 945,000 for 300 L (avg 3150); 100 L more at 3150 = 315,000.
    expect(f).toMatchObject({ litres: 400, litresSource: 'route total', suggestedLitres: 350, pricedLitres: 300, unallocatedLitres: 100, cost: 1260000, pricePerLitre: 3150 });
    expect(f.stations.map((x) => x.cost)).toEqual([620000, 325000]);
  });

  it('falls back to distance × consumption at the recent price', () => {
    expect(R.fuelPlan({ distanceKm: 1000, consumption, price, convert })).toMatchObject({ litres: 350, litresSource: 'distance × consumption', cost: 1050000 });
  });

  it('gives only a suggestion when there is nothing to cost', () => {
    expect(R.fuelPlan({ distanceKm: null, consumption, price, convert })).toBeNull();
    expect(R.fuelPlan({ distanceKm: 100, consumption, price: { value: 0 }, convert: () => null, points: [] })).toMatchObject({ litres: 35, cost: null });
  });
});

describe('path recommendation', () => {
  const path = (name, o) => ({ name, routeId: name, borders: o.borders || [], expectedHours: o.hours || null, economics: { contribution: o.model ?? null, costPerKm: o.cpk ?? null, history: o.history || null } });

  it('recommends the best contribution, using actual history when there is enough', () => {
    const r = R.rankPaths([
      path('Via Tunduma', { model: 1500000, cpk: 1400, hours: 96, borders: [{}], history: { trips: 5, contributionPerTrip: 1100000, daysPerTrip: 5 } }),
      path('Via Kasumulu', { model: 1200000, cpk: 1300, hours: 84, borders: [{}, {}], history: { trips: 1, contributionPerTrip: 2000000 } }),
      path('No figures', {}),
    ]);
    expect(r.paths.map((p) => p.name)).toEqual(['Via Kasumulu', 'Via Tunduma', 'No figures']);
    expect(r.paths[0].score).toMatchObject({ basis: 'MODEL', contribution: 1200000, days: 3.5 });
    expect(r.paths[1].score).toMatchObject({ basis: 'ACTUAL', contribution: 1100000, perDay: 220000 });
    expect(r.recommended.name).toBe('Via Kasumulu');
    expect(r.recommended.reasons.join(' | ')).toMatch(/100,000 more per trip than Via Tunduma/);
    expect(r.recommended.reasons.join(' | ')).toMatch(/Lower cost per km/);
  });

  it('breaks ties on speed and recommends nothing without figures', () => {
    const tie = R.rankPaths([path('Slow', { model: 100, hours: 72 }), path('Fast', { model: 100, hours: 48 })]);
    expect(tie.recommended.name).toBe('Fast');
    expect(R.rankPaths([path('A', {})]).recommended).toBeNull();
  });

  it('offers the charge types the route form needs', () => {
    expect(R.ROUTE_CHARGE_KINDS.map(([k]) => k)).toEqual(expect.arrayContaining(['TOLL', 'TOLL_GATE', 'WEIGHBRIDGE', 'BORDER_FEE', 'FACILITATION']));
  });
});
