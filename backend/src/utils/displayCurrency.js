import prisma from '../config/prisma.js';
import { fleetPermissionsForUser } from './fleetAccess.js';

// Revenue can be viewed in either currency; the user's own exchange rate
// (TZS per 1 USD) converts between them. Amounts in any other currency are
// left out of converted totals rather than guessed.
export const DISPLAY_CURRENCIES = ['USD', 'TZS'];
export const RATE_MIN = 100;
export const RATE_MAX = 100000;

const REVENUE_VIEWER_ROLES = new Set(['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER', 'FINANCE_MANAGER']);
const OFFLOADING_PERMISSIONS = ['fleet.cargo.offloading.all', 'fleet.cargo.offload', 'fleet.offloading.record'];

/** Leadership/finance roles and anyone who records offloading may choose a revenue currency. */
export function canChooseCurrencyFrom(user, fleetPermissions = []) {
  if (!user || user.role === 'DRIVER') return false; // drivers record offloads but never see revenue
  if (REVENUE_VIEWER_ROLES.has(user.role)) return true;
  return OFFLOADING_PERMISSIONS.some((key) => fleetPermissions.includes(key));
}

export async function canChooseCurrency(user) {
  if (!user || user.role === 'DRIVER') return false;
  if (REVENUE_VIEWER_ROLES.has(user.role)) return true;
  return canChooseCurrencyFrom(user, await fleetPermissionsForUser(user));
}

// Exchange rates move daily, so a rate is only good for the Tanzanian
// calendar day it was entered on (EAT, UTC+3, no daylight saving).
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const eatDay = (d) => new Date(new Date(d).getTime() + EAT_OFFSET_MS).toISOString().slice(0, 10);
export const isRateCurrent = (updatedAt, now = new Date()) => !!updatedAt && eatDay(updatedAt) === eatDay(now);

/** A chosen currency whose rate was entered before today needs today's rate before figures convert again. */
export function currencyRateExpired(row, now = new Date()) {
  return !!row?.displayCurrency && !isRateCurrent(row.usdTzsRateUpdatedAt, now);
}

/** The user's chosen display currency with today's rate, or null to keep figures in their recorded currency. */
export async function displayCurrencyFor(user) {
  if (!user?.id) return null;
  let row = null;
  try {
    row = await prisma.user.findUnique({ where: { id: user.id }, select: { displayCurrency: true, usdTzsRate: true, usdTzsRateUpdatedAt: true } });
  } catch {
    return null; // a preference lookup must never break the figures themselves
  }
  const rate = Number(row?.usdTzsRate);
  if (!row?.displayCurrency || !DISPLAY_CURRENCIES.includes(row.displayCurrency) || !(rate > 0)) return null;
  if (currencyRateExpired(row)) return null;
  return { currency: row.displayCurrency, rate };
}

/** Convert between USD and TZS with the user's rate. Returns null when the amount can't be converted. */
export function convertAmount(amount, from, display) {
  if (amount == null) return null;
  const value = Number(amount);
  if (!Number.isFinite(value)) return null;
  if (!display) return value;
  const source = String(from || '').toUpperCase();
  if (source === display.currency) return value;
  if (source === 'USD' && display.currency === 'TZS') return value * display.rate;
  if (source === 'TZS' && display.currency === 'USD') return value / display.rate;
  return null;
}

/** Short cache-key suffix so a currency switch never serves a cached figure in the old currency. */
export const displayCacheKey = (display) => (display ? `${display.currency}@${display.rate}@${eatDay(new Date())}` : 'native');
