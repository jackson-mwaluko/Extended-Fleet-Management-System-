import { beforeEach, describe, expect, it, vi } from 'vitest';

// Petrol stations: contract and credit alerts, agreed prices, and fuel on a
// station account coming off its credit. The database is mocked.
const store = vi.hoisted(() => new Map());
const db = vi.hoisted(() => ({
  company: { findUnique: vi.fn(async () => null) },
  setting: {
    findUnique: vi.fn(async ({ where }) => (store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null)),
    findMany: vi.fn(async ({ where }) => (where?.key?.in || []).filter((k) => store.has(k)).map((k) => ({ key: k, value: store.get(k) }))),
    upsert: vi.fn(async ({ where, create, update }) => { store.set(where.key, (store.has(where.key) ? update : create).value); return {}; }),
    deleteMany: vi.fn(async ({ where }) => { store.delete(where.key); return { count: 1 }; }),
  },
  companyFxRate: { findMany: vi.fn(async ({ where }) => (where.companyId ? [{ companyId: 'c1', baseCurrency: 'USD', quoteCurrency: 'TZS', rate: 2500, effectiveFrom: new Date('2026-01-01') }] : [])) },
  fleetAccessGrant: { findMany: vi.fn(async () => [{ userId: 'fuel-manager' }]) },
  user: { findMany: vi.fn(async ({ where }) => (where.id ? where.id.in.map((id) => ({ id })) : [{ id: 'admin' }])) },
  fuelStation: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(async () => []) },
  fuelTransaction: { groupBy: vi.fn(async () => []), findFirst: vi.fn(async () => null), aggregate: vi.fn(async () => ({ _sum: { litres: 0 } })), create: vi.fn(async ({ data }) => ({ id: 't1', ...data })) },
  fuelPrice: { findMany: vi.fn(async () => []), create: vi.fn(async ({ data }) => data) },
  fuelPrep: { updateMany: vi.fn(async () => ({ count: 0 })), findFirst: vi.fn(async () => null) },
  vehicleLogbookEntry: { findFirst: vi.fn(async () => null) },
  trip: { findUnique: vi.fn(async () => null), findFirst: vi.fn(async () => null) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => ({})) }));
vi.mock('../src/services/fleet/coordinatorTrucks.js', () => ({ isCoordinator: () => false, assertCoordinatorTruck: vi.fn() }));

const {
  checkStation, contractStep, creditBand, daysLeft,
} = await import('../src/services/fuel/stationAlerts.service.js');
const { cleanAgreedPrices, creditPositions, saveAgreedPrices } = await import('../src/services/fuel/station.service.js');
const { recordFuelIssue } = await import('../src/services/fuel/issue.service.js');
const { notify } = await import('../src/services/notification.service.js');
const {
  firstWednesday, priceCycle, longerThanMonth, priceStatuses, cleanPriceMode,
} = await import('../src/services/fuel/monthlyPrice.service.js');
const { contractMilestones } = await import('../src/services/fuel/stationAlerts.service.js');
const monthly = (id) => store.set(`fuel.station.pricing:${id}`, JSON.stringify({ priceMode: 'MONTHLY' }));
const yearContract = { contractStart: new Date('2026-06-01'), contractEnd: new Date('2027-05-31'), createdAt: new Date('2026-06-01') };

const NOW = new Date('2026-12-11T09:00:00');
const inDays = (n) => new Date(Date.UTC(2026, 11, 11 + n));
const station = (over = {}) => ({ id: 's1', companyId: 'c1', name: 'Test Station', currency: 'TZS', contractRef: 'CT-1', isActive: true, creditLimit: null, contractEnd: null, ...over });

beforeEach(() => { vi.clearAllMocks(); store.clear(); });

describe('contract steps', () => {
  it('counts whole days to the end date', () => {
    expect(daysLeft(inDays(30), NOW)).toBe(30);
    expect(daysLeft(inDays(0), NOW)).toBe(0);
    expect(daysLeft(inDays(-2), NOW)).toBe(-2);
  });

  it('sends 30, 20, 10, 5, 3 and 1 days before, then once when ended', () => {
    expect(contractStep(45, [])).toBeNull();
    expect(contractStep(30, [])).toBe(30);
    expect(contractStep(25, [30])).toBeNull();
    expect(contractStep(20, [30])).toBe(20);
    expect(contractStep(4, [30, 20, 10])).toBe(5);
    expect(contractStep(1, [30, 20, 10, 5, 3])).toBe(1);
    expect(contractStep(0, [30, 20, 10, 5, 3, 1])).toBe(0);
    expect(contractStep(-3, [0])).toBeNull();
  });

  it('notifies the fuel team once per step and starts again for a new end date', async () => {
    const s = station({ contractEnd: inDays(10) });
    expect(await checkStation(s, { now: NOW })).toEqual([{ kind: 'CONTRACT', step: 10 }]);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'fuel-manager', title: 'Test Station: contract ends in 10 days', type: 'FLEET' }));
    expect(await checkStation(s, { now: NOW })).toEqual([]);
    // A missed day sends only the most urgent step, not the ones behind it.
    expect(await checkStation(station({ id: 's2', contractEnd: inDays(2) }), { now: NOW })).toEqual([{ kind: 'CONTRACT', step: 3 }]);
    // Renewed: a new end date starts the steps again.
    expect(await checkStation({ ...s, contractEnd: inDays(30) }, { now: NOW })).toEqual([{ kind: 'CONTRACT', step: 30 }]);
  });
});

