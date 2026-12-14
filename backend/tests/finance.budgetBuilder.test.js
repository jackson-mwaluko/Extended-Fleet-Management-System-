import { beforeEach, describe, expect, it, vi } from 'vitest';

// Budget Builder (budget assessment 2026-12-14): a draft calculated from routes,
// fuel and last year's journal, with scenarios, applied to a draft.
const db = vi.hoisted(() => {
  const budgets = new Map();
  const lines = [];
  const tx = {
    finBudget: {
      findUnique: vi.fn(async ({ where }) => (budgets.has(where.id) ? { ...budgets.get(where.id), lines: lines.filter((l) => l.budgetId === where.id) } : null)),
      updateMany: vi.fn(async ({ where, data }) => {
        const b = budgets.get(where.id);
        if (!b || b.status !== where.status || (where.updatedAt && new Date(b.updatedAt).getTime() !== new Date(where.updatedAt).getTime())) return { count: 0 };
        Object.assign(b, data);
        return { count: 1 };
      }),
    },
    finBudgetLine: {
      deleteMany: vi.fn(async ({ where }) => { for (let i = lines.length - 1; i >= 0; i -= 1) if (lines[i].budgetId === where.budgetId && where.accountKey.in.includes(lines[i].accountKey)) lines.splice(i, 1); }),
      createMany: vi.fn(async ({ data }) => { lines.push(...data); }),
    },
  };
  return {
    budgets, lines, ...tx,
    $transaction: vi.fn(async (fn) => fn(tx)),
    trip: { findMany: vi.fn(async () => []) },
    fuelTransaction: { findMany: vi.fn(async () => []) },
    route: { findMany: vi.fn(async () => []) },
    setting: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const src = vi.hoisted(() => ({ revenue: [], costs: [], books: [] }));
vi.mock('../src/services/finance/ledger.service.js', () => ({
  converterFor: vi.fn(async () => ({ currency: 'TZS', convert: (v, c) => (c === 'TZS' ? Number(v) : c === 'USD' ? Number(v) * 2500 : null) })),
  loadRevenueLines: vi.fn(async () => src.revenue),
  loadCostLines: vi.fn(async () => src.costs),
}));
vi.mock('../src/services/finance/statements.service.js', async (orig) => ({ ...(await orig()), loadBooks: vi.fn(async () => ({ lines: src.books, unconverted: {} })) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/utils/companyScope.js', () => ({ canAccessCompany: vi.fn(async (_u, id) => id === 'c1'), companyScopeWhere: vi.fn(async () => ({ companyId: 'c1' })) }));

const B = await import('../src/services/finance/budgetBuilder.service.js');
const ctrl = await import('../src/controllers/finance/budgetsController.js');
const NOW = new Date(2026, 11, 16, 10, 0, 0); // 16 Dec 2026: baseline Dec 2025 – Nov 2026

beforeEach(() => {
  vi.clearAllMocks();
  B.clearBaselineCache();
  db.budgets.clear(); db.lines.length = 0;
  src.revenue = []; src.costs = []; src.books = [];
  db.trip.findMany.mockResolvedValue([]);
  db.fuelTransaction.findMany.mockResolvedValue([]);
  db.route.findMany.mockResolvedValue([]);
});

describe('baseline helpers', () => {
  it('reads the last 12 complete months, never into the budget year', () => {
    const w = B.baselineWindow(2027, NOW);
    expect([w.from.getFullYear(), w.from.getMonth(), w.to.getFullYear(), w.to.getMonth(), w.to.getDate()]).toEqual([2025, 11, 2026, 10, 30]);
    const past = B.baselineWindow(2025, NOW);
    expect([past.from.getMonth(), past.to.getFullYear(), past.to.getMonth()]).toEqual([0, 2024, 11]);
  });

  it('flags one-off months and grades confidence', () => {
    expect(B.unusualMonths([100, 110, 90, 1000, 0, 0, 0, 0, 0, 0, 0, 0])).toEqual([4]);
    expect(B.unusualMonths([100, 900, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toEqual([]); // too little history to judge
    expect([B.confidenceOf(12), B.confidenceOf(4), B.confidenceOf(3)]).toEqual(['HIGH', 'MEDIUM', 'LOW']);
  });
});

// Two routes: Dar–Lusaka, 12 per-tonne trips; Dar–Moshi, 2 trips.
const routes = [
  { id: 'r1', name: 'Dar – Lusaka', distanceKm: 1900, fuelStandardKmPerL: 2.5 },
  { id: 'r2', name: 'Dar – Moshi', distanceKm: 600, fuelStandardKmPerL: 3 },
];
function fixture() {
  const rev = [];
  for (let i = 0; i < 12; i += 1) rev.push({ tripId: `t${i}`, routeId: 'r1', date: new Date(2026, i % 11, 10).toISOString(), amount: 30 * 50000, currency: 'TZS', distanceKm: 2000 });
  rev.push({ tripId: 'm1', routeId: 'r2', date: new Date(2026, 5, 3).toISOString(), amount: 800000, currency: 'TZS', distanceKm: 0 });
  rev.push({ tripId: 'm2', routeId: 'r2', date: new Date(2026, 6, 3).toISOString(), amount: 800000, currency: 'TZS', distanceKm: 0 });
  rev.push({ tripId: 'x1', routeId: null, date: new Date(2026, 6, 3).toISOString(), amount: 500000, currency: 'TZS', distanceKm: 0 });
  src.revenue = rev;
  db.trip.findMany.mockResolvedValue(rev.map((t) => ({ id: t.tripId, rateBasis: t.routeId === 'r1' ? 'PER_TON' : 'PER_CONTAINER', offloadedTonnes: t.routeId === 'r1' ? 30 : null, loadedTonnes: null })));
  db.route.findMany.mockResolvedValue(routes);
  db.fuelTransaction.findMany.mockImplementation(async ({ where }) => (where.tripId
    ? rev.filter((t) => t.routeId === 'r1').map((t) => ({ tripId: t.tripId, litres: 800, totalAmount: 800 * 3000, currency: 'TZS', filledAt: t.date }))
    : [{ litres: 1000, pricePerLitre: 3200, currency: 'TZS', filledAt: new Date(2026, 11, 10) }, { litres: 3000, pricePerLitre: 3000, currency: 'TZS', filledAt: new Date(2026, 10, 20) }]));
  src.costs = rev.filter((t) => t.routeId === 'r1').flatMap((t) => [{ tripId: t.tripId, group: 'DRIVER', amount: 150000, currency: 'TZS', date: t.date }, { tripId: t.tripId, group: 'BORDER', amount: 50, currency: 'USD', date: t.date }]);
  // Journal: revenue every month, fuel with an April one-off, admin in 3 months.
  src.books = [];
  for (let m = 0; m < 11; m += 1) {
    src.books.push({ key: 'REVENUE', date: new Date(2026, m, 15).toISOString(), dr: 0, cr: 2000000 });
    src.books.push({ key: 'COST:FUEL', date: new Date(2026, m, 15).toISOString(), dr: m === 3 ? 9000000 : 2500000, cr: 0 });
  }
  src.books.push({ key: 'REVENUE', date: new Date(2025, 11, 15).toISOString(), dr: 0, cr: 2000000 });
  for (const m of [0, 1, 2]) src.books.push({ key: 'COST:ADMINISTRATION', date: new Date(2026, m, 5).toISOString(), dr: 100000, cr: 0 });
  src.books.push({ key: 'REVENUE', date: new Date(2026, 11, 2).toISOString(), dr: 0, cr: 999999 }); // inside the budget-year side of the window? no: after Nov
}

describe('baseline from FleetOps data', () => {
  it('builds route economics, fuel price, account history and data gaps', async () => {
    fixture();
    const b = await B.builderBaseline('c1', 2027, { now: NOW });
    expect(b.window.from).toBe(new Date(2025, 11, 1).toISOString());
    const lusaka = b.routes.find((r) => r.routeId === 'r1');
    expect(lusaka).toMatchObject({
      trips: 12, confidence: 'HIGH', rateBasis: 'PER_TON', tonnesPerTrip: 30, ratePerTonne: 50000, revenuePerTrip: 1500000,
      kmPerTrip: 2000, litresPerKm: 0.4, litresSource: 'FILLS', fuelCostPerTrip: 2400000, driverPerTrip: 150000, borderPerTrip: 125000,
    });
    expect(lusaka.avgTripsPerMonth).toBe(1.1); // 12 trips since Jan, 11 months
    const moshi = b.routes.find((r) => r.routeId === 'r2');
    expect(moshi).toMatchObject({ trips: 2, confidence: 'LOW', rateBasis: 'PER_TRIP', kmPerTrip: 600, litresSource: 'ROUTE_STANDARD', litresPerKm: 0.333 });
    expect(b.unroutedTrips).toBe(1);
    expect(b.fuelPrice).toMatchObject({ price: 3050, litres: 4000, ageDays: 6 });
    const fuel = b.accounts.find((a) => a.key === 'COST:FUEL');
    expect(fuel).toMatchObject({ monthsWithData: 11, unusual: [4], routeModelled: true, routeExplained: 28800000 });
    expect(fuel.routeShare).toBe(Math.round((28800000 / (10 * 2500000 + 9000000)) * 100));
    const admin = b.accounts.find((a) => a.key === 'COST:ADMINISTRATION');
    expect(admin).toMatchObject({ total: 300000, monthsWithData: 3 });
    expect(b.accounts.find((a) => a.key === 'REVENUE').months[11]).toBe(2000000); // Dec 2025
    expect(b.gaps.map((g) => g.code)).toEqual(expect.arrayContaining(['THIN_ROUTE', 'SHORT_HISTORY']));
    expect(b.gaps.map((g) => g.code)).not.toContain('NO_FUEL_PRICE');
  });

  it('says so when there are no routes or fuel', async () => {
    const b = await B.builderBaseline('c1', 2027, { now: NOW });
    expect(b.gaps.map((g) => g.code)).toEqual(expect.arrayContaining(['NO_ROUTES', 'NO_FUEL_PRICE']));
    const d = B.defaultDrivers(b);
    expect(d.routes).toEqual([]);
    expect(d.accounts.REVENUE.method).toBe('NONE');
  });
});

describe('drivers and calculation', () => {
  const baseline = () => ({
    accounts: [
      { key: 'REVENUE', total: 24000000, months: Array(12).fill(2000000), routeModelled: true, routeShare: 95 },
      { key: 'COST:FUEL', total: 34500000, months: [2500000, 2500000, 2500000, 9000000, 2500000, 2500000, 2500000, 2500000, 2500000, 2500000, 2500000, 2500000], routeModelled: true, routeShare: 60 },
      { key: 'COST:ADMINISTRATION', total: 300000, months: [100000, 100000, 100000, 0, 0, 0, 0, 0, 0, 0, 0, 0], routeModelled: false },
    ],
    routes: [], fuelPrice: { price: 3000 },
  });
  const drivers = (over = {}) => B.cleanDrivers({
    routes: [
      { routeId: 'r1', label: 'Dar – Lusaka', include: true, rateBasis: 'PER_TON', tonnesPerTrip: 30, ratePerTonne: 50000, revenuePerTrip: 0, loadedKm: 1900, emptyKm: 1900, litresPerKmLoaded: 0.45, litresPerKmEmpty: 0.3, driverPerTrip: 150000, borderPerTrip: 100000, loadingPerTrip: 0, tripsPerMonth: Array(12).fill(10) },
      { routeId: 'r2', label: 'Dar – Moshi', include: false, rateBasis: 'PER_TRIP', revenuePerTrip: 800000, tripsPerMonth: Array(12).fill(5) },
    ],
    fuel: { price: 3000, changes: [{ fromMonth: 4, pct: 8 }] },
    accounts: { REVENUE: { method: 'ROUTES' }, 'COST:FUEL': { method: 'ROUTES' }, 'COST:DRIVER': { method: 'ROUTES' }, 'COST:BORDER': { method: 'ROUTES' }, 'COST:ADMINISTRATION': { method: 'BASELINE', pct: 10 } },
    manual: { 'COST:WORKSHOP': Array(12).fill(500000) },
    exclusions: [],
    scenarios: { downside: { volumePct: -10, fuelPct: 10, ratePct: 0 }, upside: { volumePct: 10, fuelPct: -5, ratePct: 2 } },
    ...over,
  });

  it('applies fuel price changes from their month on', () => {
    expect(B.fuelPrices({ price: 3000, changes: [{ fromMonth: 4, pct: 8 }, { fromMonth: 10, pct: -5 }] }).map(Math.round)).toEqual([3000, 3000, 3000, 3240, 3240, 3240, 3240, 3240, 3240, 3078, 3078, 3078]);
  });

  it('refuses drivers that make no sense', () => {
    expect(() => B.cleanDrivers({ routes: [{ label: 'X', tripsPerMonth: [1, 2] }] })).toThrow(/12 months/);
    expect(() => B.cleanDrivers({ routes: [{ label: 'X', tripsPerMonth: Array(12).fill(-1) }] })).toThrow(/X: trips \(Jan\)/);
    expect(() => B.cleanDrivers({ fuel: { price: 3000, changes: [{ fromMonth: 13, pct: 5 }] } })).toThrow(/month from 1 to 12/);
    expect(() => B.cleanDrivers({ accounts: { AR: { method: 'BASELINE' } } })).toThrow(/cannot be budgeted/);
    expect(() => B.cleanDrivers({ accounts: { 'COST:ADMINISTRATION': { method: 'ROUTES' } } })).toThrow(/cannot be built from routes/);
    expect(() => B.cleanDrivers({ scenarios: { downside: { volumePct: -150 } } })).toThrow(/between -100% and 500%/);
  });

  it('calculates route, baseline and manual accounts with notes and scenarios', () => {
    const c = B.calculateBudget(baseline(), drivers());
    const by = Object.fromEntries(c.rows.map((r) => [r.key, r]));
    // Revenue: 10 trips × 30 t × 50,000 = 15,000,000 a month (Moshi left out).
    expect(by.REVENUE.months[0]).toBe(15000000);
    // Fuel: 10 × (1900×0.45 + 1900×0.3) = 14,250 L; × 3,000 in Jan, × 3,240 from April.
    expect(by['COST:FUEL'].months[0]).toBe(42750000);
    expect(by['COST:FUEL'].months[3]).toBe(46170000);
    expect(by['COST:DRIVER'].months[0]).toBe(1500000);
    expect(by['COST:ADMINISTRATION'].months.slice(0, 4)).toEqual([110000, 110000, 110000, 0]);
    expect(by['COST:WORKSHOP']).toMatchObject({ method: 'MANUAL', total: 6000000 });
    expect(c.trips[0]).toBe(10);
    expect(c.lines.find((l) => l.accountKey === 'COST:FUEL').note).toMatch(/fuel price/);
    expect(c.lines.find((l) => l.accountKey === 'COST:ADMINISTRATION').note).toBe('Last 12 months +10%');
    expect(c.warnings.map((w) => w.key)).toEqual(['COST:FUEL', 'COST:ADMINISTRATION']); // routes explain 60% of fuel; admin has 9 empty months
    // Downside: 9 trips, fuel 10% dearer; upside: 11 trips, rate +2%.
    expect(c.scenarios.downside.months[0].income).toBe(13500000);
    expect(by['COST:FUEL'].downside[0]).toBe(9 * 1425 * 3300);
    expect(c.scenarios.upside.months[0].income).toBe(11 * 30 * 50000 * 1.02);
    // Baseline and manual accounts do not move between scenarios.
    expect(by['COST:WORKSHOP'].downside).toEqual(by['COST:WORKSHOP'].months);
    expect(c.scenarios.base.total.net).toBe(Math.round((c.scenarios.base.total.income - c.scenarios.base.total.cost) * 100) / 100);
  });

  it('replaces an excluded one-off month with the typical month', () => {
    const d = drivers({ accounts: { 'COST:FUEL': { method: 'BASELINE', pct: 0 } }, manual: {}, exclusions: [{ key: 'COST:FUEL', month: 4, reason: 'Engine fire repair' }] });
    const c = B.calculateBudget(baseline(), d);
    expect(c.rows[0].months[3]).toBe(2500000);
    expect(c.lines.find((l) => l.month === 4).note).toMatch(/Apr replaced by the typical month: Engine fire repair/);
  });

  it('compares the result with a draft\'s current lines', () => {
    const c = B.calculateBudget(baseline(), drivers());
    const diff = B.diffAgainst(c.rows, [{ accountKey: 'COST:WORKSHOP', amount: 1000000 }, { accountKey: 'COST:WORKSHOP', amount: 1000000 }]);
    expect(diff.find((x) => x.key === 'COST:WORKSHOP')).toMatchObject({ current: 2000000, proposed: 6000000, change: 4000000 });
    expect(diff.find((x) => x.key === 'REVENUE').current).toBe(0);
  });
});

describe('applying to a draft', () => {
  const draft = (over = {}) => {
    db.budgets.set('d1', { id: 'd1', companyId: 'c1', fiscalYear: 2027, status: 'DRAFT', updatedAt: new Date('2026-01-01T00:00:00Z'), ...over });
    db.lines.push({ budgetId: 'd1', accountKey: 'COST:WORKSHOP', month: 1, amount: 777 }, { budgetId: 'd1', accountKey: 'REVENUE', month: 1, amount: 1 });
    return { ...db.budgets.get('d1'), lines: db.lines.filter((l) => l.budgetId === 'd1') };
  };
  const input = { routes: [], fuel: { price: 3000 }, accounts: { 'COST:ADMINISTRATION': { method: 'BASELINE', pct: 0 } }, manual: { REVENUE: Array(12).fill(1000) }, exclusions: [] };

  it('replaces only the chosen accounts, keeps the rest and keeps the drivers', async () => {
    fixture();
    const out = await B.applyBuild(draft(), { drivers: input, accounts: ['REVENUE'] }, { id: 'u1' }, { now: NOW });
    expect(out.applied).toEqual(['REVENUE']);
    const kept = db.lines.filter((l) => l.budgetId === 'd1');
    expect(kept.filter((l) => l.accountKey === 'COST:WORKSHOP')).toEqual([expect.objectContaining({ amount: 777 })]);
    expect(kept.filter((l) => l.accountKey === 'REVENUE')).toHaveLength(12);
    expect(kept.find((l) => l.accountKey === 'REVENUE').note).toBe('Entered by hand');
    expect(kept.some((l) => l.accountKey === 'COST:ADMINISTRATION')).toBe(false);
    expect(db.budgets.get('d1')).toMatchObject({ builtById: 'u1', builderInputs: expect.objectContaining({ manual: { REVENUE: Array(12).fill(1000) } }) });
  });

  it('refuses a non-draft, an unknown account and a stale save', async () => {
    fixture();
    await expect(B.applyBuild({ ...draft(), status: 'APPROVED' }, { drivers: input }, { id: 'u1' }, { now: NOW })).rejects.toMatchObject({ statusCode: 409 });
    await expect(B.applyBuild(draft(), { drivers: input, accounts: ['COST:FUEL'] }, { id: 'u1' }, { now: NOW })).rejects.toMatchObject({ statusCode: 400 });
    await expect(B.applyBuild(draft(), { drivers: input, baseUpdatedAt: '2025-06-01T00:00:00Z' }, { id: 'u1' }, { now: NOW })).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/Someone else saved/) });
  });
});

describe('builder endpoints', () => {
  const call = async (handler, req) => {
    const res = { status: vi.fn(() => res), json: vi.fn() };
    const next = vi.fn();
    await handler({ user: { id: 'u1', role: 'FINANCE_OFFICER', companyId: 'c1' }, actingCompanyId: null, query: {}, params: {}, body: {}, ip: '::1', ...req }, res, next);
    return { err: next.mock.calls[0]?.[0], data: res.json.mock.calls[0]?.[0]?.data };
  };

  it('starts from saved drivers when the draft has them, else from the data', async () => {
    fixture();
    const fresh = await call(ctrl.builderStart, { query: { year: '2027' } });
    expect(fresh.err).toBeUndefined();
    expect(fresh.data.savedDrivers).toBe(false);
    expect(fresh.data.drivers.routes.map((r) => [r.routeId, r.include])).toEqual([['r1', true], ['r2', false]]);
    db.budgets.set('d9', { id: 'd9', companyId: 'c1', fiscalYear: 2027, status: 'DRAFT', builderInputs: { routes: [], fuel: { price: 1 } }, builtAt: new Date() });
    const saved = await call(ctrl.builderStart, { query: { budgetId: 'd9' } });
    expect(saved.data).toMatchObject({ savedDrivers: true, drivers: { fuel: { price: 1 } } });
  });

  it('hides another company and checks the year', async () => {
    db.budgets.set('x1', { id: 'x1', companyId: 'c2', fiscalYear: 2027, status: 'DRAFT' });
    expect((await call(ctrl.builderStart, { query: { budgetId: 'x1' } })).err.statusCode).toBe(404);
    expect((await call(ctrl.builderStart, { query: { year: 'soon' } })).err.statusCode).toBe(400);
    expect((await call(ctrl.builderApply, { params: { id: 'x1' }, body: { drivers: {} } })).err.statusCode).toBe(404);
  });

  it('calculates against the draft from validated drivers only', async () => {
    fixture();
    db.budgets.set('d2', { id: 'd2', companyId: 'c1', fiscalYear: 2027, status: 'DRAFT' });
    db.lines.push({ budgetId: 'd2', accountKey: 'REVENUE', month: 1, amount: 100 });
    const ok = await call(ctrl.builderCalculate, { body: { budgetId: 'd2', drivers: { manual: { REVENUE: Array(12).fill(10) } } } });
    expect(ok.data.diff).toEqual([expect.objectContaining({ key: 'REVENUE', current: 100, proposed: 120 })]);
    expect((await call(ctrl.builderCalculate, { body: { budgetId: 'd2', drivers: { manual: { REVENUE: [1] } } } })).err.statusCode).toBe(400);
  });
});
