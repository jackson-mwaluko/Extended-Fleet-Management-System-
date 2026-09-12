import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { treasuryScopeWhere, canAccessTreasuryCompany } from '../../utils/treasuryAccess.js';
import cashflowSvc from '../../services/treasury/cashflow.service.js';

async function guard(req, companyId) {
  if (!(await canAccessTreasuryCompany(req.user, companyId))) throw ApiError.forbidden('No treasury access to this company');
}

// GET /treasury/forecasts
export const list = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.cashFlowForecast.findMany({ where: { ...scope, isActive: true }, orderBy: { createdAt: 'desc' }, include: { _count: { select: { entries: true } } } });
  res.json({ success: true, data: rows });
});

// POST /treasury/forecasts
export const create = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  await guard(req, companyId);
  const b = req.body;
  const forecast = await prisma.cashFlowForecast.create({
    data: {
      companyId, name: b.name || 'Cash flow forecast', startDate: b.startDate ? new Date(b.startDate) : new Date(),
      horizonDays: b.horizonDays || 30, currency: b.currency || 'TZS', openingBalance: b.openingBalance ?? 0,
      includeScheduledPayments: b.includeScheduledPayments !== false, createdById: req.user.id,
    },
  });
  res.status(201).json({ success: true, data: forecast });
});

// GET /treasury/forecasts/:id  → projection
export const projection = asyncHandler(async (req, res) => {
  const f = await prisma.cashFlowForecast.findUnique({ where: { id: req.params.id } });
  if (!f) throw ApiError.notFound('Forecast not found');
  await guard(req, f.companyId);
  const result = await cashflowSvc.projectForecast(f.id);
  res.json({ success: true, data: result });
});

// POST /treasury/forecasts/:id/entries
export const addEntry = asyncHandler(async (req, res) => {
  const f = await prisma.cashFlowForecast.findUnique({ where: { id: req.params.id } });
  if (!f) throw ApiError.notFound('Forecast not found');
  await guard(req, f.companyId);
  const b = req.body;
  const entry = await prisma.cashFlowEntry.create({
    data: {
      companyId: f.companyId, forecastId: f.id, entryDate: b.entryDate ? new Date(b.entryDate) : new Date(),
      direction: (b.direction || 'OUTFLOW').toUpperCase(), category: b.category || null, description: b.description || 'Entry',
      amount: b.amount ?? 0, certainty: (b.certainty || 'EXPECTED').toUpperCase(), source: 'MANUAL', createdById: req.user.id,
    },
  });
  res.status(201).json({ success: true, data: entry });
});

// DELETE /treasury/forecast-entries/:id
export const deleteEntry = asyncHandler(async (req, res) => {
  const e = await prisma.cashFlowEntry.findUnique({ where: { id: req.params.id } });
  if (!e) throw ApiError.notFound('Entry not found');
  await guard(req, e.companyId);
  await prisma.cashFlowEntry.delete({ where: { id: e.id } });
  res.json({ success: true, data: { id: e.id, deleted: true } });
});

// GET /treasury/cash-outlook?days=14  → quick dashboard projection
export const outlook = asyncHandler(async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 14, 1), 90);
  const result = await cashflowSvc.quickOutlook(req.user, req.actingCompanyId, days);
  res.json({ success: true, data: result });
});
