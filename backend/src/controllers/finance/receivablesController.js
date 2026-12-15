/*
 * Finance → Accounts receivable (proposal §8): delivered trips ready to bill,
 * draft → approved → issued invoices, full / partial / multiple receipts,
 * receipt reversal, ageing and customer balances.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { OPEN_INVOICE_STATUSES, PAYMENT_METHODS, REVENUE_TRIP_STATUSES } from '../../services/finance/constants.js';
import { D, ageing, applyDiscount, daysOverdue, monthsBetween, periodOf, round2, settledStatus } from '../../services/finance/money.js';
import { TRIP_SELECT, converterFor, getFinanceSettings, revenueForTrips, tripBillingTerms } from '../../services/finance/ledger.service.js';
import {
  assertApprovalAuthority, assertNotSelf, assertPostingPeriodOpen, audit, ccy, dateOr, financeScope, loadOwned, money, nextNumber, withNumberRetry, writeCompany,
} from '../../services/finance/guards.js';
import { recordCashMovement } from './cashController.js';
import { liveInvoiceLine, lockTrips } from '../../services/finance/billing.service.js';
import { invoiceIdFromToken, invoicePdf } from '../../services/finance/invoicePdf.service.js';

const outstanding = (inv) => round2(D(inv.total).minus(D(inv.amountPaid)));
const shape = (inv, now = new Date()) => ({
  ...inv,
  outstanding: outstanding(inv),
  daysOverdue: OPEN_INVOICE_STATUSES.includes(inv.status) ? daysOverdue(inv.dueDate, now) : 0,
});

/** Delivered trips not yet on a live invoice. */
export const billableTrips = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const invoiced = await prisma.finInvoiceLine.findMany({
    where: { tripId: { not: null }, invoice: { ...companyWhere, status: { not: 'CANCELLED' } } },
    select: { tripId: true },
  });
  const where = { ...companyWhere, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES }, id: { notIn: invoiced.map((l) => l.tripId) } };
  if (req.query.clientId) where.clientId = String(req.query.clientId);
  const trips = await prisma.trip.findMany({ where, select: TRIP_SELECT, orderBy: { updatedAt: 'desc' }, take: 300 });
  const [revenue, clients, vehicles] = await Promise.all([
    revenueForTrips(trips),
    prisma.client.findMany({ where: { id: { in: [...new Set(trips.map((t) => t.clientId).filter(Boolean))] } }, select: { id: true, name: true } }),
    prisma.vehicle.findMany({ where: { id: { in: [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))] } }, select: { id: true, registrationNumber: true } }),
  ]);
  const clientBy = new Map(clients.map((c) => [c.id, c.name]));
  const vehicleBy = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const revBy = new Map(revenue.map((r) => [r.tripId, r]));
  res.json({
    success: true,
    data: trips.map((t) => billableRow(t, revBy.get(t.id), clientBy, vehicleBy)),
  });
});

/**
 * A trip ready to bill. The amount is the agreed rate × offloaded tonnes when
 * the trip has a rate; otherwise whatever revenue it carries. `needsRate`
 * means Finance has to add the rate before it can be invoiced.
 */
function billableRow(t, rev, clientBy, vehicleBy) {
  const terms = tripBillingTerms(t);
  const amount = terms.amount ?? (rev?.amount || 0);
  return {
    tripId: t.id,
    number: t.number,
    shipmentNumber: t.shipmentNumber,
    status: t.status,
    clientId: t.clientId,
    customer: clientBy.get(t.clientId) || null,
    vehicle: vehicleBy.get(t.vehicleId) || null,
    route: [t.loadingPoint || t.origin, t.offloadingPoint || t.destination].filter(Boolean).join(' → '),
    deliveredAt: rev?.date,
    daysWaiting: rev?.date ? Math.max(0, Math.floor((Date.now() - new Date(rev.date).getTime()) / 864e5)) : null,
    rate: terms.rate,
    rateBasis: terms.rateBasis,
    tonnes: terms.tonnes,
    tonnesSource: terms.tonnesSource,
    loadedTonnes: terms.loadedTonnes,
    offloadedTonnes: terms.offloadedTonnes,
    amount,
    currency: terms.amount != null ? terms.currency : (rev?.currency || t.currency),
    revenueSource: terms.amount != null ? 'RATE' : rev?.source,
    needsRate: !(amount > 0) && !terms.rate,
    needsTonnes: !!terms.rate && terms.rateBasis !== 'PER_CONTAINER' && !terms.tonnes,
  };
}

