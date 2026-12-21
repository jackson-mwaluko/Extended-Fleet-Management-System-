/*
 * Finance → Trip financial reconciliation. A delivered trip is reviewed for
 * revenue, fuel, expenses, documents and variances before it is closed
 * financially. This status lives on TripFinancialReview and never changes the
 * trip's operational status; a trip is never reconciled automatically.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { REVENUE_TRIP_STATUSES } from '../../services/finance/constants.js';
import { D, rangeFromQuery, round2 } from '../../services/finance/money.js';
import { TRIP_SELECT, converterFor, tripRevenueDate } from '../../services/finance/ledger.service.js';
import { RECON_STATUSES, tripFinancials } from '../../services/finance/tripFinance.service.js';
import { audit, financeScope } from '../../services/finance/guards.js';
import { assertFinancialCloseControl } from '../../services/fleet/tripControlGate.service.js';

const MANUAL_STATUSES = RECON_STATUSES.filter((s) => s !== 'RECONCILED');

export const listReconciliation = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const { from, to } = rangeFromQuery({ from: req.query.from || new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10), to: req.query.to });
  const range = { gte: from, lte: to };
  const trips = await prisma.trip.findMany({
    where: {
      ...companyWhere,
      deletedAt: null,
      status: { in: REVENUE_TRIP_STATUSES },
      ...(req.query.vehicleId ? { vehicleId: String(req.query.vehicleId) } : {}),
      OR: [{ offloadedAt: range }, { offloadedAt: null, actualArrival: range }, { offloadedAt: null, actualArrival: null, closedAt: range }, { offloadedAt: null, actualArrival: null, closedAt: null, updatedAt: range }],
    },
    select: TRIP_SELECT,
    orderBy: { updatedAt: 'desc' },
    take: 500,
  });
  const fx = await converterFor(req.actingCompanyId || req.user.companyId, req.query.currency);
  const byId = new Map(trips.map((t) => [t.id, t]));
  const now = Date.now();
  const all = (await tripFinancials(trips, fx)).map(({ _lines, ...r }) => {
    const deliveredAt = tripRevenueDate(byId.get(r.tripId) || {});
    return { ...r, deliveredAt, daysWaiting: deliveredAt ? Math.max(0, Math.floor((now - new Date(deliveredAt).getTime()) / 864e5)) : null };
  });
  const isOpen = (r) => r.reconciliation.status !== 'RECONCILED' || r.reconciliation.changedSince;

  // Counts and totals cover the whole window, whatever the list shows.
  const counts = Object.fromEntries(RECON_STATUSES.map((st) => [st, 0]));
  for (const r of all) counts[r.reconciliation.status] = (counts[r.reconciliation.status] || 0) + 1;
  const open = all.filter(isOpen);
  const sum = (list, key) => round2(list.reduce((x, r) => x.plus(D(r[key] || 0)), D(0)));
  const totals = {
    trips: all.length,
    open: open.length,
    reconciled: all.length - open.length,
    reconciledPct: all.length ? round2(((all.length - open.length) / all.length) * 100) : null,
    blocked: open.filter((r) => r.checks.blocked).length,
    ready: open.filter((r) => !r.checks.blocked).length,
    changedSince: all.filter((r) => r.reconciliation.changedSince).length,
    openRevenue: sum(open, 'revenue'),
    openCost: sum(open, 'totalCost'),
    openContribution: sum(open, 'contribution'),
    pendingAmount: sum(open, 'pendingAmount'),
    averageDaysWaiting: open.length ? round2(open.reduce((x, r) => x + (r.daysWaiting || 0), 0) / open.length) : null,
    oldestDaysWaiting: open.length ? Math.max(...open.map((r) => r.daysWaiting || 0)) : null,
  };
  // How long open trips have been waiting since delivery.
  const AGE = [['0-7', 0, 7], ['8-14', 8, 14], ['15-30', 15, 30], ['31+', 31, Infinity]];
  const ageing = AGE.map(([bucket, lo, hi]) => {
    const inB = open.filter((r) => (r.daysWaiting ?? 0) >= lo && (r.daysWaiting ?? 0) <= hi);
    return { bucket, trips: inB.length, revenue: sum(inB, 'revenue') };
  });
  // What is holding open trips back.
  const issueBy = new Map();
  for (const r of open) for (const i of r.checks.issues) {
    const g = issueBy.get(i.code) || { code: i.code, severity: i.severity, trips: 0 };
    g.trips += 1;
    issueBy.set(i.code, g);
  }
  const issueMix = [...issueBy.values()].sort((a, b) => b.trips - a.trips);

  let rows = all;
  if (req.query.status) rows = rows.filter((r) => r.reconciliation.status === req.query.status);
  else if (req.query.open !== 'false') rows = open;
  res.json({ success: true, data: { currency: fx.currency, from, to, counts, totals, ageing, issueMix, rows } });
});

async function loadTrip(req) {
  const companyWhere = await financeScope(req);
  const trip = await prisma.trip.findFirst({ where: { ...companyWhere, id: req.params.tripId }, select: TRIP_SELECT });
  if (!trip) throw ApiError.notFound('Trip not found');
  const fx = await converterFor(trip.companyId, req.query.currency);
  const [row] = await tripFinancials([trip], fx);
  const review = await prisma.tripFinancialReview.findUnique({ where: { tripId: trip.id } });
  return { trip, row, review, fx };
}

const historyEntry = (req, from, to, note) => ({ at: new Date().toISOString(), byUserId: req.user.id, from, to, note: note || null });

/** Move a review to a working status (in progress, awaiting documents, …). */
export const setStatus = asyncHandler(async (req, res) => {
  const status = String(req.body?.status || '');
  if (!MANUAL_STATUSES.includes(status)) throw ApiError.badRequest(`Status must be one of ${MANUAL_STATUSES.join(', ')}`);
  const { trip, row, review } = await loadTrip(req);
  if (!row.delivered) throw ApiError.conflict('Reconciliation starts once the trip is delivered');
  const note = String(req.body?.note || '').trim() || null;
  const saved = await prisma.tripFinancialReview.upsert({
    where: { tripId: trip.id },
    update: { status, varianceNote: note ?? review?.varianceNote, history: [...(review?.history || []), historyEntry(req, review?.status || 'PENDING', status, note)], reconciledAt: null, reconciledById: null },
    create: { companyId: trip.companyId, tripId: trip.id, status, varianceNote: note, history: [historyEntry(req, 'PENDING', status, note)] },
  });
  await audit(req, 'RECON_STATUS', 'TripFinancialReview', saved.id, { tripId: trip.id, status, note });
  res.json({ success: true, data: saved });
});

