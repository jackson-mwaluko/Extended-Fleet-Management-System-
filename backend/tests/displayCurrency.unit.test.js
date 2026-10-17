import { describe, it, expect, vi } from 'vitest';
import {
  convertAmount, isRateCurrent, currencyRateExpired, canChooseCurrencyFrom, displayCacheKey,
} from '../src/utils/displayCurrency.js';
import { mapDriverCargoRegisterRow } from '../src/services/fleet/driverCargoRegister.service.js';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetPermissionsForUser: vi.fn(async () => []) }));

const usd = { currency: 'USD', rate: 2500 };
const tzs = { currency: 'TZS', rate: 2500 };

describe('convertAmount', () => {
  it('leaves figures untouched without a display currency', () => {
    expect(convertAmount(100, 'USD', null)).toBe(100);
  });
  it('converts USD to TZS and back with the user rate', () => {
    expect(convertAmount(3776, 'USD', tzs)).toBe(9440000);
    expect(convertAmount(9440000, 'TZS', usd)).toBe(3776);
    expect(convertAmount(50, 'usd', usd)).toBe(50);
  });
  it('refuses to guess other currencies', () => {
    expect(convertAmount(10, 'KES', usd)).toBeNull();
    expect(convertAmount(null, 'USD', usd)).toBeNull();
  });
});

describe('daily exchange rate', () => {
  it('is current only on the same Tanzanian calendar day', () => {
    const now = new Date('2026-10-17T10:00:00Z'); // 13:00 EAT
    expect(isRateCurrent(new Date('2026-10-17T05:00:00Z'), now)).toBe(true);
    expect(isRateCurrent(new Date('2026-10-16T21:30:00Z'), now)).toBe(true); // 00:30 EAT on the 17th
    expect(isRateCurrent(new Date('2026-10-16T21:00:00Z'), now)).toBe(true); // exactly midnight EAT
    expect(isRateCurrent(new Date('2026-10-16T20:59:00Z'), now)).toBe(false); // 23:59 EAT on the 16th
    expect(isRateCurrent(null, now)).toBe(false);
  });
  it('only expires a chosen currency', () => {
    const now = new Date('2026-10-17T10:00:00Z');
    expect(currencyRateExpired({ displayCurrency: null }, now)).toBe(false);
    expect(currencyRateExpired({ displayCurrency: 'TZS', usdTzsRateUpdatedAt: new Date('2026-10-16T08:00:00Z') }, now)).toBe(true);
    expect(currencyRateExpired({ displayCurrency: 'TZS', usdTzsRateUpdatedAt: new Date('2026-10-17T08:00:00Z') }, now)).toBe(false);
  });
  it('keys caches by currency, rate and day', () => {
    expect(displayCacheKey(null)).toBe('native');
    // Keyed by the whole rate table, so a company or personal rate change never reuses a cached figure.
    expect(displayCacheKey(tzs)).toMatch(/^TZS@USD2500@\d{4}-\d{2}-\d{2}$/);
    expect(displayCacheKey({ currency: 'TZS', toTzs: { TZS: 1, USD: 2600 } })).toMatch(/^TZS@TZS1,USD2600@\d{4}-\d{2}-\d{2}$/);
  });
});

describe('who can choose the currency', () => {
  it('allows leadership, finance and offloading officers', () => {
    for (const role of ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER', 'FINANCE_MANAGER']) {
      expect(canChooseCurrencyFrom({ role })).toBe(true);
    }
    expect(canChooseCurrencyFrom({ role: 'EMPLOYEE' }, ['fleet.cargo.offloading.all'])).toBe(true);
    expect(canChooseCurrencyFrom({ role: 'TRANSPORT_COORDINATOR' }, ['fleet.offloading.record'])).toBe(true);
  });
  it('refuses everyone else, including drivers', () => {
    expect(canChooseCurrencyFrom({ role: 'EMPLOYEE' }, ['fleet.trip.view'])).toBe(false);
    expect(canChooseCurrencyFrom({ role: 'DRIVER' }, ['fleet.offloading.record'])).toBe(false);
    expect(canChooseCurrencyFrom(null)).toBe(false);
  });
});

describe('driver cargo register in the display currency', () => {
  const maps = { vehicleById: new Map(), trailerById: new Map(), driverById: new Map(), clientById: new Map(), cargoTypeById: new Map() };
  const trip = { id: 't1', currency: 'USD', rate: 118, actualRevenue: 3776, offloadingRecords: [{ actualRevenue: 3776, offloadedTonnes: 32 }] };
  it('converts rate and revenue', () => {
    const row = mapDriverCargoRegisterRow(trip, maps, 'offloading', tzs);
    expect(row).toMatchObject({ currency: 'TZS', rate: 295000, revenue: 9440000 });
  });
  it('keeps recorded figures without a choice', () => {
    const row = mapDriverCargoRegisterRow(trip, maps, 'offloading');
    expect(row).toMatchObject({ currency: 'USD', rate: 118, revenue: 3776 });
  });
});