const RATE_BASES = ['PER_TON', 'PER_CONTAINER'];

/**
 * PATCH /finance/receivables/trips/:id/rate { rate, rateBasis?, currency? }
 * Add (or correct) the agreed rate on a delivered trip that is not invoiced
 * yet, so it can be billed. Revenue follows the rate and the tonnes.
 */
export const setTripRate = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const found = await prisma.trip.findFirst({ where: { ...companyWhere, id: String(req.params.id), deletedAt: null }, select: { id: true } });
  if (!found) throw ApiError.notFound('Trip not found');
  const rate = Number(req.body.rate);
  if (!(rate > 0)) throw ApiError.badRequest('Enter the agreed rate (above zero)');
  const rateBasis = String(req.body.rateBasis || 'PER_TON').toUpperCase();
  if (!RATE_BASES.includes(rateBasis)) throw ApiError.badRequest('The rate is per tonne or per container');
  // Locked: an invoice being created for this trip at the same moment waits,
  // and a trip already on an invoice keeps the rate it was billed at.
  const { trip, updated, data } = await prisma.$transaction(async (tx) => {
    await lockTrips(tx, [found.id]);
    const live = await liveInvoiceLine(tx, [found.id]);
    if (live) throw ApiError.conflict(`This trip is already on invoice ${live.invoice.number}`);
    const current = await tx.trip.findUnique({ where: { id: found.id }, select: TRIP_SELECT });
    const currency = ccy(req.body.currency, current.currency || 'TZS');
    const terms = tripBillingTerms({ ...current, rate, rateBasis, currency });
    const loaded = current.loadedTonnes == null ? null : Number(current.loadedTonnes);
    const patch = {
      rate, rateBasis, currency,
      rateOverrideReason: String(req.body.reason || '').trim() || 'Rate added by Finance when invoicing',
      expectedRevenue: rateBasis === 'PER_CONTAINER' ? rate : loaded > 0 ? Math.round(rate * loaded * 100) / 100 : current.expectedRevenue,
      ...(terms.amount != null ? { actualRevenue: terms.amount } : {}),
    };
    return { trip: current, data: patch, updated: await tx.trip.update({ where: { id: current.id }, data: patch, select: TRIP_SELECT }) };
  });
  await audit(req, 'UPDATE', 'Trip', trip.id, { rate: { from: trip.rate == null ? null : Number(trip.rate), to: rate }, rateBasis, currency: data.currency, reason: data.rateOverrideReason });
  const [client, vehicle] = await Promise.all([
    updated.clientId ? prisma.client.findUnique({ where: { id: updated.clientId }, select: { id: true, name: true } }) : null,
    updated.vehicleId ? prisma.vehicle.findUnique({ where: { id: updated.vehicleId }, select: { id: true, registrationNumber: true } }) : null,
  ]);
  const [rev] = await revenueForTrips([updated]);
  res.json({ success: true, data: billableRow(updated, rev, new Map(client ? [[client.id, client.name]] : []), new Map(vehicle ? [[vehicle.id, vehicle.registrationNumber]] : [])) });
});

export const listInvoices = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const where = { ...companyWhere };
  if (req.query.status === 'OVERDUE') { where.status = { in: OPEN_INVOICE_STATUSES }; where.dueDate = { lt: new Date() }; }
  else if (req.query.status === 'OPEN') where.status = { in: OPEN_INVOICE_STATUSES };
  else if (req.query.status) where.status = String(req.query.status);
  if (req.query.clientId) where.clientId = String(req.query.clientId);
  if (req.query.q) where.OR = [{ number: { contains: String(req.query.q), mode: 'insensitive' } }, { customerName: { contains: String(req.query.q), mode: 'insensitive' } }];
  const rows = await prisma.finInvoice.findMany({ where, orderBy: { issueDate: 'desc' }, take: 500, include: { _count: { select: { lines: true } } } });
  const now = new Date();
  res.json({ success: true, data: rows.map((r) => shape(r, now)) });
});

