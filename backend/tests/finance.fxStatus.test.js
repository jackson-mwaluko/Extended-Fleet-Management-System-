import { describe, expect, it, vi } from 'vitest';

const group = (rows) => vi.fn(async () => rows);
const db = vi.hoisted(() => ({}));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/services/finance/guards.js', async (orig) => ({ ...(await orig()), financeScope: vi.fn(async () => ({ companyId: 'c1' })) }));
vi.mock('../src/services/finance/ledger.service.js', () => ({ getFinanceSettings: vi.fn(async () => ({ reportingCurrency: 'TZS' })), settingsKey: () => 'k' }));
vi.mock('../src/utils/displayCurrency.js', () => ({
  companyRatesToTzs: vi.fn(async () => ({ toTzs: { USD: 2560 }, meta: { USD: { effectiveFrom: new Date('2026-11-01'), groupWide: false } } })),
}));

Object.assign(db, {
  tripExpense: { groupBy: group([{ currency: 'TZS', _count: { _all: 10 } }, { currency: 'ZMW', _count: { _all: 2 } }]) },
  fuelTransaction: { groupBy: group([{ currency: 'TZS', _count: { _all: 5 } }, { currency: 'zmw', _count: { _all: 1 } }]) },
  fine: { groupBy: group([]) },
  fleetEarning: { groupBy: group([]) },
  tripBilling: { groupBy: group([{ currency: 'USD', _count: { _all: 3 } }]) },
  trip: { groupBy: group([]) },
  finInvoice: { groupBy: group([]) },
  finSupplierBill: { groupBy: vi.fn(async () => { throw new Error('no table'); }) },
  finExpense: { groupBy: group([]) },
  finAccount: { groupBy: group([]) },
});

const { fxStatus } = await import('../src/controllers/finance/adminController.js');

const run = async (query = {}) => {
  let body;
  const res = { json: (b) => { body = b; return res; } };
  await new Promise((resolve, reject) => { fxStatus({ query, user: { companyId: 'c1' } }, res, (e) => (e ? reject(e) : resolve())); setTimeout(resolve, 20); });
  return body.data;
};

describe('exchange rate status for Finance', () => {
  it('lists the currencies in use, the rates on file and the ones with no rate', async () => {
    const d = await run();
    expect(d.reportingCurrency).toBe('TZS');
    expect(d.rates).toEqual([expect.objectContaining({ currency: 'USD', tzsPerUnit: 2560 })]);
    expect(d.inUse.find((u) => u.currency === 'ZMW')).toEqual({ currency: 'ZMW', records: 3, where: ['Trip expenses', 'Fuel'], convertible: false });
    expect(d.inUse.find((u) => u.currency === 'USD').convertible).toBe(true);
    expect(d.missing).toEqual(['ZMW']);
  });

  it('checks against the currency the page is shown in', async () => {
    const d = await run({ currency: 'USD' });
    expect(d.missing).toEqual(['ZMW']); // TZS converts to USD through the USD rate
    expect(d.reportingHasRate).toBe(true);
  });
});
