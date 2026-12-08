/*
 * Finance → Trip cost calibration: route charge templates (toll gates,
 * weighbridges, facilitation, border fees …), suggestions from past trips,
 * and each trip's estimate (preview / recalibrate).
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { REVENUE_TRIP_STATUSES } from '../../services/finance/constants.js';
import { converterFor, loadCostLines, TRIP_SELECT } from '../../services/finance/ledger.service.js';
import { loadExpenseCategories } from '../../services/finance/expenseCategories.js';
import {
  CHARGE_BASES, calibrateMissing, calibrateTrip, estimateTrip, historyAverages,
} from '../../services/finance/tripCalibration.service.js';
import { audit, financeScope, loadOwned, writeCompany } from '../../services/finance/guards.js';

/* ── Trip estimate ────────────────────────────────────────────────────────── */

async function ownTrip(req) {
  const companyWhere = await financeScope(req);
  const trip = await prisma.trip.findFirst({ where: { ...companyWhere, id: req.params.tripId }, select: { id: true, number: true } });
  if (!trip) throw ApiError.notFound('Trip not found');
  return trip;
}

/** The saved estimate and a fresh preview of what recalibrating would give. */
export const tripEstimate = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req);
  const [saved, fresh] = await Promise.all([
    prisma.tripCostEstimate.findUnique({ where: { tripId: trip.id } }),
    estimateTrip(trip.id),
  ]);
  const { chargeRows, ...preview } = fresh.estimate;
  res.json({ success: true, data: { saved, preview } });
});

export const recalibrateTrip = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req);
  const result = await calibrateTrip(trip.id, { actorId: req.user.id });
  await audit(req, 'CALIBRATE', 'Trip', trip.id, { totalCost: Number(result.estimate.totalCost), contribution: result.estimate.contribution == null ? null : Number(result.estimate.contribution) });
  res.json({ success: true, data: result.estimate });
});

export const recalibrateMissing = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const count = await calibrateMissing({ companyWhere, limit: Math.min(500, Number(req.body?.limit) || 200) });
  await audit(req, 'CALIBRATE_MISSING', 'Trip', null, { count });
  res.json({ success: true, data: { count } });
});

/* ── Route charge templates ───────────────────────────────────────────────── */

export const listRouteCharges = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const where = { ...companyWhere };
  if (req.query.routeId === 'ALL_ROUTES') where.routeId = null;
  else if (req.query.routeId) where.OR = [{ routeId: String(req.query.routeId) }, { routeId: null }];
  if (req.query.all !== 'true') where.isActive = true;
  const rows = await prisma.routeChargeTemplate.findMany({ where, orderBy: [{ routeId: 'asc' }, { sequence: 'asc' }, { label: 'asc' }] });
  const [routes, clients] = await Promise.all([
    prisma.route.findMany({ where: { id: { in: rows.map((r) => r.routeId).filter(Boolean) } }, select: { id: true, name: true } }),
    prisma.client.findMany({ where: { id: { in: rows.map((r) => r.clientId).filter(Boolean) } }, select: { id: true, name: true } }),
  ]);
  const rn = new Map(routes.map((r) => [r.id, r.name]));
  const cn = new Map(clients.map((c) => [c.id, c.name]));
  res.json({ success: true, data: rows.map((r) => ({ ...r, amount: Number(r.amount), route: rn.get(r.routeId) || null, client: cn.get(r.clientId) || null })) });
});