describe('credit steps', () => {
  it('bands the credit left under 30%', () => {
    expect(creditBand(45)).toBeNull();
    expect(creditBand(30)).toBe(30);
    expect(creditBand(25)).toBe(30);
    expect(creditBand(18)).toBe(20);
    expect(creditBand(4)).toBe(5);
    expect(creditBand(0)).toBe(0);
    expect(creditBand(-10)).toBe(0);
  });

  it('alerts as the credit goes down, and again after it is topped up', async () => {
    const s = station({ creditLimit: 1000000 });
    expect(await checkStation(s, { position: { used: 600000 } })).toEqual([]);
    expect(await checkStation(s, { position: { used: 750000 } })).toEqual([{ kind: 'CREDIT', band: 30 }]);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Test Station: under 30% of fuel credit left', message: expect.stringContaining('250,000 TZS of 1,000,000 TZS left') }));
    expect(await checkStation(s, { position: { used: 760000 } })).toEqual([]);
    expect(await checkStation(s, { position: { used: 920000 } })).toEqual([{ kind: 'CREDIT', band: 10 }]);
    expect(await checkStation(s, { position: { used: 1000000 } })).toEqual([{ kind: 'CREDIT', band: 0 }]);
    // Finance reconciles: credit is back above 30%, so the next drop alerts again.
    expect(await checkStation(s, { position: { used: 100000 } })).toEqual([]);
    expect(await checkStation(s, { position: { used: 750000 } })).toEqual([{ kind: 'CREDIT', band: 30 }]);
  });
});

describe('agreed prices', () => {
  it('keeps only real prices for known fuel types', () => {
    expect(cleanAgreedPrices({ DIESEL: '3,200'.replace(',', ''), PETROL: '' })).toEqual([['DIESEL', 3200]]);
    expect(() => cleanAgreedPrices({ DIESEL: -1 })).toThrow(/more than zero/);
    expect(() => cleanAgreedPrices({ WATER: 1 })).toThrow(/Unknown fuel type/);
  });

  it('adds a CONTRACT price only when it changes', async () => {
    db.fuelPrice.findMany.mockResolvedValueOnce([{ stationId: 's1', fuelType: 'DIESEL', pricePerLitre: 3200, currency: 'TZS', effectiveFrom: new Date('2026-01-01') }]);
    const added = await saveAgreedPrices(station(), { DIESEL: 3200, PETROL: 3350 }, 'u1');
    expect(added).toBe(1);
    expect(db.fuelPrice.create).toHaveBeenCalledWith({ data: expect.objectContaining({ stationId: 's1', fuelType: 'PETROL', pricePerLitre: 3350, source: 'CONTRACT', currency: 'TZS' }) });
  });
});

describe('fuel on a station account', () => {
  const creditStation = station({ creditLimit: 1000000 });
  beforeEach(() => {
    db.fuelStation.findFirst.mockResolvedValue(creditStation);
    db.fuelStation.findUnique.mockResolvedValue(creditStation);
  });

  it('refuses a fill the credit left cannot cover', async () => {
    db.fuelTransaction.groupBy.mockResolvedValue([{ stationId: 's1', _sum: { totalAmount: 900000, litres: 300 }, _count: { _all: 3 } }]);
    await expect(recordFuelIssue({ companyId: 'c1', user: { id: 'u1' }, input: { vehicleId: 'v1', stationId: 's1', litres: 50, pricePerLitre: 3200, paymentMethod: 'ACCOUNT', currency: 'TZS' } }))
      .rejects.toThrow('Not enough credit at Test Station: 100,000 TZS left, this fill is 160,000 TZS');
    expect(db.fuelTransaction.create).not.toHaveBeenCalled();
  });

  it('records a fill that fits, which then counts against the credit', async () => {
    db.fuelTransaction.groupBy.mockResolvedValue([{ stationId: 's1', _sum: { totalAmount: 100000, litres: 30 }, _count: { _all: 1 } }]);
    const row = await recordFuelIssue({ companyId: 'c1', user: { id: 'u1' }, input: { vehicleId: 'v1', stationId: 's1', litres: 50, pricePerLitre: 3200, paymentMethod: 'ACCOUNT', currency: 'TZS' } });
    expect(row).toMatchObject({ stationId: 's1', paymentMethod: 'ACCOUNT', totalAmount: '160000.00' });
  });

  it('does not limit cash fills at a credit station', async () => {
    db.fuelTransaction.groupBy.mockResolvedValue([{ stationId: 's1', _sum: { totalAmount: 1000000, litres: 300 }, _count: { _all: 3 } }]);
    await expect(recordFuelIssue({ companyId: 'c1', user: { id: 'u1' }, input: { vehicleId: 'v1', stationId: 's1', litres: 50, pricePerLitre: 3200, paymentMethod: 'CASH' } })).resolves.toMatchObject({ paymentMethod: 'CASH' });
  });
});

