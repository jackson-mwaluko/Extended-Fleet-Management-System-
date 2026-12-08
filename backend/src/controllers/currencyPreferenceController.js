import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { normalizeCurrency } from '../utils/revenue.js';
import { DISPLAY_CURRENCIES, RATE_MIN, RATE_MAX, canChooseCurrency, currencyRateExpired, companyRatesToTzs } from '../utils/displayCurrency.js';

// Finance sets the company exchange rates everyone's figures convert with.
const FX_MANAGER_ROLES = new Set(['SUPER_ADMIN', 'GCFO', 'FINANCE_MANAGER']);
const canManageFx = (user) => FX_MANAGER_ROLES.has(user?.role);

async function companyRateSummary(user) {
  const company = await companyRatesToTzs(user.companyId || null);
  if (!company) return null;
  return Object.entries(company.toTzs)
    .filter(([ccy]) => ccy !== 'TZS')
    .map(([currency, tzsPerUnit]) => ({ currency, tzsPerUnit, ...(company.meta[currency] || {}) }));
}

const shape = (row, canChoose, companyRates) => ({
  displayCurrency: row?.displayCurrency || null,
  usdTzsRate: row?.usdTzsRate != null ? Number(row.usdTzsRate) : null,
  usdTzsRateUpdatedAt: row?.usdTzsRateUpdatedAt || null,
  rateExpired: currencyRateExpired(row),
  currencies: DISPLAY_CURRENCIES,
  canChoose,
  // When Finance has set a company rate, a personal daily rate is optional.
  companyRates: companyRates || [],
  companyUsdRate: companyRates?.find((r) => r.currency === 'USD')?.tzsPerUnit ?? null,
});

// GET /api/preferences/currency
export const getCurrencyPreference = asyncHandler(async (req, res) => {
  const [row, canChoose, companyRates] = await Promise.all([
    prisma.user.findUnique({ where: { id: req.user.id }, select: { displayCurrency: true, usdTzsRate: true, usdTzsRateUpdatedAt: true } }),
    canChooseCurrency(req.user),
    companyRateSummary(req.user),
  ]);
  res.json({ success: true, data: { ...shape(row, canChoose, companyRates), canManageFx: canManageFx(req.user) } });
});

// PUT /api/preferences/currency { currency, rate? }
// The rate is the user's own TZS-per-USD for today. It is optional once
// Finance has set a company rate: figures then convert with the company rate.
export const setCurrencyPreference = asyncHandler(async (req, res) => {
  if (!(await canChooseCurrency(req.user))) throw ApiError.forbidden('Your role cannot change the revenue currency');
  const currency = String(req.body.currency || '').toUpperCase();
  if (!DISPLAY_CURRENCIES.includes(currency)) throw ApiError.badRequest('Choose USD or TZS');
  const companyRates = await companyRateSummary(req.user);
  const hasCompanyRate = !!companyRates?.some((r) => r.currency === 'USD');
  const raw = req.body.rate;
  const rate = raw == null || raw === '' ? null : Number(raw);
  if (rate == null && !hasCompanyRate) throw ApiError.badRequest('Enter the exchange rate (TZS for 1 USD) before switching currency — Finance has not set a company rate yet');
  if (rate != null) {
    if (!Number.isFinite(rate) || rate <= 0) throw ApiError.badRequest('Enter the exchange rate as a number (TZS for 1 USD)');
    if (rate < RATE_MIN || rate > RATE_MAX) {
      throw ApiError.badRequest(`Exchange rate looks wrong — enter how many TZS make 1 USD (between ${RATE_MIN.toLocaleString()} and ${RATE_MAX.toLocaleString()})`);
    }
  }
  const row = await prisma.user.update({
    where: { id: req.user.id },
    data: rate != null
      ? { displayCurrency: currency, usdTzsRate: rate, usdTzsRateUpdatedAt: new Date() }
      : { displayCurrency: currency, usdTzsRate: null, usdTzsRateUpdatedAt: null },
    select: { displayCurrency: true, usdTzsRate: true, usdTzsRateUpdatedAt: true },
  });
  // Dashboard caches are keyed by currency and rate, so no invalidation is needed.
  res.json({ success: true, data: { ...shape(row, true, companyRates), canManageFx: canManageFx(req.user) } });
});

