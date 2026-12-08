import prisma from '../config/prisma.js';
import { fleetPermissionsForUser } from './fleetAccess.js';
import { getModuleVisibility } from '../services/moduleVisibility.service.js';

/** Exchange rates are a subscribable module; switched off, figures stay in their recorded currency. */
export async function fxModuleEnabled(companyId = null) {
  try {
    return (await getModuleVisibility(companyId || null)).fx !== false;
  } catch {
    return true;
  }
}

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
  if (!(await fxModuleEnabled(user.companyId))) return false;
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

/**
 * Company exchange rates set by Finance (CompanyFxRate), as "TZS per 1 unit"
 * of each currency: { TZS: 1, USD: 2650, KES: 20.5 … }. The newest rate for
 * the company wins, then the newest group-wide rate. Rates quoted the other
 * way round (TZS → X) are inverted.
 */
export async function companyRatesToTzs(companyId = null) {
  let rows = [];
  try {
    rows = await prisma.companyFxRate.findMany({
      // Users without a company (group-wide admins) see group-wide rates only.
      where: { companyId: companyId || null, effectiveFrom: { lte: new Date() } },
      orderBy: { effectiveFrom: 'desc' },
      take: 200,
    });
    if (companyId) {
      const groupWide = await prisma.companyFxRate.findMany({ where: { companyId: null, effectiveFrom: { lte: new Date() } }, orderBy: { effectiveFrom: 'desc' }, take: 200 });
      rows = [...rows, ...groupWide];
    }
  } catch {
    return null; // table not migrated yet, or a DB hiccup: figures stay native
  }
  const toTzs = { TZS: 1 };
  const meta = {};
  // Every rate on file per currency, newest first, so an amount can convert at
  // the rate in force on its own date. A company's own rates replace the
  // group-wide ones for that currency.
  const history = {};
  const owner = {};
  for (const r of rows) {
    const rate = Number(r.rate);
    if (!(rate > 0)) continue;
    const base = String(r.baseCurrency).toUpperCase();
    const quote = String(r.quoteCurrency).toUpperCase();
    const ccy = quote === 'TZS' ? base : base === 'TZS' ? quote : null;
    if (!ccy) continue;
    const value = quote === 'TZS' ? rate : 1 / rate;
    const groupWide = r.companyId == null;
    if (owner[ccy] == null) owner[ccy] = groupWide;
    if (owner[ccy] === groupWide) (history[ccy] ||= []).push({ at: new Date(r.effectiveFrom).getTime(), rate: value });
    if (toTzs[ccy] != null) continue; // company rows come first, newest first
    toTzs[ccy] = value;
    meta[ccy] = { effectiveFrom: r.effectiveFrom, setById: r.createdById, groupWide };
  }
  for (const list of Object.values(history)) list.sort((a, b) => b.at - a.at);
  return Object.keys(toTzs).length > 1 ? { toTzs, meta, history } : null;
}

/**
 * The currency figures are shown in and the rates to get there. The user's
 * own USD rate (entered today) wins; otherwise the company rates set by
 * Finance apply, and figures default to TZS. Returns null only when no rate
 * exists at all, in which case figures stay in their recorded currency.
 */
export async function displayCurrencyFor(user) {
  if (!user?.id) return null;
  if (!(await fxModuleEnabled(user.companyId))) return null;
  let row = null;
  try {
    row = await prisma.user.findUnique({ where: { id: user.id }, select: { displayCurrency: true, usdTzsRate: true, usdTzsRateUpdatedAt: true, companyId: true } });
  } catch {
    return null; // a preference lookup must never break the figures themselves
  }
  const company = await companyRatesToTzs(row?.companyId || user.companyId || null);
  const own = Number(row?.usdTzsRate);
  const ownCurrent = !!row?.displayCurrency && DISPLAY_CURRENCIES.includes(row.displayCurrency) && own > 0 && !currencyRateExpired(row);
  if (!company && !ownCurrent) return null;
  const toTzs = { ...(company?.toTzs || { TZS: 1 }) };
  if (ownCurrent) toTzs.USD = own;
  const currency = row?.displayCurrency && toTzs[row.displayCurrency] != null ? row.displayCurrency : 'TZS';
  return {
    currency,
    rate: toTzs.USD ?? null, // TZS per USD, for screens that show the rate
    toTzs,
    source: ownCurrent ? 'USER' : 'COMPANY',
    rateMeta: company?.meta || {},
  };
}

/**
 * Convert an amount into the display currency. Returns null when there is
 * no rate for the source currency, so callers leave it out and say so
 * instead of guessing.
 */
export function convertAmount(amount, from, display) {
  if (amount == null) return null;
  const value = Number(amount);
  if (!Number.isFinite(value)) return null;
  if (!display) return value;
  const source = String(from || '').toUpperCase();
  if (source === display.currency) return value;
  const toTzs = display.toTzs || { TZS: 1, ...(display.rate ? { USD: display.rate } : {}) };
  const fromRate = toTzs[source];
  const toRate = toTzs[display.currency];
  if (!(fromRate > 0) || !(toRate > 0)) return null;
  return (value * fromRate) / toRate;
}

/** Short cache-key suffix so a currency or rate change never serves a cached figure in the old currency. */
export const displayCacheKey = (display) => (display
  ? `${display.currency}@${Object.entries(display.toTzs || { USD: display.rate }).map(([k, v]) => `${k}${v}`).join(',')}@${eatDay(new Date())}`
  : 'native');
