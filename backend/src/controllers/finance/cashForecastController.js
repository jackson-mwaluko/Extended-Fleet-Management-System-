/*
 * 13-week rolling cash forecast: the live forecast, and the manual entries
 * Finance adds for what the records cannot show (loan repayments, tax
 * instalments, a large expected receipt, a "what if" scenario).
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { financeScope, loadOwned, writeCompany } from '../../services/finance/guards.js';
import { converterFor } from '../../services/finance/ledger.service.js';
import { cashForecast, forecastRecord, manualEntryRows } from '../../services/finance/cashForecast.service.js';

/** GET /finance/cash-forecast */
export const getCashForecast = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const data = await cashForecast(companyWhere, { reportingCompanyId: req.actingCompanyId || req.user.companyId || null, currency: req.query.currency || null });
  res.json({ success: true, data });
});

/** POST /finance/cash-forecast/entries — one entry, or the same entry weekly for repeatWeeks weeks. */
export const addCashForecastEntry = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const companyId = await writeCompany(req, body.companyId);
  const { rows, error } = manualEntryRows(body);
  if (error) throw ApiError.badRequest(error);
  if (!rows.length) throw ApiError.badRequest('The date is beyond the 13-week forecast');
  const { currency } = await converterFor(companyId);
  const forecast = await forecastRecord(companyId, req.user.id, currency);
  await prisma.cashFlowEntry.createMany({
    data: rows.map((r) => ({ companyId, forecastId: forecast.id, entryDate: r.entryDate, direction: r.direction, category: r.category, description: r.description, amount: r.amount, certainty: r.certainty, source: rows.length > 1 ? 'RECURRING' : 'MANUAL', createdById: req.user.id })),
  });
  await logActivity({ userId: req.user.id, action: 'CASH_FORECAST_ENTRY_ADD', entity: 'CashFlowForecast', entityId: forecast.id, metadata: { companyId, count: rows.length, direction: rows[0].direction, amount: rows[0].amount, currency: forecast.currency }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { created: rows.length, currency: forecast.currency } });
});

/** DELETE /finance/cash-forecast/entries/:id */
export const deleteCashForecastEntry = asyncHandler(async (req, res) => {
  const entry = await loadOwned(req, 'cashFlowEntry', req.params.id);
  await prisma.cashFlowEntry.delete({ where: { id: entry.id } });
  await logActivity({ userId: req.user.id, action: 'CASH_FORECAST_ENTRY_DELETE', entity: 'CashFlowEntry', entityId: entry.id, metadata: { companyId: entry.companyId, description: entry.description, amount: String(entry.amount) }, ipAddress: req.ip });
  res.json({ success: true });
});
