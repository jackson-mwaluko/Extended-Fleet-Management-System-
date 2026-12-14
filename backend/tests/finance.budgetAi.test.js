import { beforeEach, describe, expect, it, vi } from 'vitest';

// Budget Builder AI proposals: Claude proposes driver operations, FleetOps
// validates them, recalculates and previews; nothing is saved here.
vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));

const AI = await import('../src/services/finance/budgetAi.service.js');
const B = await import('../src/services/finance/budgetBuilder.service.js');

const flat = (v) => Array(12).fill(v);
const account = (key, label, type, months, extra = {}) => ({
  key, label, type, group: 'x', months, total: months.reduce((s, x) => s + x, 0),
  monthsWithData: months.filter((x) => x !== 0).length, unusual: [], routeModelled: false, routeExplained: null, routeShare: null, ...extra,
});
const baseline = {
  year: 2027, currency: 'TZS',
  window: { from: '2025-12-01T00:00:00.000Z', to: '2026-11-30T23:59:59.999Z' },
  accounts: [
    account('REVENUE', 'Revenue', 'INCOME', flat(15_000_000), { routeModelled: true, routeShare: 100 }),
    account('COST:FUEL', 'Fuel', 'EXPENSE', flat(4_000_000), { routeModelled: true, routeShare: 100 }),
    account('COST:WORKSHOP', 'Workshop', 'EXPENSE', [100, 100, 100, 1000, 100, 100, 100, 100, 100, 100, 100, 100]),
    account('PAYROLL_EXPENSE', 'Payroll', 'EXPENSE', flat(2_000_000)),
  ],
  routes: [
    { routeId: 'r1', label: 'Dar – Lusaka', trips: 120, months: flat(10), avgTripsPerMonth: 10, confidence: 'HIGH' },
    { routeId: 'r2', label: 'Dar – Moshi', trips: 2, months: [0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0], avgTripsPerMonth: 0.3, confidence: 'LOW' },
  ],
  fuelPrice: { price: 3000, ageDays: 5 },
  gaps: [{ code: 'THIN_ROUTE', routeId: 'r2', message: 'Dar – Moshi: only 2 trips' }],
};
const route = (id, label, include, trips) => ({
  routeId: id, label, include, rateBasis: 'PER_TRIP', tonnesPerTrip: 0, ratePerTonne: 0, revenuePerTrip: 1_500_000,
  loadedKm: 2000, emptyKm: 0, litresPerKmLoaded: 0.5, litresPerKmEmpty: 0, driverPerTrip: 100_000, borderPerTrip: 0, loadingPerTrip: 0,
  tripsPerMonth: flat(trips),
});
const drivers = () => B.cleanDrivers({
  routes: [route('r1', 'Dar – Lusaka', true, 10), route('r2', 'Dar – Moshi', false, 0)],
  fuel: { price: 3000, changes: [] },
  accounts: { REVENUE: { method: 'ROUTES', pct: 0 }, 'COST:FUEL': { method: 'ROUTES', pct: 0 }, 'COST:DRIVER': { method: 'ROUTES', pct: 0 }, 'COST:WORKSHOP': { method: 'BASELINE', pct: 0 }, PAYROLL_EXPENSE: { method: 'NONE', pct: 0 } },
  manual: {}, exclusions: [],
  scenarios: { downside: { volumePct: -10, fuelPct: 10, ratePct: 0 }, upside: { volumePct: 10, fuelPct: -5, ratePct: 0 } },
});
const op = (o) => ({ routeId: '', account: '', fromMonth: 0, toMonth: 0, pct: 0, value: 0, target: 'NONE', reason: '', ...o });

