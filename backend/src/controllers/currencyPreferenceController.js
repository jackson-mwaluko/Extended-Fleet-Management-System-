import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { DISPLAY_CURRENCIES, RATE_MIN, RATE_MAX, canChooseCurrency, currencyRateExpired } from '../utils/displayCurrency.js';

const shape = (row, canChoose) => ({
  displayCurrency: row?.displayCurrency || null,
  usdTzsRate: row?.usdTzsRate != null ? Number(row.usdTzsRate) : null,
  usdTzsRateUpdatedAt: row?.usdTzsRateUpdatedAt || null,
  rateExpired: currencyRateExpired(row),
  currencies: DISPLAY_CURRENCIES,
  canChoose,
});

// GET /api/preferences/currency
export const getCurrencyPreference = asyncHandler(async (req, res) => {
  const [row, canChoose] = await Promise.all([
    prisma.user.findUnique({ where: { id: req.user.id }, select: { displayCurrency: true, usdTzsRate: true, usdTzsRateUpdatedAt: true } }),
    canChooseCurrency(req.user),
  ]);
  res.json({ success: true, data: shape(row, canChoose) });
});

// PUT /api/preferences/currency { currency, rate } — a switch only saves with a valid exchange rate.
export const setCurrencyPreference = asyncHandler(async (req, res) => {
  if (!(await canChooseCurrency(req.user))) throw ApiError.forbidden('Your role cannot change the revenue currency');
  const currency = String(req.body.currency || '').toUpperCase();
  if (!DISPLAY_CURRENCIES.includes(currency)) throw ApiError.badRequest('Choose USD or TZS');
  const rate = Number(req.body.rate);
  if (!Number.isFinite(rate) || rate <= 0) throw ApiError.badRequest('Enter the exchange rate (TZS for 1 USD) before switching currency');
  if (rate < RATE_MIN || rate > RATE_MAX) {
    throw ApiError.badRequest(`Exchange rate looks wrong — enter how many TZS make 1 USD (between ${RATE_MIN.toLocaleString()} and ${RATE_MAX.toLocaleString()})`);
  }
  const row = await prisma.user.update({
    where: { id: req.user.id },
    data: { displayCurrency: currency, usdTzsRate: rate, usdTzsRateUpdatedAt: new Date() },
    select: { displayCurrency: true, usdTzsRate: true, usdTzsRateUpdatedAt: true },
  });
  // Dashboard caches are keyed by currency and rate, so no invalidation is needed.
  res.json({ success: true, data: shape(row, true) });
});