/** GET /finance/invoices/:id/pdf — the invoice on the company's letterhead, to send to the customer. */
export const downloadInvoice = asyncHandler(async (req, res) => {
  const inv = await loadOwned(req, 'finInvoice', req.params.id);
  const out = await invoicePdf(inv.id);
  if (!out) throw ApiError.notFound('Invoice not found');
  const name = `${String(inv.number).replace(/[^A-Za-z0-9_-]/g, '_')}_${String(inv.customerName || '').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40)}.pdf`;
  await audit(req, 'EXPORT', 'FinInvoice', inv.id, { number: inv.number, format: 'pdf' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${name}"`);
  res.setHeader('Content-Length', out.buffer.length);
  res.end(out.buffer);
});

/**
 * GET /public/invoices/:token.pdf — what the QR code on an invoice opens. The
 * token is signed for that one invoice, so it cannot be guessed or altered;
 * drafts and cancelled invoices are not shown.
 */
export const publicInvoicePdf = asyncHandler(async (req, res) => {
  const id = invoiceIdFromToken(req.params.token);
  if (!id) throw ApiError.notFound('Invoice not found');
  const inv = await prisma.finInvoice.findUnique({ where: { id }, select: { id: true, status: true, number: true } });
  if (!inv || ['DRAFT', 'CANCELLED'].includes(inv.status)) throw ApiError.notFound('This invoice is not available');
  const out = await invoicePdf(inv.id);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${String(inv.number).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.end(out.buffer);
});

export const getInvoice = asyncHandler(async (req, res) => {
  const inv = await loadOwned(req, 'finInvoice', req.params.id, { lines: true, receipts: { orderBy: { receivedAt: 'asc' } } });
  res.json({ success: true, data: shape(inv) });
});

/**
 * Draft an invoice from delivered trips (and/or free lines). Every trip must
 * belong to the company, not already be invoiced, and carry revenue in the
 * invoice currency — currencies are never silently mixed on one invoice.
 */
export const createInvoice = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const companyId = await writeCompany(req, body.companyId);
  const settings = await getFinanceSettings(companyId);
  const currency = ccy(body.currency, settings.reportingCurrency);
  const issueDate = dateOr(body.issueDate);
  const terms = Number.isInteger(Number(body.paymentTermsDays)) ? Number(body.paymentTermsDays) : Number(settings.defaultPaymentTermsDays || 30);
  const tripIds = Array.isArray(body.tripIds) ? [...new Set(body.tripIds.map(String))] : [];

  const lines = [];
  const tripTermsUsed = new Map(); // what each trip was priced at, checked again under the lock
  let clientId = body.clientId || null;
  if (tripIds.length) {
    const trips = await prisma.trip.findMany({ where: { id: { in: tripIds }, companyId, deletedAt: null }, select: TRIP_SELECT });
    if (trips.length !== tripIds.length) throw ApiError.badRequest('Some trips were not found in this company');
    const notDelivered = trips.filter((t) => !REVENUE_TRIP_STATUSES.includes(t.status));
    if (notDelivered.length) throw ApiError.badRequest(`Trip ${notDelivered[0].number} has not been delivered yet`);
    const already = await prisma.finInvoiceLine.findFirst({ where: { tripId: { in: tripIds }, invoice: { status: { not: 'CANCELLED' } } }, include: { invoice: { select: { number: true } } } });
    if (already) throw ApiError.conflict(`A trip is already on invoice ${already.invoice.number}`);
    const clients = new Set(trips.map((t) => t.clientId).filter(Boolean));
    if (clients.size > 1) throw ApiError.badRequest('All trips on one invoice must belong to the same customer');
    const [tripClientId] = clients;
    if (clientId && tripClientId && clientId !== tripClientId) throw ApiError.badRequest('The invoice customer must match the trips');
    clientId = tripClientId || clientId;
    const revenue = await revenueForTrips(trips);
    const revBy = new Map(revenue.map((r) => [r.tripId, r]));
    const vehicles = await prisma.vehicle.findMany({ where: { id: { in: trips.map((t) => t.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } });
    const regBy = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
    // Each trip is billed at its rate × offloaded tonnes, converted to the
    // invoice currency at Finance's rate on the issue date.
    const { convert } = await converterFor(companyId, currency);
    const fx = (amount, from) => {
      const v = convert(amount, from, issueDate);
      if (v == null) throw ApiError.badRequest(`No exchange rate from ${from} to ${currency}: Finance sets it under Settings → Revenue currency`);
      return round2(v);
    };
    for (const t of trips) {
      const terms = tripBillingTerms(t);
      tripTermsUsed.set(t.id, terms);
      const route = [t.loadingPoint || t.origin, t.offloadingPoint || t.destination].filter(Boolean).join(' → ');
      const head = [regBy.get(t.vehicleId), t.shipmentNumber ? `Shipment ${t.shipmentNumber}` : `Trip ${t.number}`, route].filter(Boolean).join(' · ');
      if (terms.rate && terms.rateBasis !== 'PER_CONTAINER' && !terms.tonnes) throw ApiError.badRequest(`Trip ${t.number} has no offloaded tonnes to bill`);
      if (terms.amount != null) {
        const converted = terms.currency !== currency;
        const unitPrice = fx(terms.rate, terms.currency);
        const amount = fx(terms.amount, terms.currency);
        const basisText = terms.rateBasis === 'PER_CONTAINER' ? 'per container' : `${terms.tonnes} t ${terms.tonnesSource === 'LOADED' ? 'loaded' : 'offloaded'} × ${terms.currency} ${terms.rate}/t`;
        lines.push({ tripId: t.id, vehicleId: t.vehicleId, description: `Transport ${head} · ${basisText}${converted ? ` (${terms.currency} ${terms.amount} converted)` : ''}`, quantity: terms.quantity, unitPrice, amount });
        continue;
      }
      const rev = revBy.get(t.id);
      if (!rev || !(rev.amount > 0)) throw ApiError.badRequest(`Trip ${t.number} has no agreed rate: add the rate before invoicing`);
      const amount = fx(rev.amount, String(rev.currency || 'TZS').toUpperCase());
      lines.push({ tripId: t.id, vehicleId: t.vehicleId, description: `Transport ${head}`, quantity: 1, unitPrice: amount, amount });
    }
  }
  for (const l of Array.isArray(body.lines) ? body.lines : []) {
    const quantity = Number(l.quantity || 1);
    const unitPrice = money(l.unitPrice);
    if (!String(l.description || '').trim()) throw ApiError.badRequest('Each invoice line needs a description');
    lines.push({ description: String(l.description).trim(), quantity, unitPrice, amount: round2(D(quantity).mul(D(unitPrice))), vehicleId: l.vehicleId || null, tripId: null });
  }
  if (!lines.length) throw ApiError.badRequest('Add at least one trip or invoice line');

  let customerName = String(body.customerName || '').trim();
  if (clientId) {
    const client = await prisma.client.findFirst({ where: { id: clientId, companyId } });
    if (!client) throw ApiError.badRequest('Customer not found in this company');
    customerName = tripIds.length ? client.name : (customerName || client.name);
  }
  if (!customerName) throw ApiError.badRequest('Choose a customer');

  // A discount (a % or an amount) comes off the subtotal and is shared across
  // the lines, so each trip's revenue is what the customer pays for it.
  const discountType = body.discountType ? String(body.discountType).toUpperCase() : null;
  const discountValue = Number(body.discountValue || 0);
  if (discountType && !['PERCENT', 'AMOUNT'].includes(discountType)) throw ApiError.badRequest('The discount is a percentage or an amount');
  if (discountType && !(discountValue > 0)) throw ApiError.badRequest('Enter the discount (above zero)');
  if (discountType === 'PERCENT' && discountValue > 100) throw ApiError.badRequest('A discount cannot be more than 100%');
  const discountReason = String(body.discountReason || '').trim();
  const off = applyDiscount(lines.map((l) => l.amount), discountType ? { type: discountType, value: discountValue } : {});
  if (discountType === 'AMOUNT' && discountValue > off.subtotal) throw ApiError.badRequest(`The discount is more than the invoice (${currency} ${off.subtotal})`);
  if (off.discount > 0 && !discountReason) throw ApiError.badRequest('Give the reason for the discount (e.g. agreed volume discount, shortage claim)');
  lines.forEach((l, i) => {
    if (!(off.shares[i] > 0)) return;
    l.grossAmount = l.amount;
    l.discount = off.shares[i];
    l.amount = round2(D(l.amount).minus(D(off.shares[i])));
  });
  const subtotal = off.subtotal;
  const discountAmount = off.discount;
  const taxRate = body.taxRatePct != null ? Number(body.taxRatePct) : Number(settings.taxRatePct || 0);
  const taxAmount = round2(D(off.net).mul(D(taxRate || 0)).div(100));
  const total = round2(D(off.net).plus(D(taxAmount)));
  const dueDate = new Date(issueDate.getTime() + terms * 864e5);

  // One transaction with the trips locked: two people invoicing the same truck
  // at once cannot both bill it, and a rate changed meanwhile is not missed.
  const billed = new Map(lines.filter((l) => l.tripId).map((l) => [l.tripId, l]));
  const invoice = await withNumberRetry(async () => prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, companyId, issueDate);
    if (tripIds.length) {
      await lockTrips(tx, tripIds);
      const clash = await liveInvoiceLine(tx, tripIds);
      if (clash) throw ApiError.conflict(`A trip was just put on invoice ${clash.invoice.number}: refresh and try again`);
      const now = await tx.trip.findMany({ where: { id: { in: tripIds } }, select: { id: true, number: true, rate: true, rateBasis: true, currency: true, offloadedTonnes: true, loadedTonnes: true, status: true, deletedAt: true } });
      for (const t of now) {
        const before = tripTermsUsed.get(t.id);
        const after = tripBillingTerms(t);
        if (t.deletedAt || !REVENUE_TRIP_STATUSES.includes(t.status)) throw ApiError.conflict(`Trip ${t.number} is no longer ready to bill`);
        if (before && (before.rate !== after.rate || before.currency !== after.currency || before.quantity !== after.quantity)) {
          throw ApiError.conflict(`Trip ${t.number} changed while invoicing (rate or tonnes): refresh and try again`);
        }
      }
      if (now.length !== billed.size) throw ApiError.conflict('Some trips are no longer available: refresh and try again');
    }
    return tx.finInvoice.create({
    data: {
      companyId,
      number: await nextNumber(tx, 'finInvoice', companyId, settings.invoicePrefix || 'INV', issueDate),
      clientId,
      customerName,
      issueDate,
      dueDate,
      paymentTermsDays: terms,
      currency,
      subtotal,
      discountType: discountAmount > 0 ? discountType : null,
      discountValue: discountAmount > 0 ? discountValue : null,
      discountAmount,
      discountReason: discountAmount > 0 ? discountReason : null,
      taxAmount,
      total,
      notes: body.notes || null,
      createdById: req.user.id,
      lines: { create: lines },
    },
    include: { lines: true },
  });
  }));
  await audit(req, 'CREATE', 'FinInvoice', invoice.id, { number: invoice.number, total, currency, trips: tripIds.length, ...(discountAmount > 0 ? { discount: { type: discountType, value: discountValue, amount: discountAmount, reason: discountReason } } : {}) });
  res.status(201).json({ success: true, data: shape(invoice) });
});

