import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleTreasuryCompanyIds } from '../../utils/treasuryAccess.js';

const D = (n) => new Decimal(n || 0);
const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

// Statuses that represent a future/committed cash outflow.
const OUTFLOW_STATUSES = ['APPROVED', 'SENT_TO_TREASURY', 'IN_TREASURY_REVIEW', 'PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID'];

// Build a day-by-day projection for a forecast: opening balance rolled forward
// by manual entries plus (optionally) scheduled payment requests by due date.
export async function projectForecast(forecastId) {
  const f = await prisma.cashFlowForecast.findUnique({ where: { id: forecastId }, include: { entries: true } });
  if (!f) throw ApiError.notFound('Forecast not found');

  const start = new Date(f.startDate);
  start.setHours(0, 0, 0, 0);
  const horizon = Math.min(Math.max(f.horizonDays || 30, 1), 365);
  const end = new Date(start); end.setDate(end.getDate() + horizon);

  // Bucket manual entries by day.
  const buckets = {}; // dayKey -> { inflow, outflow, items: [] }
  const bump = (date, dir, amount, label, certainty, source) => {
    const k = dayKey(date);
    if (new Date(k) < start || new Date(k) >= end) return;
    buckets[k] = buckets[k] || { inflow: D(0), outflow: D(0), items: [] };
    if (dir === 'INFLOW') buckets[k].inflow = buckets[k].inflow.plus(D(amount));
    else buckets[k].outflow = buckets[k].outflow.plus(D(amount));
    buckets[k].items.push({ direction: dir, amount: D(amount).toFixed(2), description: label, certainty, source });
  };

  for (const e of f.entries) bump(e.entryDate, e.direction, e.amount, e.description, e.certainty, e.source);

  // Fold in scheduled outgoing payments by due date.
  if (f.includeScheduledPayments) {
    const payments = await prisma.paymentRequest.findMany({
      where: { companyId: f.companyId, deletedAt: null, status: { in: OUTFLOW_STATUSES }, dueDate: { gte: start, lt: end } },
      select: { number: true, description: true, outstandingAmount: true, totalAmount: true, dueDate: true, status: true },
    });
    for (const p of payments) {
      const amt = D(p.outstandingAmount).greaterThan(0) ? p.outstandingAmount : p.totalAmount;
      bump(p.dueDate, 'OUTFLOW', amt, `${p.number} — ${p.description}`, 'CONFIRMED', 'PAYMENT_REQUEST');
    }
  }

  // Roll forward day by day.
  const series = [];
  let running = D(f.openingBalance);
  let minBalance = running, minDate = dayKey(start);
  for (let i = 0; i < horizon; i++) {
    const d = new Date(start); d.setDate(d.getDate() + i);
    const k = dayKey(d);
    const b = buckets[k] || { inflow: D(0), outflow: D(0), items: [] };
    const net = b.inflow.minus(b.outflow);
    running = running.plus(net);
    if (running.lessThan(minBalance)) { minBalance = running; minDate = k; }
    series.push({ date: k, inflow: b.inflow.toFixed(2), outflow: b.outflow.toFixed(2), net: net.toFixed(2), closing: running.toFixed(2), items: b.items });
  }

  const totalIn = series.reduce((a, s) => a.plus(D(s.inflow)), D(0));
  const totalOut = series.reduce((a, s) => a.plus(D(s.outflow)), D(0));
  return {
    forecast: { id: f.id, name: f.name, currency: f.currency, startDate: f.startDate, horizonDays: horizon, openingBalance: D(f.openingBalance).toFixed(2) },
    series,
    summary: {
      openingBalance: D(f.openingBalance).toFixed(2),
      totalInflow: totalIn.toFixed(2),
      totalOutflow: totalOut.toFixed(2),
      closingBalance: running.toFixed(2),
      lowestBalance: minBalance.toFixed(2),
      lowestBalanceDate: minDate,
      shortfall: minBalance.lessThan(0),
    },
  };
}

// A lightweight cross-company projection for the dashboard: next-N-day net using
// scheduled payments only, from the caller's accessible companies.
export async function quickOutlook(user, actingCompanyId, days = 14) {
  const ids = await accessibleTreasuryCompanyIds(user);
  const where = { deletedAt: null, status: { in: OUTFLOW_STATUSES } };
  if (ids !== 'ALL') where.companyId = { in: ids.length ? ids : ['__none__'] };
  if (actingCompanyId && (ids === 'ALL' || ids.includes(actingCompanyId))) where.companyId = actingCompanyId;
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(start); end.setDate(end.getDate() + days);
  const rows = await prisma.paymentRequest.findMany({ where: { ...where, dueDate: { gte: start, lt: end } }, select: { outstandingAmount: true, totalAmount: true, dueDate: true } });
  const buckets = {};
  for (const r of rows) {
    const k = dayKey(r.dueDate);
    const amt = D(r.outstandingAmount).greaterThan(0) ? r.outstandingAmount : r.totalAmount;
    buckets[k] = D(buckets[k] || 0).plus(amt).toFixed(2);
  }
  const series = [];
  for (let i = 0; i < days; i++) { const d = new Date(start); d.setDate(d.getDate() + i); const k = dayKey(d); series.push({ date: k, outflow: buckets[k] || '0.00' }); }
  return { days, series, totalOutflow: rows.reduce((a, r) => a.plus(D(r.outstandingAmount).greaterThan(0) ? r.outstandingAmount : r.totalAmount), D(0)).toFixed(2) };
}

export default { projectForecast, quickOutlook };
