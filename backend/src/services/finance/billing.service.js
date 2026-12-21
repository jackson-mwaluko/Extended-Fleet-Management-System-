/*
 * Billing offloaded trucks: row locks that keep two people from billing the
 * same trip at once, the "ready to bill" notice sent when a truck offloads,
 * and the count of offloaded trucks still waiting for an invoice.
 */
import { Prisma } from '@prisma/client';
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { FINANCE_RECORD_ROLES, REVENUE_TRIP_STATUSES } from './constants.js';
import { tripBillingTerms } from './ledger.service.js';

/**
 * Lock trip rows for the rest of the transaction (SELECT … FOR UPDATE), in id
 * order so two transactions locking the same trips never deadlock. Anyone
 * else billing, pricing or offloading those trips waits until this commits.
 */
export async function lockTrips(tx, tripIds) {
  const ids = [...new Set((tripIds || []).filter(Boolean).map(String))].sort();
  if (!ids.length || typeof tx.$queryRaw !== 'function') return;
  await tx.$queryRaw`SELECT id FROM "Trip" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
}

/** A live (not cancelled) invoice already billing one of these trips, if any. */
export const liveInvoiceLine = (tx, tripIds) => tx.finInvoiceLine.findFirst({
  where: { tripId: { in: tripIds }, invoice: { status: { not: 'CANCELLED' } } },
  include: { invoice: { select: { number: true } } },
});

const daysSince = (d, now = Date.now()) => (d ? Math.max(0, Math.floor((now - new Date(d).getTime()) / 864e5)) : null);

/** Offloaded trucks not on a live invoice yet: how many, the oldest, and what is missing. */
export async function unbilledSummary(companyWhere = {}, { listLimit = 10 } = {}) {
  const invoiced = await prisma.finInvoiceLine.findMany({
    where: { tripId: { not: null }, invoice: { ...companyWhere, status: { not: 'CANCELLED' } } },
    select: { tripId: true },
  }).catch(() => []);
  const trips = await prisma.trip.findMany({
    where: { ...companyWhere, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES }, id: { notIn: invoiced.map((l) => l.tripId) } },
    select: { id: true, number: true, shipmentNumber: true, vehicleId: true, clientId: true, currency: true, rate: true, rateBasis: true, loadedTonnes: true, offloadedTonnes: true, offloadedAt: true, actualArrival: true, closedAt: true, updatedAt: true },
    take: 2000,
  }).catch(() => []);
  const now = Date.now();
  const byCurrency = {};
  let missingRate = 0;
  let oldest = null;
  for (const t of trips) {
    const terms = tripBillingTerms(t);
    if (terms.amount == null) missingRate += 1;
    else byCurrency[terms.currency] = Math.round(((byCurrency[terms.currency] || 0) + terms.amount) * 100) / 100;
    const days = daysSince(t.offloadedAt || t.actualArrival || t.closedAt || t.updatedAt, now);
    if (days != null && (oldest == null || days > oldest)) oldest = days;
  }
  // The trucks waiting longest, named, for the dashboard list.
  const waitOf = (t) => daysSince(t.offloadedAt || t.actualArrival || t.closedAt || t.updatedAt, now);
  const top = [...trips].sort((a, b) => (waitOf(b) ?? -1) - (waitOf(a) ?? -1)).slice(0, listLimit);
  const [vehicles, clients] = top.length ? await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: top.map((t) => t.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }).catch(() => []),
    prisma.client.findMany({ where: { id: { in: top.map((t) => t.clientId).filter(Boolean) } }, select: { id: true, name: true } }).catch(() => []),
  ]) : [[], []];
  const regBy = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const clientBy = new Map(clients.map((c) => [c.id, c.name]));
  const rows = top.map((t) => {
    const terms = tripBillingTerms(t);
    return {
      tripId: t.id, number: t.number, shipmentNumber: t.shipmentNumber, truck: regBy.get(t.vehicleId) || null, customer: clientBy.get(t.clientId) || null,
      offloadedAt: t.offloadedAt || t.actualArrival || null, daysWaiting: waitOf(t),
      offloadedTonnes: terms.offloadedTonnes, loadedTonnes: terms.loadedTonnes, rate: terms.rate, currency: terms.currency, amount: terms.amount,
    };
  });
  return {
    rows,
    trucks: trips.length,
    customers: new Set(trips.map((t) => t.clientId).filter(Boolean)).size,
    missingRate,
    oldestDays: oldest,
    overAWeek: trips.filter((t) => (daysSince(t.offloadedAt || t.actualArrival || t.closedAt || t.updatedAt, now) || 0) > 7).length,
    value: byCurrency,
  };
}

/** Finance users of a company (and group-wide ones) who bill customers. */
async function billingRecipients(companyId) {
  const users = await prisma.user.findMany({
    where: {
      isActive: true,
      role: { in: [...new Set([...FINANCE_RECORD_ROLES, 'GCFO'])] },
      OR: [{ companyId }, { companyId: null }, { employee: { is: { companyId } } }],
    },
    select: { id: true },
  }).catch(() => []);
  return users.map((u) => u.id);
}

/**
 * Tell Finance a truck has offloaded and can be billed. Never throws: a
 * notice must not undo the offloading itself.
 */
export async function notifyReadyToBill(tripId) {
  try {
    const trip = await prisma.trip.findUnique({
      where: { id: tripId },
      select: { id: true, companyId: true, number: true, shipmentNumber: true, vehicleId: true, clientId: true, rate: true, rateBasis: true, currency: true, loadedTonnes: true, offloadedTonnes: true },
    });
    if (!trip) return 0;
    const [vehicle, client] = await Promise.all([
      trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { registrationNumber: true } }).catch(() => null) : null,
      trip.clientId ? prisma.client.findUnique({ where: { id: trip.clientId }, select: { name: true } }).catch(() => null) : null,
    ]);
    const terms = tripBillingTerms(trip);
    const tonnes = terms.offloadedTonnes ? `${terms.offloadedTonnes} t offloaded` : 'tonnes not recorded';
    const value = terms.amount != null ? ` · ${terms.currency} ${terms.amount.toLocaleString('en-US')} to bill` : ' · no rate yet: add it when invoicing';
    const recipients = await billingRecipients(trip.companyId);
    for (const userId of recipients) {
      await notify({
        userId, type: 'SYSTEM', severity: terms.amount != null ? 'INFO' : 'ACTION_REQUIRED',
        title: `Ready to bill: ${vehicle?.registrationNumber || 'Truck'} · ${trip.shipmentNumber || trip.number}`,
        message: `${client?.name || 'Customer'} · ${tonnes}${value}`,
        link: '/finance/receivables?tab=ready',
      }).catch(() => null);
    }
    return recipients.length;
  } catch (err) {
    logger.warn({ err: err.message, tripId }, 'Ready-to-bill notice failed');
    return 0;
  }
}

/* ── Invoice lines for trips, shared by manual invoices and automatic drafts ── */

/**
 * The lines that bill these trips in `currency`: the transport (rate × tonnes,
 * containers, trip or km, never below the minimum charge) and any detention
 * recorded on the trip. Amounts are converted at Finance's rate on the issue
 * date. Throws with the reason when a trip cannot be billed yet.
 */
export async function tripInvoiceLines(trips, { companyId, currency, issueDate = new Date() }) {
  const { converterFor, revenueForTrips } = await import('./ledger.service.js');
  const { round2 } = await import('./money.js');
  const ApiError = (await import('../../utils/ApiError.js')).default;
  const ids = trips.map((t) => t.id);
  const [revenue, vehicles, detentions] = await Promise.all([
    revenueForTrips(trips),
    prisma.vehicle.findMany({ where: { id: { in: trips.map((t) => t.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }),
    (async () => prisma.tripDetention.findMany({ where: { tripId: { in: ids } } }))().catch(() => []),
  ]);
  const revBy = new Map(revenue.map((r) => [r.tripId, r]));
  const regBy = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const detBy = new Map(detentions.map((d) => [d.tripId, d]));
  const { convert } = await converterFor(companyId, currency);
  const fx = (amount, from) => {
    const v = convert(amount, from, issueDate);
    if (v == null) throw ApiError.badRequest(`No exchange rate from ${from} to ${currency}: Finance sets it under Settings → Revenue currency`);
    return round2(v);
  };
  const lines = [];
  const termsUsed = new Map();
  for (const t of trips) {
    const terms = tripBillingTerms(t);
    termsUsed.set(t.id, terms);
    const route = [t.loadingPoint || t.origin, t.offloadingPoint || t.destination].filter(Boolean).join(' → ');
    const head = [regBy.get(t.vehicleId), t.shipmentNumber ? `Shipment ${t.shipmentNumber}` : `Trip ${t.number}`, route].filter(Boolean).join(' · ');
    if (terms.rate && terms.rateBasis === 'PER_TON' && !terms.tonnes) throw ApiError.badRequest(`Trip ${t.number} has no offloaded tonnes to bill`);
    if (terms.rate && terms.rateBasis === 'PER_KM' && !terms.distanceKm) throw ApiError.badRequest(`Trip ${t.number} is charged per km and has no distance`);
    if (terms.amount != null) {
      const converted = terms.currency !== currency;
      const amount = fx(terms.amount, terms.currency);
      const unitPrice = terms.minimumApplied ? amount : fx(terms.rate, terms.currency);
      const { basisWords } = await import('./ledger.service.js');
      lines.push({ tripId: t.id, vehicleId: t.vehicleId, description: `Transport ${head} · ${basisWords(terms)}${converted ? ` (${terms.currency} ${terms.amount} converted)` : ''}`, quantity: terms.minimumApplied ? 1 : terms.quantity, unitPrice, amount });
    } else {
      const rev = revBy.get(t.id);
      if (!rev || !(rev.amount > 0) || rev.source === 'INVOICE') throw ApiError.badRequest(`Trip ${t.number} has no agreed rate: add the rate before invoicing`);
      const amount = fx(rev.amount, String(rev.currency || 'TZS').toUpperCase());
      lines.push({ tripId: t.id, vehicleId: t.vehicleId, description: `Transport ${head}`, quantity: 1, unitPrice: amount, amount });
    }
    // Detention agreed on the trip is billed with it.
    const det = detBy.get(t.id);
    if (det && Number(det.amountAfterDiscount) > 0) {
      const from = String(det.currency || terms.currency || 'TZS').toUpperCase();
      const amount = fx(Number(det.amountAfterDiscount), from);
      const days = Number(det.detentionDays);
      const discount = Number(det.discountPercent) > 0 ? `, ${Number(det.discountPercent)}% discount` : '';
      lines.push({ tripId: t.id, vehicleId: t.vehicleId, description: `Detention ${head} · ${days} day${days === 1 ? '' : 's'} × ${from} ${Number(det.ratePerDay)}${discount}`, quantity: days > 0 ? days : 1, unitPrice: days > 0 ? round2(amount / days) : amount, amount });
    }
  }
  return { lines, termsUsed };
}

/* ── Automatic draft invoice when a truck offloads ───────────────────────── */

const BILLING_START_KEY = (companyId) => `finance.tripBillingStart.${companyId}`;

/**
 * When automatic billing and revenue accrual began for the company: the first
 * time it is asked, from then on. Trips delivered earlier are left as they
 * were (no draft, no accrual), so closed months never change.
 */
export async function billingStart(companyId, client = prisma) {
  const key = BILLING_START_KEY(companyId);
  const row = await client.setting.findUnique({ where: { key } }).catch(() => null);
  if (row?.value) return new Date(row.value);
  const now = new Date();
  await client.setting.upsert({ where: { key }, create: { key, value: now.toISOString() }, update: {} }).catch(() => null);
  const again = await client.setting.findUnique({ where: { key } }).catch(() => null);
  return again?.value ? new Date(again.value) : now;
}

const BILL_SELECT = {
  id: true, number: true, companyId: true, clientId: true, vehicleId: true, status: true, deletedAt: true, currency: true,
  rate: true, rateBasis: true, rateMinimum: true, cargoRateId: true, rateApprovedAt: true, podStatus: true, loadedTonnes: true, offloadedTonnes: true, standardDistanceKm: true,
  expectedRevenue: true, actualRevenue: true, offloadedAt: true, actualArrival: true, closedAt: true, updatedAt: true, createdAt: true,
  origin: true, destination: true, loadingPoint: true, offloadingPoint: true, shipmentNumber: true, driverId: true, routeId: true, allocationDate: true,
};
export const AUTO_DRAFT = 'AUTO_DELIVERY';
const tripDeliveredAt = (t) => t.offloadedAt || t.actualArrival || t.closedAt || null;

/**
 * Keep the trip's automatic draft invoice in step with the trip: create it
 * once the truck has offloaded (rate and quantity known, not on any live
 * invoice), and rebuild its lines while it is still an automatic draft when
 * the rate, tonnes or detention change. An invoice Finance made, approved or
 * issued is never touched. Never throws. Returns what it did.
 */
export async function syncTripDraft(tripId) {
  try {
    const trip = await prisma.trip.findUnique({ where: { id: tripId }, select: BILL_SELECT });
    if (!trip || trip.deletedAt || !REVENUE_TRIP_STATUSES.includes(trip.status) || !trip.clientId) return 'SKIPPED';
    const start = await billingStart(trip.companyId);
    const delivered = tripDeliveredAt(trip) || trip.updatedAt;
    if (delivered && new Date(delivered) < start) return 'BEFORE_START';
    const live = await prisma.finInvoiceLine.findFirst({
      where: { tripId, invoice: { status: { not: 'CANCELLED' } } },
      include: { invoice: { select: { id: true, number: true, status: true, source: true, currency: true, issueDate: true, companyId: true } } },
    });
    if (live && (live.invoice.source !== AUTO_DRAFT || live.invoice.status !== 'DRAFT')) return 'INVOICED';
    // Finance cancelled our draft (to bill it on another invoice): do not draft it again.
    if (!live) {
      const dropped = await prisma.finInvoiceLine.findFirst({ where: { tripId, invoice: { source: AUTO_DRAFT, status: 'CANCELLED' } }, select: { id: true } });
      if (dropped) return 'DRAFT_CANCELLED';
    }
    const terms = tripBillingTerms(trip);
    if (terms.amount == null) return 'NO_RATE';
    // Only an approved rate bills (a rate typed on the trip waits for Finance).
    if (!trip.cargoRateId && !trip.rateApprovedAt) return 'RATE_NOT_APPROVED';
    // No draft before the signed proof of delivery is uploaded: customers dispute invoices without it.
    if (!live && String(trip.podStatus || '').toUpperCase() !== 'UPLOADED') return 'NO_POD';
    const { getFinanceSettings } = await import('./ledger.service.js');
    const { D, applyDiscount, round2 } = await import('./money.js');
    const { nextNumber, withNumberRetry } = await import('./guards.js');
    const settings = await getFinanceSettings(trip.companyId);
    const currency = live?.invoice.currency || terms.currency;
    const issueDate = live?.invoice.issueDate || new Date();
    const { lines } = await tripInvoiceLines([trip], { companyId: trip.companyId, currency, issueDate });
    const off = applyDiscount(lines.map((l) => l.amount), {});
    const taxRate = Number(settings.taxRatePct || 0);
    const taxAmount = round2(D(off.net).mul(D(taxRate)).div(100));
    const total = round2(D(off.net).plus(D(taxAmount)));
    if (live) {
      const now = await prisma.finInvoiceLine.findMany({ where: { invoiceId: live.invoice.id }, select: { amount: true, description: true } });
      const same = now.length === lines.length && lines.every((l) => now.some((n) => n.description === l.description && Number(n.amount) === Number(l.amount)));
      if (same) return 'UP_TO_DATE';
      await prisma.$transaction([
        prisma.finInvoiceLine.deleteMany({ where: { invoiceId: live.invoice.id } }),
        prisma.finInvoice.update({ where: { id: live.invoice.id }, data: { subtotal: off.subtotal, taxAmount, total, lines: { create: lines } } }),
      ]);
      return 'REFRESHED';
    }
    const terms_ = Number(settings.defaultPaymentTermsDays || 30);
    const client = await prisma.client.findUnique({ where: { id: trip.clientId }, select: { name: true } });
    const created = await withNumberRetry(async () => prisma.$transaction(async (tx) => {
      await lockTrips(tx, [trip.id]);
      if (await liveInvoiceLine(tx, [trip.id])) return null;
      return tx.finInvoice.create({
        data: {
          companyId: trip.companyId,
          number: await nextNumber(tx, 'finInvoice', trip.companyId, settings.invoicePrefix || 'INV', issueDate),
          clientId: trip.clientId, customerName: client?.name || 'Customer',
          issueDate, dueDate: new Date(issueDate.getTime() + terms_ * 864e5), paymentTermsDays: terms_,
          currency, subtotal: off.subtotal, discountAmount: 0, taxAmount, total,
          notes: `Drafted automatically when ${trip.shipmentNumber ? `shipment ${trip.shipmentNumber}` : `trip ${trip.number}`} offloaded. Check it, then approve and issue.`,
          source: AUTO_DRAFT, lines: { create: lines },
        },
      });
    }));
    // null: a concurrent call drafted it first.
    return created ? 'DRAFTED' : 'ALREADY_DRAFTED';
  } catch (err) {
    logger.warn({ err: err.message, tripId }, 'Automatic draft invoice failed');
    return 'FAILED';
  }
}

/* Trip writes that change what the trip bills, or that deliver it. */
const BILLING_FIELDS = ['status', 'rate', 'rateBasis', 'rateMinimum', 'rateApprovedAt', 'cargoRateId', 'podStatus', 'currency', 'loadedTonnes', 'offloadedTonnes', 'standardDistanceKm', 'billableQuantity', 'clientId'];
const pendingDrafts = new Map();

/** Re-check the trip's draft shortly after a write (writes come in bursts). */
export function queueTripDraft(tripId, delayMs = 2500) {
  if (!tripId || process.env.NODE_ENV === 'test') return;
  clearTimeout(pendingDrafts.get(tripId));
  pendingDrafts.set(tripId, setTimeout(() => { pendingDrafts.delete(tripId); syncTripDraft(tripId); }, delayMs));
}

/** Which trips a write touched in a way that matters for billing. */
export function billingTripsTouched(params, result) {
  const { model, action, args = {} } = params;
  if (model === 'TripDetention' && ['create', 'update', 'upsert'].includes(action)) return [result?.tripId || args.where?.tripId || args.create?.tripId].filter(Boolean);
  if (model !== 'Trip' || !['update', 'updateMany'].includes(action)) return [];
  if (!Object.keys(args.data || {}).some((k) => BILLING_FIELDS.includes(k))) return [];
  if (action === 'update') return [result?.id || args.where?.id].filter(Boolean);
  const id = args.where?.id;
  return typeof id === 'string' ? [id] : Array.isArray(id?.in) ? id.in : [];
}

/** Draft (and keep up to date) the invoice of every trip that offloads, by any path. */
export function installAutoInvoice(client = prisma) {
  if (typeof client.$use !== 'function') return;
  client.$use(async (params, next) => {
    const result = await next(params);
    try { for (const id of billingTripsTouched(params, result)) queueTripDraft(id); } catch { /* never block the write */ }
    return result;
  });
}

/** Catch-up: offloaded trips since billing started with no invoice yet (missed writes, rates approved later). */
export async function draftMissingInvoices({ companyWhere = {}, limit = 100 } = {}) {
  const trips = await prisma.trip.findMany({
    where: { ...companyWhere, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES }, clientId: { not: null }, rate: { not: null }, updatedAt: { gte: new Date(Date.now() - 45 * 864e5) } },
    select: { id: true }, orderBy: { updatedAt: 'desc' }, take: limit,
  }).catch(() => []);
  const out = {};
  for (const t of trips) { const r = await syncTripDraft(t.id); out[r] = (out[r] || 0) + 1; }
  return out;
}