export const approveInvoice = asyncHandler(async (req, res) => {
  const inv = await loadOwned(req, 'finInvoice', req.params.id);
  if (inv.status !== 'DRAFT') throw ApiError.conflict('Only a draft invoice can be approved');
  assertNotSelf(inv, req.user);
  await assertApprovalAuthority(req.user, inv.companyId, inv.total, inv.currency);
  const result = await prisma.finInvoice.updateMany({ where: { id: inv.id, status: 'DRAFT' }, data: { status: 'APPROVED', approvedById: req.user.id, approvedAt: new Date() } });
  if (!result.count) throw ApiError.conflict('The invoice changed while it was being approved');
  const updated = await prisma.finInvoice.findUniqueOrThrow({ where: { id: inv.id } });
  await audit(req, 'APPROVE', 'FinInvoice', inv.id, { number: inv.number });
  res.json({ success: true, data: shape(updated) });
});

export const issueInvoice = asyncHandler(async (req, res) => {
  const owned = await loadOwned(req, 'finInvoice', req.params.id, { lines: true });
  const updated = await prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, owned.companyId, owned.issueDate);
    const inv = await lockInvoice(tx, owned.id);
    if (inv.status !== 'APPROVED') throw ApiError.conflict('Approve the invoice before issuing it');
    const row = await tx.finInvoice.update({ where: { id: inv.id }, data: { status: 'ISSUED', issuedAt: new Date() } });
    // One trip can have several quoted charges on the same invoice.
    const tripAmounts = new Map();
    for (const line of owned.lines) {
      if (line.tripId) tripAmounts.set(line.tripId, D(tripAmounts.get(line.tripId)).plus(line.amount));
    }
    for (const [tripId, amount] of tripAmounts) {
      await tx.tripBilling.upsert({
        where: { tripId },
        update: { invoiceNumber: inv.number },
        create: { companyId: inv.companyId, tripId, revenue: round2(amount), currency: inv.currency, invoiceNumber: inv.number, createdById: req.user.id },
      });
    }
    return row;
  });
  await audit(req, 'ISSUE', 'FinInvoice', updated.id, { number: updated.number });
  res.json({ success: true, data: shape(updated) });
});