/**
 * Reconcile: refused while expenses await approval, receipts are missing or
 * fuel is unreconciled. A variance or missing revenue needs an explanation.
 * The figures at that moment are kept, so later changes stand out.
 */
export const reconcile = asyncHandler(async (req, res) => {
  const { trip, row, review, fx } = await loadTrip(req);
  if (review?.status === 'RECONCILED' && !row.reconciliation.changedSince) throw ApiError.conflict('This trip is already reconciled');
  const blocking = row.checks.issues.filter((i) => i.severity === 'block');
  if (blocking.length) throw new ApiError(409, `Cannot reconcile yet: ${blocking.map((i) => i.text).join('; ')}`, { issues: row.checks.issues });
  // Trip Control: nothing the trip still owes (mileage, expenses, fuel, POD, invoice) may be left open
  // at financial closure, unless Finance management approved an exception for it.
  await assertFinancialCloseControl(trip.id);
  const note = String(req.body?.note || '').trim();
  if (row.checks.needsNote && !note) throw new ApiError(400, 'Explain the variance before reconciling', { issues: row.checks.issues });
  const now = new Date();
  const snapshot = {
    status: 'RECONCILED',
    revenue: row.revenue,
    totalCost: row.totalCost,
    contribution: row.contribution,
    currency: fx.currency,
    checks: { issues: row.checks.issues, fuelLitres: row.fuelLitres, expectedFuelLitres: row.expectedFuelLitres, budget: row.budget, variance: row.variance, costGroups: row.costGroups },
    varianceNote: note || null,
    reconciledById: req.user.id,
    reconciledAt: now,
  };
  const saved = await prisma.tripFinancialReview.upsert({
    where: { tripId: trip.id },
    update: { ...snapshot, history: [...(review?.history || []), historyEntry(req, review?.status || row.reconciliation.status, 'RECONCILED', note)] },
    create: { companyId: trip.companyId, tripId: trip.id, ...snapshot, history: [historyEntry(req, row.reconciliation.status, 'RECONCILED', note)] },
  });
  await audit(req, 'RECONCILE', 'TripFinancialReview', saved.id, { tripId: trip.id, contribution: row.contribution, note });
  res.json({ success: true, data: saved });
});

/** Reopen a reconciled trip (a late expense, a corrected invoice). */
export const reopen = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required to reopen');
  const { trip, review } = await loadTrip(req);
  if (review?.status !== 'RECONCILED') throw ApiError.conflict('This trip is not reconciled');
  const saved = await prisma.tripFinancialReview.update({
    where: { tripId: trip.id },
    data: { status: 'REQUIRES_REVIEW', reconciledAt: null, reconciledById: null, history: [...(review.history || []), historyEntry(req, 'RECONCILED', 'REQUIRES_REVIEW', reason)] },
  });
  await audit(req, 'RECON_REOPEN', 'TripFinancialReview', saved.id, { tripId: trip.id, reason });
  res.json({ success: true, data: saved });
});