describe('applyOperations', () => {
  it('applies "diesel up 8% from April, May volumes down 10%"', () => {
    const { drivers: d, results } = AI.applyOperations(drivers(), [
      op({ type: 'FUEL_PRICE_CHANGE', fromMonth: 4, pct: 8 }),
      op({ type: 'ROUTE_VOLUME', fromMonth: 5, toMonth: 5, pct: -10 }),
    ]);
    expect(results.map((r) => r.ok)).toEqual([true, true]);
    expect(results[0].description).toBe('Fuel price +8% from Apr');
    expect(results[1].description).toBe('Trips -10% in May on every included route');
    expect(d.fuel.changes).toEqual([{ fromMonth: 4, pct: 8 }]);
    expect(d.routes[0].tripsPerMonth).toEqual([10, 10, 10, 10, 9, 10, 10, 10, 10, 10, 10, 10]);
    expect(d.routes[1].tripsPerMonth).toEqual(flat(0)); // excluded route untouched
  });

  it('rejects what does not fit, with the reason, and keeps the rest', () => {
    const { drivers: d, results } = AI.applyOperations(drivers(), [
      op({ type: 'ROUTE_VOLUME', routeId: 'nope', fromMonth: 1, pct: 5 }),
      op({ type: 'ACCOUNT_CHANGE', account: 'REVENUE', pct: 5 }),
      op({ type: 'FUEL_PRICE_CHANGE', fromMonth: 13, pct: 5 }),
      op({ type: 'ROUTE_RATE', pct: 900 }),
      op({ type: 'DELETE_BUDGET' }),
      op({ type: 'ROUTE_TRIPS', fromMonth: 1, value: 5 }),
      op({ type: 'ACCOUNT_CHANGE', account: 'COST:WORKSHOP', pct: 5 }),
    ]);
    expect(results.map((r) => r.ok)).toEqual([false, false, false, false, false, false, true]);
    expect(results[0].error).toMatch(/not in the builder/);
    expect(results[1].error).toMatch(/built from routes/);
    expect(results[3].error).toMatch(/between -100% and 500%/);
    expect(results[5].error).toMatch(/needs one route/);
    expect(d.accounts['COST:WORKSHOP']).toEqual({ method: 'BASELINE', pct: 5 });
    expect(d.routes[0].tripsPerMonth).toEqual(flat(10));
  });

  it('covers rates, costs, routes, accounts left out, one-off months and scenarios', () => {
    const { drivers: d, results } = AI.applyOperations(drivers(), [
      op({ type: 'ROUTE_RATE', routeId: 'r1', pct: 5 }),
      op({ type: 'ROUTE_COST', target: 'DRIVER', pct: 10 }),
      op({ type: 'ROUTE_INCLUDE', routeId: 'r2', value: 1 }),
      op({ type: 'ROUTE_TRIPS', routeId: 'r2', fromMonth: 7, value: 4 }),
      op({ type: 'ACCOUNT_CHANGE', account: 'PAYROLL_EXPENSE', pct: 6 }),
      op({ type: 'EXCLUDE_MONTH', account: 'COST:WORKSHOP', fromMonth: 4, reason: 'Engine overhaul' }),
      op({ type: 'SCENARIO', target: 'DOWNSIDE_FUEL', pct: 15 }),
      op({ type: 'FUEL_PRICE_SET', value: 3100 }),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(d.routes[0].revenuePerTrip).toBe(1_575_000);
    expect(d.routes[0].driverPerTrip).toBe(110_000);
    expect(d.routes[1].include).toBe(true);
    expect(d.routes[1].tripsPerMonth).toEqual([0, 0, 0, 0, 0, 0, 4, 4, 4, 4, 4, 4]);
    expect(d.accounts.PAYROLL_EXPENSE).toEqual({ method: 'BASELINE', pct: 6 });
    expect(results[4].description).toMatch(/was left out/);
    expect(d.exclusions).toEqual([{ key: 'COST:WORKSHOP', month: 4, reason: 'Engine overhaul' }]);
    expect(d.scenarios.downside.fuelPct).toBe(15);
    expect(d.fuel.price).toBe(3100);
  });

  it('does not change the drivers it was given', () => {
    const d0 = drivers();
    AI.applyOperations(d0, [op({ type: 'ROUTE_VOLUME', fromMonth: 1, pct: 50 })]);
    expect(d0.routes[0].tripsPerMonth).toEqual(flat(10));
  });
});

describe('previewOperations', () => {
  it('shows only the accounts that change, month by month, and scenario totals', () => {
    const p = AI.previewOperations(baseline, drivers(), [op({ type: 'FUEL_PRICE_CHANGE', fromMonth: 4, pct: 10 })]);
    expect(p.accounts.map((a) => a.key)).toEqual(['COST:FUEL']);
    const fuel = p.accounts[0];
    // 10 trips × 2000 km × 0.5 L/km × 3000 = 30m a month; +10% from April.
    expect(fuel.before[0]).toBe(30_000_000);
    expect(fuel.after[2]).toBe(30_000_000);
    expect(fuel.after[3]).toBe(33_000_000);
    expect(fuel.change).toBe(27_000_000);
    expect(p.scenarios.base.after.cost - p.scenarios.base.before.cost).toBe(27_000_000);
  });
});

describe('aiContext', () => {
  it('sends aggregates and drivers, with methods and draft totals', () => {
    const d = drivers();
    const ctx = AI.aiContext(baseline, d, B.calculateBudget(baseline, d));
    expect(ctx.currency).toBe('TZS');
    expect(ctx.routes.map((r) => [r.routeId, r.include, r.baseline.confidence])).toEqual([['r1', true, 'HIGH'], ['r2', false, 'LOW']]);
    expect(ctx.accounts.find((a) => a.key === 'COST:WORKSHOP')).toMatchObject({ method: 'BASELINE', baselineTotal: 2100 });
    expect(ctx.accounts.find((a) => a.key === 'PAYROLL_EXPENSE')).toMatchObject({ method: 'NONE', draftTotal: 0 });
    expect(ctx.gaps[0].code).toBe('THIN_ROUTE');
    expect(JSON.stringify(ctx)).not.toMatch(/tripId|employee|bank/i);
  });
});

describe('proposeChanges', () => {
  const answer = (data, extra = {}) => ({ stop_reason: 'end_turn', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(data) }], ...extra });
  let create;
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    create = vi.fn();
    AI.setAiClient({ beta: { messages: { create } } });
  });

  it('is off without a key', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(AI.aiEnabled()).toBe(false);
    await expect(AI.proposeChanges(baseline, drivers(), 'Diesel up 8%')).rejects.toMatchObject({ statusCode: 503 });
    expect(create).not.toHaveBeenCalled();
  });

  it('asks Claude with the schema, then validates and previews the answer', async () => {
    create.mockResolvedValue(answer({
      summary: 'Diesel +8% from April and May trips -10%.',
      operations: [op({ type: 'FUEL_PRICE_CHANGE', fromMonth: 4, pct: 8, reason: 'User request' }), op({ type: 'ROUTE_VOLUME', routeId: 'ghost', fromMonth: 5, toMonth: 5, pct: -10 })],
      assumptionsNote: 'Diesel up 8% from April (Finance request).',
      questions: [],
      varianceNotes: [{ account: 'COST:FUEL', note: 'Higher diesel price' }, { account: 'MADE_UP', note: 'x' }],
    }));
    const out = await AI.proposeChanges(baseline, drivers(), 'Diesel up 8% from April, reduce May volumes by 10%');
    const req = create.mock.calls[0][0];
    expect(req.model).toBe('claude-opus-5-5');
    expect(req.output_config.format).toEqual({ type: 'json_schema', schema: AI.PROPOSAL_SCHEMA });
    expect(req.fallbacks).toBe('default');
    expect(req.messages[0].content).toMatch(/<request>\nDiesel up 8% from April/);
    expect(out.results.map((r) => r.ok)).toEqual([true, false]);
    expect(out.drivers.fuel.changes).toEqual([{ fromMonth: 4, pct: 8 }]);
    expect(out.accounts.map((a) => a.key)).toEqual(['COST:FUEL']);
    expect(out.varianceNotes).toEqual([{ account: 'COST:FUEL', note: 'Higher diesel price', label: 'Fuel' }]);
    expect(out.assumptionsNote).toMatch(/Diesel up 8%/);
  });

  it('uses the Finance model chosen in the AI settings; Haiku goes without the fallback', async () => {
    create.mockResolvedValue(answer({ summary: 's', operations: [], assumptionsNote: '', questions: [], varianceNotes: [] }));
    await AI.proposeChanges(baseline, drivers(), 'x', { model: 'claude-haiku-5-5' });
    expect(create.mock.calls[0][0].model).toBe('claude-haiku-5-5');
    expect(create.mock.calls[0][0]).not.toHaveProperty('fallbacks');
  });

  it('turns refusals, cut-off and unreadable answers into clear errors', async () => {
    create.mockResolvedValueOnce(answer({}, { stop_reason: 'refusal' }));
    await expect(AI.proposeChanges(baseline, drivers(), 'x')).rejects.toMatchObject({ statusCode: 422 });
    create.mockResolvedValueOnce(answer({}, { stop_reason: 'max_tokens' }));
    await expect(AI.proposeChanges(baseline, drivers(), 'x')).rejects.toMatchObject({ statusCode: 502 });
    create.mockResolvedValueOnce({ ...answer({}), content: [{ type: 'text', text: 'not json' }] });
    await expect(AI.proposeChanges(baseline, drivers(), 'x')).rejects.toMatchObject({ statusCode: 502 });
  });

  it('rejects an empty or very long request before calling Claude', async () => {
    await expect(AI.proposeChanges(baseline, drivers(), '  ')).rejects.toMatchObject({ statusCode: 400 });
    await expect(AI.proposeChanges(baseline, drivers(), 'x'.repeat(1001))).rejects.toMatchObject({ statusCode: 400 });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('builder note', () => {
  it('keeps the note with the drivers and adds it to the assumptions once', () => {
    expect(B.cleanDrivers({ ...drivers(), notes: 'Diesel +8% from April' }).notes).toBe('Diesel +8% from April');
    expect(B.withBuilderNote(null, 'Diesel +8%')).toBe('Diesel +8%');
    expect(B.withBuilderNote('Volumes flat.', 'Diesel +8%')).toBe('Volumes flat.\n\nDiesel +8%');
    expect(B.withBuilderNote('Volumes flat.\n\nDiesel +8%', 'Diesel +8%')).toBe('Volumes flat.\n\nDiesel +8%');
    expect(B.withBuilderNote('Volumes flat.', '')).toBe('Volumes flat.');
  });
});