export const cancelInvoice = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required to cancel an invoice');
  const owned = await loadOwned(req, 'finInvoice', req.params.id);
  const updated = await prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, owned.companyId, new Date());
    const inv = await lockInvoice(tx, owned.id);
    if (['CANCELLED', 'PAID'].includes(inv.status)) throw ApiError.conflict(`A ${inv.status.toLowerCase()} invoice cannot be cancelled`);
    if (Number(inv.amountPaid) > 0) throw ApiError.conflict('Reverse the receipts on this invoice before cancelling it');
    const cancelled = await tx.finInvoice.update({ where: { id: inv.id }, data: { status: 'CANCELLED', cancelReason: reason } });
    if (inv.issuedAt) {
      const linked = await tx.finInvoiceLine.findMany({ where: { invoiceId: inv.id, tripId: { not: null } }, select: { tripId: true } });
      if (linked.length) await tx.tripBilling.updateMany({ where: { companyId: inv.companyId, invoiceNumber: inv.number, tripId: { in: linked.map((line) => line.tripId) } }, data: { invoiceNumber: null } });
    }
    return cancelled;
  });
  await audit(req, 'CANCEL', 'FinInvoice', updated.id, { number: updated.number, reason });
  res.json({ success: true, data: shape(updated) });
});

/*
 * Receipts and their invoice are written under a lock on the invoice row, and the
 * invoice's amountPaid is always the sum of its receipts that are not reversed. Two
 * receipts sent at the same moment are taken one after the other: the second is
 * checked against what the first left outstanding.
 */