// GET /api/preferences/fx-rates — current company rates and recent history.
export const listFxRates = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId || null;
  const [current, history] = await Promise.all([
    companyRatesToTzs(companyId),
    prisma.companyFxRate.findMany({
      where: { OR: [{ companyId: companyId || null }, { companyId: null }] },
      orderBy: { effectiveFrom: 'desc' },
      take: 60,
    }).catch(() => []),
  ]);
  const setters = [...new Set(history.map((h) => h.createdById).filter(Boolean))];
  const users = setters.length ? await prisma.user.findMany({ where: { id: { in: setters } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const name = new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ')]));
  res.json({ success: true, data: {
    canManage: canManageFx(req.user),
    companyId,
    current: current ? Object.entries(current.toTzs).filter(([c]) => c !== 'TZS').map(([currency, tzsPerUnit]) => ({ currency, tzsPerUnit, ...(current.meta[currency] || {}) })) : [],
    history: history.map((h) => ({
      id: h.id, baseCurrency: h.baseCurrency, quoteCurrency: h.quoteCurrency, rate: Number(h.rate), effectiveFrom: h.effectiveFrom,
      groupWide: h.companyId == null, note: h.note, setBy: name.get(h.createdById) || null,
    })),
  } });
});

// POST /api/preferences/fx-rates { currency, tzsPerUnit | rate, quoteCurrency?, groupWide?, effectiveFrom?, note? }
// Finance records how many TZS make 1 unit of a currency (e.g. 1 USD = 2,650).
// A rate can also be quoted against another currency already on file
// (1 ZMW = 0.0377 USD): it is stored in TZS through that currency's rate in
// force on the effective date, and the note keeps what was entered.
export const createFxRate = asyncHandler(async (req, res) => {
  if (!canManageFx(req.user)) throw ApiError.forbidden('Only Finance (GCFO, Finance Manager) can set company exchange rates');
  const currency = normalizeCurrency(req.body.currency);
  if (!currency || currency === 'TZS') throw ApiError.badRequest('Choose the currency the rate is for (not TZS)');
  const quote = normalizeCurrency(req.body.quoteCurrency) || 'TZS';
  if (quote === currency) throw ApiError.badRequest(`Quote ${currency} against a different currency`);
  const entered = Number(req.body.tzsPerUnit ?? req.body.rate);
  if (!Number.isFinite(entered) || entered <= 0) throw ApiError.badRequest(`Enter how many ${quote} make 1 ${currency}`);
  const groupWide = req.body.groupWide === true || req.user.role === 'SUPER_ADMIN' && !req.actingCompanyId && !req.user.companyId;
  const companyId = groupWide ? null : (req.actingCompanyId || req.user.companyId || null);
  const effectiveFrom = req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : new Date();
  if (Number.isNaN(effectiveFrom.getTime())) throw ApiError.badRequest('Effective date is invalid');
  if (effectiveFrom.getTime() > Date.now() + 864e5) throw ApiError.badRequest('The effective date cannot be in the future');
  let rate = entered;
  if (quote !== 'TZS') {
    const rates = await companyRatesToTzs(companyId);
    const list = rates?.history?.[quote];
    const on = list?.length ? (list.find((r) => r.at <= effectiveFrom.getTime()) || list[list.length - 1]).rate : null;
    if (!(on > 0)) throw ApiError.badRequest(`Set a ${quote} rate first: there is no ${quote} to TZS rate to convert through`);
    rate = Number((entered * on).toFixed(6));
  }
  if (currency === 'USD' && (rate < RATE_MIN || rate > RATE_MAX)) {
    throw ApiError.badRequest(`USD rate looks wrong — enter how many TZS make 1 USD (between ${RATE_MIN.toLocaleString()} and ${RATE_MAX.toLocaleString()})`);
  }
  const typedNote = String(req.body.note || '').trim();
  const quoted = quote !== 'TZS' ? `Entered as 1 ${currency} = ${entered} ${quote}` : '';
  const note = [quoted, typedNote].filter(Boolean).join(' · ') || null;
  const row = await prisma.companyFxRate.create({ data: {
    companyId, baseCurrency: currency, quoteCurrency: 'TZS', rate, effectiveFrom,
    note, createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'FX_RATE_SET', entity: 'CompanyFxRate', entityId: row.id, metadata: { currency, rate, quote, entered, effectiveFrom, companyId }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { ...row, rate: Number(row.rate) } });
});