describe('station credit in more than one currency', () => {
  const usdStation = station({ currency: 'USD', creditLimit: 1000 });
  beforeEach(() => {
    db.fuelStation.findFirst.mockResolvedValue(usdStation);
    db.fuelStation.findUnique.mockResolvedValue(usdStation);
    db.fuelStation.findMany.mockResolvedValue([{ id: 's1', currency: 'USD' }]);
  });

  it('counts fills in TZS against a USD credit at Finance\'s rate', async () => {
    db.fuelTransaction.groupBy.mockResolvedValue([
      { stationId: 's1', currency: 'TZS', _sum: { totalAmount: 1250000, litres: 400 }, _count: { _all: 2 } },
      { stationId: 's1', currency: 'USD', _sum: { totalAmount: 200, litres: 160 }, _count: { _all: 1 } },
    ]);
    const pos = (await creditPositions('c1', ['s1'])).get('s1');
    expect(pos).toMatchObject({ used: 700, fills: 3, currency: 'USD', unconverted: {} });
  });

  it('keeps fills with no rate apart instead of guessing', async () => {
    db.fuelTransaction.groupBy.mockResolvedValue([{ stationId: 's1', currency: 'ZMW', _sum: { totalAmount: 900, litres: 30 }, _count: { _all: 1 } }]);
    expect((await creditPositions('c1', ['s1'])).get('s1')).toMatchObject({ used: 0, unconverted: { ZMW: 900 } });
  });

  it('takes a TZS fill off a USD credit, converted', async () => {
    db.fuelTransaction.groupBy.mockResolvedValue([{ stationId: 's1', currency: 'USD', _sum: { totalAmount: 900, litres: 700 }, _count: { _all: 3 } }]);
    // 50 L x 3,000 TZS = 150,000 TZS = 60 USD: fits in the 100 USD left.
    await expect(recordFuelIssue({ companyId: 'c1', user: { id: 'u1' }, input: { vehicleId: 'v1', stationId: 's1', litres: 50, pricePerLitre: 3000, paymentMethod: 'ACCOUNT', currency: 'TZS' } }))
      .resolves.toMatchObject({ currency: 'TZS', totalAmount: '150000.00' });
    // 100 L = 300,000 TZS = 120 USD: more than is left.
    await expect(recordFuelIssue({ companyId: 'c1', user: { id: 'u1' }, input: { vehicleId: 'v2', stationId: 's1', litres: 100, pricePerLitre: 3000, paymentMethod: 'ACCOUNT', currency: 'TZS' } }))
      .rejects.toThrow('Not enough credit at Test Station: 100 USD left, this fill is 120 USD (300,000 TZS)');
  });

  it('refuses a credit fill in a currency with no rate', async () => {
    await expect(recordFuelIssue({ companyId: 'c1', user: { id: 'u1' }, input: { vehicleId: 'v1', stationId: 's1', litres: 50, pricePerLitre: 30, paymentMethod: 'ACCOUNT', currency: 'ZMW' } }))
      .rejects.toThrow(/No exchange rate from ZMW to USD/);
    expect(db.fuelTransaction.create).not.toHaveBeenCalled();
  });
});

describe('contract length', () => {
  it('skips early steps a short contract cannot use', () => {
    expect(contractMilestones(30)).toEqual([10, 5, 3, 1]);
    expect(contractMilestones(45)).toEqual([20, 10, 5, 3, 1]);
    expect(contractMilestones(365)).toEqual([30, 20, 10, 5, 3, 1]);
    expect(contractMilestones(null)).toEqual([30, 20, 10, 5, 3, 1]);
  });

  it('does not warn a one-month contract 30 or 20 days ahead', async () => {
    const s = station({ contractStart: new Date(Date.UTC(2026, 11, 1)), contractEnd: inDays(20) });
    expect(await checkStation(s, { now: NOW })).toEqual([]);
    expect(await checkStation({ ...s, contractEnd: inDays(10) }, { now: NOW })).toEqual([{ kind: 'CONTRACT', step: 10 }]);
  });
});