async function lockInvoice(tx, invoiceId) {
  await tx.$executeRaw`SELECT id FROM "FinInvoice" WHERE id = ${invoiceId} FOR UPDATE`;
  return tx.finInvoice.findUnique({ where: { id: invoiceId } });
}
async function settleFromReceipts(tx, inv) {
  const sum = await tx.finReceipt.aggregate({ where: { invoiceId: inv.id, reversedAt: null }, _sum: { amount: true } });
  const paid = round2(D(sum._sum.amount || 0));
  await tx.finInvoice.update({ where: { id: inv.id }, data: { amountPaid: paid, status: settledStatus(inv.total, paid, { openStatus: 'ISSUED', partStatus: 'PARTIALLY_PAID', paidStatus: 'PAID' }) } });
  return paid;
}

/** Record a customer payment against an issued invoice (full or partial). */
export const recordReceipt = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const inv = await loadOwned(req, 'finInvoice', req.params.id);
  if (!OPEN_INVOICE_STATUSES.includes(inv.status)) throw ApiError.conflict('Payments can only be recorded on an issued invoice');
  const amount = money(body.amount);
  if (D(amount).gt(outstanding(inv))) throw ApiError.badRequest(`Amount exceeds the outstanding balance of ${outstanding(inv).toLocaleString()} ${inv.currency}`);
  const method = PAYMENT_METHODS.includes(body.method) ? body.method : 'BANK';
  const receivedAt = dateOr(body.receivedAt);
  if (body.reference) {
    const dup = await prisma.finReceipt.findFirst({ where: { companyId: inv.companyId, reference: String(body.reference), reversedAt: null } });
    if (dup) throw ApiError.conflict(`Payment reference ${body.reference} is already recorded (${dup.number})`);
  }

  const receipt = await withNumberRetry(() => prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, inv.companyId, receivedAt);
    const fresh = await lockInvoice(tx, inv.id);
    if (!OPEN_INVOICE_STATUSES.includes(fresh.status)) throw ApiError.conflict('Payments can only be recorded on an issued invoice');
    if (D(amount).gt(outstanding(fresh))) throw ApiError.conflict(`Amount exceeds the outstanding balance of ${outstanding(fresh).toLocaleString()} ${fresh.currency}`);
    if (body.reference && await tx.finReceipt.findFirst({ where: { companyId: inv.companyId, reference: String(body.reference), reversedAt: null }, select: { id: true } })) {
      throw ApiError.conflict(`Payment reference ${body.reference} is already recorded`);
    }
    const created = await tx.finReceipt.create({
      data: {
        companyId: inv.companyId,
        number: await nextNumber(tx, 'finReceipt', inv.companyId, 'RCT', receivedAt),
        invoiceId: inv.id,
        amount,
        currency: inv.currency,
        receivedAt,
        method,
        reference: body.reference || null,
        accountId: body.accountId || null,
        notes: body.notes || null,
        createdById: req.user.id,
      },
    });
    await settleFromReceipts(tx, fresh);
    if (body.accountId) {
      await recordCashMovement(tx, { companyId: inv.companyId, accountId: body.accountId, direction: 'IN', amount, currency: inv.currency, txnDate: receivedAt, description: `Receipt ${created.number} · ${inv.customerName} · ${inv.number}`, reference: body.reference, sourceType: 'RECEIPT', sourceId: created.id, userId: req.user.id });
    }
    return created;
  }));
  await audit(req, 'RECEIPT', 'FinInvoice', inv.id, { receipt: receipt.number, amount, currency: inv.currency });
  res.status(201).json({ success: true, data: receipt });
});

