/*
 * Revenue earned at delivery, before the invoice.
 *
 * A trip that offloads has earned its revenue even if the invoice comes later.
 * From the day automatic billing began for the company (see billingStart in
 * billing.service.js), each delivered trip posts
 *     Dr UNBILLED_REVENUE / Cr REVENUE   at its delivery date
 * for what it bills (rate × quantity, minimum charge, plus agreed detention).
 * When an invoice billing the trip is issued, that accrual is reversed on the
 * issue date (the invoice then carries the revenue, at its own amount); if the
 * invoice is later cancelled, the accrual comes back on the cancellation date.
 * Trips delivered before billing began are left alone, so closed months keep
 * their figures.
 */
import prisma from '../../config/prisma.js';
import { tripBillingTerms } from './ledger.service.js';
import { invoiceCancellationDate, issuedInvoiceWhere } from './invoicePosting.js';
import { REVENUE_TRIP_STATUSES } from './constants.js';

const START_PREFIX = 'finance.tripBillingStart.';
export const deliveredAt = (t) => t.offloadedAt || t.actualArrival || t.closedAt || null;
const TRIP_FIELDS = {
  id: true, number: true, companyId: true, status: true, deletedAt: true, currency: true, rate: true, rateBasis: true, rateMinimum: true,
  loadedTonnes: true, offloadedTonnes: true, standardDistanceKm: true, offloadedAt: true, actualArrival: true, closedAt: true,
};

/** When billing began, per company (only companies where it has). */
async function startDates(db) {
  const rows = await db.setting.findMany({ where: { key: { startsWith: START_PREFIX } } }).catch(() => []);
  return new Map(rows.map((r) => [r.key.slice(START_PREFIX.length), new Date(r.value)]));
}

/** What a delivered trip earned, by currency: [{ currency, amount }] (transport + detention). */
export function earnedAmounts(trip, detention = null) {
  const out = new Map();
  const terms = tripBillingTerms(trip);
  if (terms.amount > 0) out.set(terms.currency, terms.amount);
  if (detention && Number(detention.amountAfterDiscount) > 0) {
    const c = String(detention.currency || terms.currency || 'TZS').toUpperCase();
    out.set(c, Math.round(((out.get(c) || 0) + Number(detention.amountAfterDiscount)) * 100) / 100);
  }
  return [...out].map(([currency, amount]) => ({ currency, amount }));
}

/**
 * The accrual documents dated in `range`:
 *   revenueAccruals: { tripId, number, date, currency, amount, kind: ACCRUE | REVERSE | REACCRUE, invoiceNumber? }
 */
export async function loadRevenueAccruals(companyWhere, range, db = prisma) {
  const starts = await startDates(db);
  if (!starts.size) return [];
  const companyIds = [...starts.keys()];
  const inCompanies = { AND: [companyWhere, { companyId: { in: companyIds } }] };
  // Delivered in the window.
  const delivered = await db.trip.findMany({
    where: {
      ...inCompanies, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES },
      OR: [{ offloadedAt: range }, { offloadedAt: null, actualArrival: range }, { offloadedAt: null, actualArrival: null, closedAt: range }],
    },
    select: TRIP_FIELDS, take: 5000,
  });
  // Invoices issued (or cancelled) in the window that bill trips.
  const invoices = await db.finInvoice.findMany({
    where: { AND: [inCompanies, issuedInvoiceWhere, { OR: [{ issueDate: range }, { status: 'CANCELLED', updatedAt: range }] }] },
    select: { id: true, number: true, status: true, issueDate: true, updatedAt: true, lines: { where: { tripId: { not: null } }, select: { tripId: true } } },
  });
  const invoicedIds = [...new Set(invoices.flatMap((i) => i.lines.map((l) => l.tripId)))];
  const invoicedTrips = invoicedIds.length ? await db.trip.findMany({ where: { id: { in: invoicedIds } }, select: TRIP_FIELDS }) : [];
  const allTrips = new Map([...delivered, ...invoicedTrips].map((t) => [t.id, t]));
  const detentions = allTrips.size ? await db.tripDetention.findMany({ where: { tripId: { in: [...allTrips.keys()] } } }).catch(() => []) : [];
  const detBy = new Map(detentions.map((d) => [d.tripId, d]));
  // A trip accrues only if it was delivered after billing began for its company.
  const accrues = (t) => {
    const start = starts.get(t.companyId); const at = deliveredAt(t);
    return !!start && !!at && new Date(at) >= start && REVENUE_TRIP_STATUSES.includes(t.status) && !t.deletedAt;
  };
  const inside = (d) => d && new Date(d) >= range.gte && new Date(d) <= range.lte;
  const out = [];
  for (const t of delivered) {
    if (!accrues(t)) continue;
    for (const a of earnedAmounts(t, detBy.get(t.id))) out.push({ tripId: t.id, number: t.number, date: deliveredAt(t), kind: 'ACCRUE', ...a });
  }
  for (const inv of invoices) {
    for (const tripId of new Set(inv.lines.map((l) => l.tripId))) {
      const t = allTrips.get(tripId);
      if (!t || !accrues(t)) continue;
      const amounts = earnedAmounts(t, detBy.get(t.id));
      // Issued before the trip was delivered: nothing accrued yet to reverse.
      if (new Date(inv.issueDate) < new Date(deliveredAt(t))) continue;
      if (inside(inv.issueDate)) for (const a of amounts) out.push({ tripId, number: t.number, date: inv.issueDate, kind: 'REVERSE', invoiceId: inv.id, invoiceNumber: inv.number, ...a });
      const cancelled = invoiceCancellationDate(inv);
      if (cancelled && inside(cancelled)) for (const a of amounts) out.push({ tripId, number: t.number, date: cancelled, kind: 'REACCRUE', invoiceId: inv.id, invoiceNumber: inv.number, ...a });
    }
  }
  return out;
}

/** Journal entries for the accrual documents (pure). */
export function accrualEntries(docs, entry) {
  const out = [];
  for (const a of docs || []) {
    const legs = a.kind === 'REVERSE'
      ? [{ key: 'REVENUE', side: 'D', amount: a.amount }, { key: 'UNBILLED_REVENUE', side: 'C', amount: a.amount }]
      : [{ key: 'UNBILLED_REVENUE', side: 'D', amount: a.amount }, { key: 'REVENUE', side: 'C', amount: a.amount }];
    const doc = a.kind === 'ACCRUE' ? `REVENUE_ACCRUAL:${a.tripId}:${a.currency}` : `REVENUE_ACCRUAL_${a.kind}:${a.tripId}:${a.invoiceId}:${a.currency}`;
    const memo = a.kind === 'ACCRUE' ? `Revenue earned on delivery, not yet invoiced · trip ${a.number}`
      : a.kind === 'REVERSE' ? `Unbilled revenue moved to invoice ${a.invoiceNumber} · trip ${a.number}`
        : `Invoice ${a.invoiceNumber} cancelled: revenue back to unbilled · trip ${a.number}`;
    out.push(...entry(doc, a.date, memo, a.currency, legs));
  }
  return out;
}