async function templateData(body, companyId) {
  const categories = await loadExpenseCategories(companyId);
  const code = String(body.code || '').toUpperCase();
  const category = categories.find((c) => c.code === code);
  if (!category && code !== 'FINE') throw ApiError.badRequest('Choose an expense category');
  const basis = String(body.basis || 'PER_TRIP').toUpperCase();
  if (!CHARGE_BASES.includes(basis)) throw ApiError.badRequest(`Basis must be one of ${CHARGE_BASES.join(', ')}`);
  const amount = Number(body.amount);
  if (!(amount >= 0)) throw ApiError.badRequest('Amount must be zero or more');
  const opt = (v, list) => { const u = String(v || '').toUpperCase(); return list.includes(u) ? u : null; };
  if (body.routeId) {
    const route = await prisma.route.findFirst({ where: { id: body.routeId, companyId }, select: { id: true } });
    if (!route) throw ApiError.badRequest('Route not found in this company');
  }
  return {
    routeId: body.routeId || null,
    clientId: body.clientId || null,
    code,
    label: String(body.label || '').trim() || category?.label || code,
    location: body.location ? String(body.location).trim() : null,
    basis,
    amount,
    currency: String(body.currency || 'TZS').toUpperCase().slice(0, 3),
    operation: opt(body.operation, ['LOCAL', 'TRANSIT']),
    loadState: opt(body.loadState, ['LOADED', 'EMPTY']),
    sequence: Number.isFinite(Number(body.sequence)) ? Number(body.sequence) : 100,
  };
}

export const createRouteCharge = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const row = await prisma.routeChargeTemplate.create({ data: { companyId, ...(await templateData(req.body || {}, companyId)), createdById: req.user.id } });
  await audit(req, 'CREATE', 'RouteChargeTemplate', row.id, row);
  res.status(201).json({ success: true, data: row });
});

export const updateRouteCharge = asyncHandler(async (req, res) => {
  const row = await loadOwned(req, 'routeChargeTemplate', req.params.id);
  const onlyActive = Object.keys(req.body || {}).length === 1 && 'isActive' in req.body;
  const data = onlyActive ? { isActive: !!req.body.isActive } : { ...(await templateData({ ...row, amount: Number(row.amount), ...req.body }, row.companyId)), isActive: req.body?.isActive ?? row.isActive };
  const updated = await prisma.routeChargeTemplate.update({ where: { id: row.id }, data });
  await audit(req, 'UPDATE', 'RouteChargeTemplate', row.id, { before: row, after: data });
  res.json({ success: true, data: updated });
});

/**
 * What past trips on a route actually spent per category, to set the route's
 * standard charges from real figures instead of guesses.
 */
export const suggestRouteCharges = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const route = await prisma.route.findFirst({ where: { ...companyWhere, id: String(req.query.routeId || '') }, select: { id: true, name: true, companyId: true } });
  if (!route) throw ApiError.notFound('Route not found');
  const fx = await converterFor(route.companyId, null);
  const days = Number(fx.settings.historyDays || 180);
  const trips = await prisma.trip.findMany({ where: { routeId: route.id, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES }, createdAt: { gte: new Date(Date.now() - days * 864e5) } }, select: TRIP_SELECT, take: 60, orderBy: { createdAt: 'desc' } });
  const lines = trips.length ? await loadCostLines({}, { tripIds: trips.map((t) => t.id) }) : [];
  const averages = historyAverages(lines, trips.length, fx.convert);
  const [categories, templates] = await Promise.all([
    loadExpenseCategories(route.companyId),
    prisma.routeChargeTemplate.findMany({ where: { companyId: route.companyId, isActive: true, OR: [{ routeId: route.id }, { routeId: null }] } }),
  ]);
  const label = new Map(categories.map((c) => [c.code, c.label]));
  const rows = Object.entries(averages)
    .map(([code, a]) => {
      const tpl = templates.filter((t) => t.code === code && t.basis === 'PER_TRIP').reduce((s, t) => s + Number(t.amount), 0);
      return { code, label: label.get(code) || code.replace(/_/g, ' ').toLowerCase(), ...a, standard: tpl || null, difference: tpl ? Math.round((a.perTrip - tpl) * 100) / 100 : null };
    })
    .sort((a, b) => b.perTrip - a.perTrip);
  res.json({ success: true, data: { route, currency: fx.currency, trips: trips.length, days, rows } });
});