/** Reverse a receipt (bounced cheque, wrong allocation): never deleted, always traced. */
export const reverseReceipt = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required to reverse a receipt');
  const receipt = await loadOwned(req, 'finReceipt', req.params.receiptId, { invoice: true });
  if (receipt.reversedAt) throw ApiError.conflict('This receipt is already reversed');
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, receipt.companyId, now);
    const fresh = await lockInvoice(tx, receipt.invoiceId);
    // Only one reversal of a receipt can win, however many are sent at once.
    const claimed = await tx.finReceipt.updateMany({ where: { id: receipt.id, reversedAt: null }, data: { reversedAt: now, reversedById: req.user.id, reversalReason: reason } });
    if (claimed.count !== 1) throw ApiError.conflict('This receipt is already reversed');
    await settleFromReceipts(tx, fresh);
    if (receipt.accountId) {
      await recordCashMovement(tx, { companyId: receipt.companyId, accountId: receipt.accountId, direction: 'OUT', amount: Number(receipt.amount), currency: receipt.currency, txnDate: now, description: `Reversal of ${receipt.number}: ${reason}`, reference: receipt.reference, sourceType: 'REVERSAL', sourceId: receipt.id, userId: req.user.id });
    }
  });
  await audit(req, 'REVERSE', 'FinReceipt', receipt.id, { number: receipt.number, reason });
  res.json({ success: true });
});

