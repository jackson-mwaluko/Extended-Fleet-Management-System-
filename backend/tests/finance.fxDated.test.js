import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rows: [], created: null }));
vi.mock('../src/config/prisma.js', () => ({
  default: {
    companyFxRate: {
      findMany: vi.fn(async ({ where }) => db.rows.filter((r) => (where.companyId === null ? r.companyId == null : r.companyId === where.companyId))
        .sort((a, b) => b.effectiveFrom - a.effectiveFrom)),
      create: vi.fn(async ({ data }) => { db.created = data; return { id: 'x1', ...data }; }),
    },
  },
}));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetPermissionsForUser: vi.fn(async () => []) }));
vi.mock('../src/services/moduleVisibility.service.js', () => ({ getModuleVisibility: vi.fn(async () => ({})) }));

const { makeConverter, convertedSum } = await import('../src/services/finance/money.js');
const { companyRatesToTzs } = await import('../src/utils/displayCurrency.js');
const { createFxRate } = await import('../src/controllers/currencyPreferenceController.js');

const rate = (currency, value, day, companyId = 'c1') => ({ companyId, baseCurrency: currency, quoteCurrency: 'TZS', rate: value, effectiveFrom: new Date(`${day}T00:00:00Z`), createdById: 'u1' });

describe('converting each amount at the rate of its own date', () => {
  const history = { ZMW: [{ at: Date.parse('2026-11-01'), rate: 100 }, { at: Date.parse('2026-10-01'), rate: 90 }], USD: [{ at: Date.parse('2026-10-01'), rate: 2500 }] };
  const convert = makeConverter('TZS', { ZMW: 100, USD: 2500 }, history);

  it('uses the rate in force on the day, the latest without a date, the earliest for older amounts', () => {
    expect(convert(10, 'ZMW', '2026-11-15')).toBe(1000);
    expect(convert(10, 'ZMW', '2026-10-20')).toBe(900);
    expect(convert(10, 'ZMW')).toBe(1000);
    expect(convert(10, 'ZMW', '2026-01-05')).toBe(900); // before any rate: the earliest one
    expect(convert(10, 'KES', '2026-11-15')).toBeNull();
  });

  it('converts between two foreign currencies through TZS, both at that date', () => {
    const toUsd = makeConverter('USD', { ZMW: 100, USD: 2500 }, history);
    expect(toUsd(250, 'ZMW', '2026-10-20')).toBe(9); // 250 × 90 / 2500
  });

  it('sums lines at their own dates and reports what cannot convert', () => {
    const out = convertedSum([{ amount: 10, currency: 'ZMW', date: '2026-10-05' }, { amount: 10, currency: 'ZMW', date: '2026-11-05' }, { amount: 5, currency: 'KES', date: '2026-11-05' }], convert);
    expect(out.total).toBe(1900);
    expect(out.unconverted).toEqual({ KES: 5 });
  });
});

describe('rates on file', () => {
  it("keeps every rate per currency, newest first, a company's own over group-wide", async () => {
    db.rows = [rate('ZMW', 90, '2026-10-01'), rate('ZMW', 100, '2026-11-01'), rate('ZMW', 50, '2026-11-10', null), rate('USD', 2500, '2026-09-01', null)];
    const r = await companyRatesToTzs('c1');
    expect(r.toTzs).toMatchObject({ ZMW: 100, USD: 2500 });
    expect(r.history.ZMW.map((h) => h.rate)).toEqual([100, 90]);
    expect(r.history.USD.map((h) => h.rate)).toEqual([2500]);
  });
});

describe('Finance entering a rate', () => {
  const run = async (body, role = 'FINANCE_MANAGER') => {
    db.created = null;
    let status; let payload; let error;
    const res = { status: (s) => { status = s; return res; }, json: (b) => { payload = b; return res; } };
    await new Promise((resolve) => { createFxRate({ body, user: { id: 'u1', role, companyId: 'c1' }, ip: '::1' }, res, (e) => { error = e; resolve(); }); setTimeout(resolve, 30); });
    return { status, payload, error };
  };

  it('stores a ZMW rate quoted in USD as TZS, through the USD rate of that day', async () => {
    db.rows = [rate('USD', 2400, '2026-10-01'), rate('USD', 2600, '2026-11-01')];
    const { status } = await run({ currency: 'ZMW', quoteCurrency: 'USD', rate: 0.04, effectiveFrom: '2026-10-15' });
    expect(status).toBe(201);
    expect(db.created).toMatchObject({ baseCurrency: 'ZMW', quoteCurrency: 'TZS', rate: 96, companyId: 'c1' });
    expect(db.created.effectiveFrom.toISOString().slice(0, 10)).toBe('2026-10-15');
    expect(db.created.note).toBe('Entered as 1 ZMW = 0.04 USD');
  });

  it('needs a rate for the currency it is quoted in', async () => {
    db.rows = [];
    const { error } = await run({ currency: 'ZMW', quoteCurrency: 'USD', rate: 0.04 });
    expect(error.message).toMatch(/Set a USD rate first/);
    expect(db.created).toBeNull();
  });

  it('refuses a future date and other roles', async () => {
    expect((await run({ currency: 'ZMW', rate: 96, effectiveFrom: '2099-01-01' })).error.message).toMatch(/future/);
    expect((await run({ currency: 'ZMW', rate: 96 }, 'TRANSPORT_COORDINATOR')).error.message).toMatch(/Only Finance/);
  });
});