describe('monthly fuel price', () => {
  it('knows the first Wednesday of the month', () => {
    expect(firstWednesday(2026, 11)).toBe('2026-12-02');
    expect(firstWednesday(2027, 0)).toBe('2027-01-06');
    expect(firstWednesday(2026, 10)).toBe('2026-11-04');
  });

  it('runs the price month from the first Wednesday, even when it falls late', () => {
    expect(priceCycle(NOW)).toMatchObject({ start: '2026-12-02', lastGraceDay: '2026-12-08', blockFrom: '2026-12-09', day: 9 });
    // 4 January: January's first Wednesday (6th) has not come, December's prices still apply.
    expect(priceCycle(new Date('2027-01-04T10:00:00+03:00'))).toMatchObject({ start: '2026-12-02' });
    expect(priceCycle(new Date('2027-01-06T08:00:00+03:00'))).toMatchObject({ start: '2027-01-06', day: 0 });
  });

  it('allows a monthly price only on a contract longer than a month', () => {
    expect(longerThanMonth('2026-12-01', '2026-12-31')).toBe(false);
    expect(longerThanMonth('2026-12-01', '2027-01-01')).toBe(false);
    expect(longerThanMonth('2026-12-01', '2027-01-15')).toBe(true);
    expect(() => cleanPriceMode('MONTHLY', { contractStart: '2026-12-01', contractEnd: '2026-12-31' })).toThrow(/longer than one month/);
    expect(cleanPriceMode('MONTHLY', { contractStart: '2026-12-01', contractEnd: '2027-06-30' })).toBe('MONTHLY');
    expect(cleanPriceMode(undefined, {})).toBe('FIXED');
  });

  it('is due in the 7-day grace, blocked after it, and fine once the new price is in', async () => {
    const s = station(yearContract); monthly('s1');
    const at = (d) => new Date(`${d}T10:00:00+03:00`);
    expect((await priceStatuses('c1', [s], at('2026-12-05'))).get('s1')).toMatchObject({ state: 'DUE', cycleStart: '2026-12-02', lastGraceDay: '2026-12-08' });
    expect((await priceStatuses('c1', [s], at('2026-12-09'))).get('s1')).toMatchObject({ state: 'BLOCKED' });
    db.fuelPrice.findMany.mockResolvedValueOnce([{ stationId: 's1' }]);
    expect((await priceStatuses('c1', [s], at('2026-12-09'))).get('s1')).toMatchObject({ state: 'OK' });
    // A fixed-price station has no monthly status.
    expect((await priceStatuses('c1', [station({ id: 's9', ...yearContract })], at('2026-12-09'))).get('s9')).toBeNull();
  });

  it('reminds on the first Wednesday, before the grace ends, and when issuing stops', async () => {
    const s = station(yearContract); monthly('s1');
    const at = (d) => new Date(`${d}T10:00:00+03:00`);
    expect(await checkStation(s, { now: at('2026-12-02') })).toEqual([{ kind: 'PRICE', step: 0 }]);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Test Station: new fuel prices from today, update the price per litre' }));
    expect(await checkStation(s, { now: at('2026-12-03') })).toEqual([]);
    expect(await checkStation(s, { now: at('2026-12-05') })).toEqual([{ kind: 'PRICE', step: 3 }]);
    expect(await checkStation(s, { now: at('2026-12-08') })).toEqual([{ kind: 'PRICE', step: 6 }]);
    expect(await checkStation(s, { now: at('2026-12-09') })).toEqual([{ kind: 'PRICE', step: 7 }]);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Test Station: fuel issuing stopped, price not updated' }));
  });

  it('refuses fuel at the station once the grace is over', async () => {
    const s = station({ ...yearContract, creditLimit: null }); monthly('s1');
    db.fuelStation.findFirst.mockResolvedValue(s);
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00+03:00'));
    try {
      await expect(recordFuelIssue({ companyId: 'c1', user: { id: 'u1' }, input: { vehicleId: 'v1', stationId: 's1', litres: 50, pricePerLitre: 3200, paymentMethod: 'CASH' } }))
        .rejects.toThrow(/has not been updated for December 2026.*grace ended on Tue, 08 Dec 2026/);
      vi.setSystemTime(new Date('2026-12-07T10:00:00+03:00'));
      await expect(recordFuelIssue({ companyId: 'c1', user: { id: 'u1' }, input: { vehicleId: 'v1', stationId: 's1', litres: 50, pricePerLitre: 3200, paymentMethod: 'CASH', filledAt: '2026-12-07T09:00:00+03:00' } })).resolves.toMatchObject({ stationId: 's1' });
    } finally { vi.useRealTimers(); }
  });
});