/** Customer balances and receivable ageing (proposal §8.3). */
export const customerSummary = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const { convert, currency } = await converterFor(req.actingCompanyId || req.user.companyId, req.query.currency);
  const invoices = await prisma.finInvoice.findMany({
    where: { ...companyWhere, status: { notIn: ['DRAFT', 'CANCELLED'] } },
    include: { receipts: { where: { reversedAt: null }, select: { receivedAt: true, amount: true } } },
  });
  const now = new Date();
  const by = new Map();
  for (const inv of invoices) {
    const key = inv.clientId || inv.customerName;
    const row = by.get(key) || { clientId: inv.clientId, customer: inv.customerName, invoices: 0, invoiced: 0, paid: 0, outstanding: 0, overdue: 0, daysToPay: [] };
    const total = convert(inv.total, inv.currency, inv.issueDate);
    const paid = convert(inv.amountPaid, inv.currency, inv.issueDate);
    if (total == null) continue;
    row.invoices += 1;
    row.invoiced += total;
    row.paid += paid;
    const out = total - paid;
    if (OPEN_INVOICE_STATUSES.includes(inv.status)) {
      row.outstanding += out;
      if (daysOverdue(inv.dueDate, now) > 0) row.overdue += out;
    }
    if (inv.status === 'PAID' && inv.receipts.length) {
      const last = inv.receipts.reduce((m, r) => (r.receivedAt > m ? r.receivedAt : m), inv.receipts[0].receivedAt);
      row.daysToPay.push(Math.max(0, Math.round((last - inv.issueDate) / 864e5)));
    }
    by.set(key, row);
  }
  const rows = [...by.values()].map((r) => ({
    ...r,
    invoiced: round2(r.invoiced), paid: round2(r.paid), outstanding: round2(r.outstanding), overdue: round2(r.overdue),
    avgDaysToPay: r.daysToPay.length ? Math.round(r.daysToPay.reduce((a, b) => a + b, 0) / r.daysToPay.length) : null,
    daysToPay: undefined,
  })).sort((a, b) => b.outstanding - a.outstanding);
  const openInvoices = invoices.filter((i) => OPEN_INVOICE_STATUSES.includes(i.status));
  const open = openInvoices.map((i) => ({ dueDate: i.dueDate, outstanding: outstanding(i), currency: i.currency, date: i.issueDate }));

  // Invoiced against collected, month by month over the last six months.
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const months = monthsBetween(start, now);
  const trendBy = new Map(months.map((m) => [m, { period: m, invoiced: 0, collected: 0 }]));
  for (const inv of invoices) {
    const b = trendBy.get(periodOf(inv.issueDate));
    if (b) b.invoiced += convert(inv.total, inv.currency, inv.issueDate) || 0;
    for (const r of inv.receipts) {
      const rb = trendBy.get(periodOf(r.receivedAt));
      if (rb) rb.collected += convert(r.amount, inv.currency, r.receivedAt) || 0;
    }
  }
  const trend = [...trendBy.values()].map((x) => ({ ...x, invoiced: round2(x.invoiced), collected: round2(x.collected) }));
  const thisMonth = trend[trend.length - 1] || { invoiced: 0, collected: 0 };
  const lastMonth = trend[trend.length - 2] || { invoiced: 0, collected: 0 };
  const allDays = rows.filter((r) => r.avgDaysToPay != null);
  const totals = {
    openInvoices: openInvoices.length,
    overdueInvoices: openInvoices.filter((i) => daysOverdue(i.dueDate, now) > 0).length,
    customers: rows.filter((r) => r.outstanding > 0).length,
    collectedThisMonth: thisMonth.collected,
    collectedLastMonth: lastMonth.collected,
    invoicedThisMonth: thisMonth.invoiced,
    invoicedLastMonth: lastMonth.invoiced,
    avgDaysToPay: allDays.length ? Math.round(allDays.reduce((x, r) => x + r.avgDaysToPay, 0) / allDays.length) : null,
  };
  res.json({ success: true, data: { currency, rows, ageing: ageing(open, convert, now), totals, trend } });
});

export const customers = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const rows = await prisma.client.findMany({ where: { ...companyWhere, isActive: true, deletedAt: null }, select: { id: true, name: true, companyId: true }, orderBy: { name: 'asc' } });
  res.json({ success: true, data: rows });
});
