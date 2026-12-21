import Decimal from 'decimal.js';
import ApiError from './ApiError.js';
import { computeRevenue, money2 } from '../services/fleet/cargoMoney.js';

// Currencies offered in forms and accepted in imports. Any other 3-letter
// ISO code is still accepted; this list only drives the dropdowns.
export const REVENUE_CURRENCIES = ['USD', 'TZS', 'KES', 'UGX', 'RWF', 'BIF', 'CDF', 'ZMW', 'MWK', 'MZN', 'ZAR', 'EUR', 'GBP'];

/** "usd" → "USD"; blank → fallback; anything that is not a 3-letter code → 400. */
export function normalizeCurrency(value, fallback = null) {
  const raw = String(value ?? '').trim().toUpperCase();
  if (!raw) return fallback;
  // Common ways people type the two main currencies in spreadsheets.
  const aliases = { $: 'USD', US$: 'USD', 'USD$': 'USD', DOLLAR: 'USD', DOLLARS: 'USD', TSH: 'TZS', TSHS: 'TZS', 'TSH.': 'TZS', SHILLING: 'TZS', SHILLINGS: 'TZS' };
  const v = aliases[raw] || raw;
  if (!/^[A-Z]{3}$/.test(v)) throw ApiError.badRequest(`Currency "${value}" must be a 3-letter code such as USD or TZS`);
  return v;
}

/**
 * Revenue for a rate and quantity, or null when there is no rate. A missing
 * rate must never be stored as 0 — that would hide unpriced trips.
 */
export function revenueOrNull({ rate, quantity, rateBasis, containerSize, minimum = null }) {
  if (rate == null || rate === '') return null;
  try {
    return computeRevenue({ rate, quantity, rateBasis, containerSize, minimum });
  } catch {
    return null;
  }
}

/**
 * Expected (at loading) vs actual (at offload) revenue for one delivery.
 * Returns the fields stored on the OffloadingRecord.
 */
export function revenueVariance({ expectedRevenue, actualRevenue, loadedTonnage, deliveredTonnage, rateChanged = false }) {
  if (actualRevenue == null) {
    return { expectedRevenue: expectedRevenue ?? null, revenueVariance: null, revenueVariancePercent: null, revenueVarianceReason: 'NO_RATE' };
  }
  if (expectedRevenue == null) {
    return { expectedRevenue: null, revenueVariance: null, revenueVariancePercent: null, revenueVarianceReason: 'NO_EXPECTED' };
  }
  const expected = new Decimal(expectedRevenue);
  const diff = money2(new Decimal(actualRevenue).minus(expected));
  const percent = expected.gt(0) ? diff.div(expected).times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP) : null;
  let reason = 'OTHER';
  if (diff.abs().lt(0.01)) reason = 'MATCH';
  else if (rateChanged) reason = 'RATE_CHANGE';
  else if (loadedTonnage != null && deliveredTonnage != null && Number(deliveredTonnage) < Number(loadedTonnage)) reason = 'TONNAGE_SHORTAGE';
  else if (loadedTonnage != null && deliveredTonnage != null && Number(deliveredTonnage) > Number(loadedTonnage)) reason = 'TONNAGE_OVER';
  return {
    expectedRevenue: money2(expected).toNumber(),
    revenueVariance: diff.toNumber(),
    revenueVariancePercent: percent == null ? null : percent.toNumber(),
    revenueVarianceReason: reason,
  };
}

export default { REVENUE_CURRENCIES, normalizeCurrency, revenueOrNull, revenueVariance };
