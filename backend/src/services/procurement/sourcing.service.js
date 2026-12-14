/*
 * Stores & Procurement phase B: suppliers and sourcing.
 *
 * Supplier register: the shared Vendor (name, contacts) plus a SupplierProfile
 * per company: status (ACTIVE, ON_HOLD, BLOCKED), categories supplied,
 * payment terms, lead time, tax number. A BLOCKED supplier cannot be ordered
 * from or awarded. Performance is worked out from real orders, goods received
 * and quotes: on-time delivery, fill rate, lead time, spend, quote win rate.
 *
 * Requests for quotation (RFQ): raised from an approved purchase requisition
 * (its lines still to order), sent to several suppliers. Each supplier's quote
 * is recorded line by line; the comparison marks the lowest price per line and
 * recommends the lowest complete quote (faster delivery breaks a tie).
 * Awarding a quote raises the purchase order at the quoted prices through the
 * normal rules (approved amount, price tolerance); awarding anything but the
 * recommended quote needs a reason.
 *
 * Price history: what each item cost on past purchase orders, and a price
 * check that flags a price more than PRICE_JUMP_PCT above the last one paid.
 */
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../notification.service.js';
import { PURCHASE_CATEGORIES } from '../approvals/chain.service.js';
import { nextStoresNumber } from '../stores/stock.service.js';
import { ORDERABLE_PR, buyerRolesFor, createPurchaseOrder, quoteRolesFor } from './procurement.service.js';
import { describePlan, normalisePlan } from './paymentTerms.service.js';

export const SUPPLIER_STATUSES = ['ACTIVE', 'ON_HOLD', 'BLOCKED'];
export const PRICE_JUMP_PCT = 10;
const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const q3 = (d) => D(d).toDecimalPlaces(3).toNumber();
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();
const DAY = 864e5;
const keyOf = (vendorId, name) => vendorId || `name:${String(name || '').trim().toLowerCase()}`;
const pct = (a, b) => (b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null);

/* ── Performance (pure) ──────────────────────────────────────────────────── */

/**
 * Per supplier (keyed by vendorId, else name): orders, open orders, spend by
 * currency (goods received), on-time rate, average lead time, fill rate on
 * finished orders, quotes received and won, last order date.
 */
export function supplierScores({ orders = [], receipts = [], quotes = [] }) {
  const firstReceipt = new Map();
  for (const r of receipts) {
    const t = new Date(r.receivedAt).getTime();
    if (!firstReceipt.has(r.orderId) || t < firstReceipt.get(r.orderId)) firstReceipt.set(r.orderId, t);
  }
  const out = new Map();
  const get = (k, name) => {
    if (!out.has(k)) out.set(k, { name, orders: 0, openOrders: 0, openValue: {}, spend: {}, onTime: { due: 0, met: 0 }, leadDays: [], fill: { ordered: 0, received: 0 }, quotes: { received: 0, won: 0 }, lastOrderAt: null });
    return out.get(k);
  };
  const orderKey = new Map();
  for (const o of orders) {
    if (o.status === 'CANCELLED') continue;
    const s = get(keyOf(o.vendorId, o.supplierName), o.supplierName);
    orderKey.set(o.id, keyOf(o.vendorId, o.supplierName));
    s.orders += 1;
    if (['ISSUED', 'PARTIALLY_RECEIVED'].includes(o.status)) {
      s.openOrders += 1;
      const due = (o.lines || []).reduce((t, l) => t.plus(D(l.quantity).minus(D(l.receivedQty)).mul(D(l.unitCost))), D(0));
      s.openValue[o.currency] = m2(D(s.openValue[o.currency] || 0).plus(due));
    }
    const first = firstReceipt.get(o.id);
    if (o.expectedAt && first != null) {
      s.onTime.due += 1;
      const end = new Date(o.expectedAt); end.setUTCHours(23, 59, 59, 999);
      if (first <= end.getTime()) s.onTime.met += 1;
    }
    if (first != null && o.issuedAt) s.leadDays.push((first - new Date(o.issuedAt).getTime()) / DAY);
    if (['RECEIVED', 'CLOSED'].includes(o.status)) {
      for (const l of o.lines || []) { s.fill.ordered += Number(l.quantity || 0); s.fill.received += Math.min(Number(l.receivedQty || 0), Number(l.quantity || 0)); }
    }
    if (!s.lastOrderAt || new Date(o.issuedAt) > new Date(s.lastOrderAt)) s.lastOrderAt = o.issuedAt;
  }
  for (const r of receipts) {
    const k = orderKey.get(r.orderId);
    if (!k) continue;
    const s = out.get(k);
    s.spend[r.currency] = m2(D(s.spend[r.currency] || 0).plus(D(r.value)));
  }
  for (const q of quotes) {
    if (!['RECEIVED', 'AWARDED', 'LOST'].includes(q.status)) continue;
    const s = get(keyOf(q.vendorId, q.supplierName), q.supplierName);
    s.quotes.received += 1;
    if (q.status === 'AWARDED') s.quotes.won += 1;
  }
  const result = {};
  for (const [k, s] of out) {
    result[k] = {
      name: s.name, orders: s.orders, openOrders: s.openOrders, openValue: s.openValue, spend: s.spend, lastOrderAt: s.lastOrderAt,
      onTimePct: s.onTime.due ? Math.round((s.onTime.met / s.onTime.due) * 100) : null, onTimeBasis: s.onTime.due,
      avgLeadDays: s.leadDays.length ? Math.round((s.leadDays.reduce((a, b) => a + b, 0) / s.leadDays.length) * 10) / 10 : null,
      fillRatePct: s.fill.ordered > 0 ? Math.round((s.fill.received / s.fill.ordered) * 100) : null,
      quotesReceived: s.quotes.received, quotesWon: s.quotes.won,
      winRatePct: s.quotes.received ? Math.round((s.quotes.won / s.quotes.received) * 100) : null,
    };
  }
  return result;
}

/* ── Suppliers ───────────────────────────────────────────────────────────── */

const vendorWhere = (companyIds) => ({ OR: [{ companyId: { in: companyIds } }, { allCompanies: true }, { companyId: null }] });

async function scoresFor(companyIds) {
  const [orders, receipts, quotes] = await Promise.all([
    prisma.purchaseOrder.findMany({ where: { companyId: { in: companyIds } }, select: { id: true, vendorId: true, supplierName: true, status: true, currency: true, issuedAt: true, expectedAt: true, lines: { select: { quantity: true, receivedQty: true, unitCost: true } } }, take: 5000, orderBy: { issuedAt: 'desc' } }),
    prisma.goodsReceipt.findMany({ where: { companyId: { in: companyIds } }, select: { orderId: true, receivedAt: true, value: true, currency: true }, take: 10000 }),
    prisma.purchaseQuote.findMany({ where: { rfq: { companyId: { in: companyIds } } }, select: { vendorId: true, supplierName: true, status: true }, take: 5000 }),
  ]);
  return supplierScores({ orders, receipts, quotes });
}

/** Every supplier the company can use, with its profile and performance. */
export async function listSuppliers(companyIds, { companyId = null } = {}) {
  const ids = companyIds.length ? companyIds : [companyId].filter(Boolean);
  const [vendors, profiles, scores] = await Promise.all([
    prisma.vendor.findMany({ where: vendorWhere(ids), include: { contacts: true }, orderBy: { name: 'asc' }, take: 2000 }),
    prisma.supplierProfile.findMany({ where: { companyId: { in: ids } } }),
    scoresFor(ids),
  ]);
  const profileOf = new Map(profiles.map((p) => [p.vendorId, p]));
  const rows = vendors.map((v) => {
    const p = profileOf.get(v.id);
    return {
      id: v.id, name: v.name, category: v.category, email: v.email, phone: v.phone, address: v.address, website: v.website,
      contacts: v.contacts.map((c) => ({ name: c.name, title: c.title, email: c.email, phone: c.phone, isPrimary: c.isPrimary })),
      profile: p ? { status: p.status, statusReason: p.statusReason, categories: p.categories || [], paymentTerms: p.paymentTerms, leadTimeDays: p.leadTimeDays, taxNumber: p.taxNumber, notes: p.notes } : null,
      status: p?.status || 'ACTIVE',
      // When the company started using the supplier: its profile, else when it was added to the shared list.
      addedAt: p?.createdAt || v.createdAt,
      performance: scores[v.id] || null,
    };
  });
  // Suppliers typed on orders but never added to the register.
  const known = new Set(vendors.map((v) => v.name.trim().toLowerCase()));
  const unregistered = Object.entries(scores).filter(([k, s]) => k.startsWith('name:') && !known.has(String(s.name).trim().toLowerCase())).map(([, s]) => ({ name: s.name, performance: s }));
  return { suppliers: rows, unregistered };
}

const cleanCategories = (v) => (Array.isArray(v) ? [...new Set(v.map(String).filter((c) => PURCHASE_CATEGORIES[c]))] : []);

/** Add a supplier (or reuse one of the same name the company can see) and save its buying terms. */
export async function saveSupplier(companyId, input, actor, vendorId = null) {
  if (!buyerRolesFor('PARTS').includes(actor.role)) throw ApiError.forbidden('Only buyers can change the supplier register');
  let vendor = vendorId ? await prisma.vendor.findUnique({ where: { id: vendorId } }) : null;
  if (vendorId && !vendor) throw ApiError.notFound('Supplier not found');
  if (vendor && vendor.companyId && vendor.companyId !== companyId && !vendor.allCompanies) throw ApiError.notFound('Supplier not found');
  const name = String(input.name ?? vendor?.name ?? '').trim().slice(0, 200);
  if (!name) throw ApiError.badRequest('Enter the supplier name');
  const contact = { email: input.email ? String(input.email).trim().slice(0, 200) : null, phone: input.phone ? String(input.phone).trim().slice(0, 50) : null, address: input.address ? String(input.address).trim().slice(0, 500) : null };
  if (!vendor) {
    const same = await prisma.vendor.findUnique({ where: { name } });
    if (same) {
      if (same.companyId && same.companyId !== companyId && !same.allCompanies) throw ApiError.conflict('Another company already has a supplier with this name');
      vendor = same;
    } else {
      vendor = await prisma.vendor.create({ data: { name, companyId, category: 'Supplier', ...contact } });
    }
  } else if (vendor.companyId === companyId) {
    // Contact details belong to the vendor only when it is this company's own.
    vendor = await prisma.vendor.update({ where: { id: vendor.id }, data: { name, ...Object.fromEntries(Object.entries(contact).filter(([k]) => input[k] !== undefined)) } });
  }
  const status = input.status === undefined ? undefined : (SUPPLIER_STATUSES.includes(input.status) ? input.status : (() => { throw ApiError.badRequest('Unknown supplier status'); })());
  if (status && status !== 'ACTIVE' && !String(input.statusReason || '').trim()) throw ApiError.badRequest('Say why the supplier is on hold or blocked');
  const lead = input.leadTimeDays === undefined || input.leadTimeDays === '' || input.leadTimeDays == null ? null : Number(input.leadTimeDays);
  if (lead != null && (!Number.isInteger(lead) || lead < 0 || lead > 365)) throw ApiError.badRequest('Lead time must be whole days from 0 to 365');
  const data = {
    ...(status ? { status, statusReason: status === 'ACTIVE' ? null : String(input.statusReason).trim().slice(0, 300) } : {}),
    ...(input.categories !== undefined ? { categories: cleanCategories(input.categories) } : {}),
    ...(input.paymentTerms !== undefined ? { paymentTerms: input.paymentTerms ? String(input.paymentTerms).slice(0, 200) : null } : {}),
    ...(input.leadTimeDays !== undefined ? { leadTimeDays: lead } : {}),
    ...(input.taxNumber !== undefined ? { taxNumber: input.taxNumber ? String(input.taxNumber).slice(0, 50) : null } : {}),
    ...(input.notes !== undefined ? { notes: input.notes ? String(input.notes).slice(0, 1000) : null } : {}),
  };
  const profile = await prisma.supplierProfile.upsert({
    where: { companyId_vendorId: { companyId, vendorId: vendor.id } },
    create: { companyId, vendorId: vendor.id, createdById: actor.id, ...data },
    update: data,
  });
  await logActivity({ userId: actor.id, action: vendorId ? 'UPDATE' : 'CREATE', entity: 'SupplierProfile', entityId: profile.id, metadata: { supplier: vendor.name, status: profile.status } }).catch(() => null);
  return { vendor, profile };
}

/** A supplier the company may not buy from (pure check on a loaded profile). */
export function assertNotBlocked(profile, name) {
  if (profile?.status === 'BLOCKED') throw ApiError.badRequest(`${name || 'This supplier'} is blocked${profile.statusReason ? `: ${profile.statusReason}` : ''}`);
}

/* ── Price history ───────────────────────────────────────────────────────── */

/** An item's purchase prices, newest first, with last, average, lowest and highest (pure). */
export function priceSummary(rows) {
  const sorted = [...rows].sort((a, b) => new Date(b.date) - new Date(a.date));
  if (!sorted.length) return { history: [], last: null };
  const ccy = sorted[0].currency;
  const same = sorted.filter((r) => r.currency === ccy);
  const prices = same.map((r) => r.unitCost);
  return {
    history: sorted,
    currency: ccy,
    last: sorted[0].unitCost,
    previous: same[1]?.unitCost ?? null,
    changePct: same[1] ? pct(sorted[0].unitCost, same[1].unitCost) : null,
    average: Math.round((prices.reduce((a, b) => a + b, 0) / prices.length) * 100) / 100,
    lowest: Math.min(...prices),
    highest: Math.max(...prices),
  };
}

async function orderPrices(companyIds, itemIds) {
  const lines = await prisma.purchaseOrderLine.findMany({
    where: { itemId: { in: itemIds }, order: { companyId: { in: companyIds }, status: { not: 'CANCELLED' } } },
    select: { itemId: true, unitCost: true, quantity: true, order: { select: { number: true, supplierName: true, vendorId: true, currency: true, issuedAt: true } } },
    orderBy: { order: { issuedAt: 'desc' } }, take: 2000,
  });
  return lines.map((l) => ({ itemId: l.itemId, date: l.order.issuedAt, supplier: l.order.supplierName, vendorId: l.order.vendorId, order: l.order.number, currency: l.order.currency, unitCost: Number(l.unitCost), quantity: Number(l.quantity) }));
}

export async function itemPriceHistory(companyIds, itemId) {
  const rows = await orderPrices(companyIds, [itemId]);
  return priceSummary(rows.map(({ itemId: _i, ...r }) => r));
}

/** For each line, the last price paid for the item and whether this price jumps above it (pure). */
export function checkPrices(lines, lastByItem) {
  return lines.map((l) => {
    const last = lastByItem.get(l.itemId);
    const unitCost = Number(l.unitCost);
    if (!last || last.currency !== (l.currency || last.currency) || !(unitCost > 0)) return { itemId: l.itemId, unitCost, last: last || null, changePct: null, jump: false };
    const change = pct(unitCost, last.unitCost);
    return { itemId: l.itemId, unitCost, last, changePct: change, jump: change != null && change > PRICE_JUMP_PCT };
  });
}

export async function priceCheck(companyIds, lines) {
  const items = [...new Set((lines || []).map((l) => l.itemId).filter(Boolean))].slice(0, 200);
  const rows = items.length ? await orderPrices(companyIds, items) : [];
  const lastByItem = new Map();
  for (const r of rows) if (!lastByItem.has(r.itemId)) lastByItem.set(r.itemId, { unitCost: r.unitCost, currency: r.currency, date: r.date, supplier: r.supplier, order: r.order });
  return checkPrices((lines || []).filter((l) => l.itemId), lastByItem);
}

/* ── Requests for quotation ──────────────────────────────────────────────── */

const RFQ_INCLUDE = { lines: true, quotes: { include: { lines: true }, orderBy: { createdAt: 'asc' } } };

/**
 * The comparison of an RFQ's quotes (pure): each quote's total over the lines
 * it priced, whether it is complete, the lowest price on each line, and the
 * recommended quote (lowest complete total, then quicker delivery).
 */
export function compareQuotes(rfq) {
  const lines = rfq.lines.map((l) => ({ id: l.id, description: l.description, unit: l.unit, quantity: Number(l.quantity), itemId: l.itemId }));
  const quotes = rfq.quotes.map((q) => {
    const priced = new Map(q.lines.filter((ql) => ql.available && ql.unitCost != null && Number(ql.unitCost) >= 0).map((ql) => [ql.rfqLineId, Number(ql.unitCost)]));
    const total = m2(lines.reduce((t, l) => (priced.has(l.id) ? t.plus(D(priced.get(l.id)).mul(l.quantity)) : t), D(0)));
    return {
      id: q.id, vendorId: q.vendorId, supplierName: q.supplierName, status: q.status, currency: q.currency, deliveryDays: q.deliveryDays, validUntil: q.validUntil,
      paymentTerms: q.paymentTerms, paymentPlan: q.paymentPlan || null, reference: q.reference, notes: q.notes, receivedAt: q.receivedAt,
      warrantyMonths: q.warrantyMonths ?? null, qualityScore: q.qualityScore ?? null, qualityNotes: q.qualityNotes ?? null, documents: Array.isArray(q.documents) ? q.documents : [],
      prices: Object.fromEntries(priced), total, pricedLines: priced.size, complete: lines.length > 0 && priced.size === lines.length,
    };
  });
  const live = quotes.filter((q) => ['RECEIVED', 'AWARDED', 'LOST'].includes(q.status));
  const lowest = Object.fromEntries(lines.map((l) => {
    const offers = live.filter((q) => q.prices[l.id] != null).map((q) => q.prices[l.id]);
    return [l.id, offers.length ? Math.min(...offers) : null];
  }));
  const ranked = live.filter((q) => q.complete).sort((a, b) => a.total - b.total || (a.deliveryDays ?? 9999) - (b.deliveryDays ?? 9999));
  const recommended = ranked[0] || null;
  const cheapestPossible = m2(lines.reduce((t, l) => (lowest[l.id] != null ? t.plus(D(lowest[l.id]).mul(l.quantity)) : t), D(0)));
  return {
    lines, quotes, lowest,
    recommendedQuoteId: recommended?.id || null,
    savingVsHighest: ranked.length > 1 ? m2(D(ranked[ranked.length - 1].total).minus(recommended.total)) : null,
    cheapestPossible, // if every line were bought at its lowest price (from several suppliers)
  };
}

async function loadRfq(client, id) {
  const rfq = await client.purchaseRfq.findUnique({ where: { id: String(id) }, include: RFQ_INCLUDE });
  if (!rfq) throw ApiError.notFound('Request for quotation not found');
  return rfq;
}
const assertBuyer = (user, category) => { if (!buyerRolesFor(category).includes(user.role)) throw ApiError.forbidden('Only a buyer can manage requests for quotation'); };
// Recording what suppliers quoted is open to the Procurement Trainee too.
const assertQuoter = (user, category) => { if (!quoteRolesFor(category).includes(user.role)) throw ApiError.forbidden('Only the procurement team can record quotes'); };
const assertOpen = (rfq) => { if (rfq.status !== 'OPEN') throw ApiError.conflict(`This request for quotation is ${rfq.status.toLowerCase()}`); };

async function supplierFor(companyId, vendorId, supplierName) {
  if (!vendorId) {
    const name = String(supplierName || '').trim();
    if (!name) throw ApiError.badRequest('Choose or enter the supplier');
    return { vendorId: null, supplierName: name.slice(0, 200) };
  }
  const v = await prisma.vendor.findUnique({ where: { id: vendorId } });
  if (!v || (v.companyId && v.companyId !== companyId && !v.allCompanies)) throw ApiError.badRequest('Supplier not found');
  assertNotBlocked(await prisma.supplierProfile.findUnique({ where: { companyId_vendorId: { companyId, vendorId } } }), v.name);
  return { vendorId: v.id, supplierName: v.name };
}

/** Raise an RFQ from an approved purchase requisition's lines still to order, inviting suppliers. */
export async function createRfq(input, actor) {
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: String(input.requisitionId || '') }, include: { lines: true } });
  if (!pr) throw ApiError.notFound('Purchase requisition not found');
  assertBuyer(actor, pr.category);
  if (!ORDERABLE_PR.includes(pr.status)) throw ApiError.conflict('Only an approved purchase requisition can go out for quotation');
  const open = await prisma.purchaseRfq.findFirst({ where: { requisitionId: pr.id, status: 'OPEN' }, select: { number: true } });
  if (open) throw ApiError.conflict(`${open.number} is already collecting quotes for this requisition`);
  const lines = pr.lines.map((l) => ({ l, left: q3(D(l.quantity).minus(D(l.orderedQty))) })).filter((x) => x.left > 0);
  if (!lines.length) throw ApiError.conflict('Everything on this requisition is already ordered');
  const invites = [];
  for (const s of (Array.isArray(input.suppliers) ? input.suppliers : []).slice(0, 20)) invites.push(await supplierFor(pr.companyId, s.vendorId || null, s.supplierName));
  const seen = new Set();
  const unique = invites.filter((s) => { const k = keyOf(s.vendorId, s.supplierName); if (seen.has(k)) return false; seen.add(k); return true; });
  const rfq = await prisma.$transaction(async (tx) => {
    const number = await nextStoresNumber(tx, 'purchaseRfq', pr.companyId, 'RFQ');
    return tx.purchaseRfq.create({
      data: {
        companyId: pr.companyId, number, requisitionId: pr.id, title: String(input.title || pr.justification || pr.number).slice(0, 200), currency: pr.currency,
        dueAt: input.dueAt ? new Date(input.dueAt) : null, notes: input.notes ? String(input.notes).slice(0, 1000) : null, createdById: actor.id,
        lines: { create: lines.map(({ l, left }) => ({ requisitionLineId: l.id, itemId: l.itemId, description: l.description, unit: l.unit, quantity: left })) },
        quotes: { create: unique.map((s) => ({ ...s, currency: pr.currency })) },
      },
      include: RFQ_INCLUDE,
    });
  });
  await logActivity({ userId: actor.id, action: 'CREATE', entity: 'PurchaseRfq', entityId: rfq.id, metadata: { number: rfq.number, requisition: pr.number, suppliers: unique.length } }).catch(() => null);
  await Promise.resolve().then(() => prisma.purchaseEvent.create({ data: { companyId: pr.companyId, requisitionId: pr.id, action: 'SOURCING', userId: actor.id, userRole: actor.role, comment: `${rfq.number} sent to ${unique.length} supplier${unique.length === 1 ? '' : 's'}` } })).catch(() => null);
  if (pr.requestedById && pr.requestedById !== actor.id) await notify({ userId: pr.requestedById, type: 'PROCUREMENT', title: `${pr.number}: out for quotes`, message: `Procurement asked ${unique.length} supplier${unique.length === 1 ? '' : 's'} for prices (${rfq.number}).`, link: `/procurement/requests?open=${pr.id}` }).catch(() => null);
  return rfq;
}

/** Invite one more supplier to an open RFQ. */
export async function addQuote(rfqId, input, actor) {
  const rfq = await loadRfq(prisma, rfqId);
  assertOpen(rfq);
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { category: true } });
  assertQuoter(actor, pr?.category);
  const s = await supplierFor(rfq.companyId, input.vendorId || null, input.supplierName);
  if (rfq.quotes.some((q) => keyOf(q.vendorId, q.supplierName) === keyOf(s.vendorId, s.supplierName))) throw ApiError.conflict(`${s.supplierName} is already on this request`);
  await prisma.purchaseQuote.create({ data: { rfqId: rfq.id, ...s, currency: rfq.currency } });
  return loadRfq(prisma, rfq.id);
}

/** Record (or correct) a supplier's quote: a price per line (or not available), delivery days and terms. */
export async function recordQuote(rfqId, quoteId, input, actor) {
  const rfq = await loadRfq(prisma, rfqId);
  assertOpen(rfq);
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { category: true } });
  assertQuoter(actor, pr?.category);
  const quote = rfq.quotes.find((q) => q.id === quoteId);
  if (!quote) throw ApiError.notFound('Quote not found');
  const byLine = new Map((Array.isArray(input.lines) ? input.lines : []).map((l) => [l.rfqLineId, l]));
  const rows = rfq.lines.map((line) => {
    const given = byLine.get(line.id);
    const available = given ? given.available !== false : false;
    const cost = given && available && given.unitCost !== '' && given.unitCost != null ? Number(given.unitCost) : null;
    if (cost != null && (!Number.isFinite(cost) || cost < 0)) throw ApiError.badRequest(`Enter a valid price for ${line.description}`);
    return { rfqLineId: line.id, unitCost: cost == null ? null : D(cost).toDecimalPlaces(4).toNumber(), available: available && cost != null, notes: given?.notes ? String(given.notes).slice(0, 300) : null };
  });
  if (!rows.some((r) => r.available)) throw ApiError.badRequest('Price at least one line, or mark the quote declined');
  const days = input.deliveryDays === '' || input.deliveryDays == null ? null : Number(input.deliveryDays);
  if (days != null && (!Number.isInteger(days) || days < 0 || days > 365)) throw ApiError.badRequest('Delivery must be whole days from 0 to 365');
  const plan = normalisePlan(input.paymentPlan);
  const warranty = input.warrantyMonths === '' || input.warrantyMonths == null ? null : Number(input.warrantyMonths);
  if (warranty != null && (!Number.isInteger(warranty) || warranty < 0 || warranty > 120)) throw ApiError.badRequest('Warranty must be whole months from 0 to 120');
  const quality = input.qualityScore === '' || input.qualityScore == null ? null : Number(input.qualityScore);
  if (quality != null && (!Number.isInteger(quality) || quality < 1 || quality > 5)) throw ApiError.badRequest('Score quality from 1 (poor) to 5 (excellent)');
  const total = m2(rfq.lines.reduce((t, l) => { const r = rows.find((x) => x.rfqLineId === l.id); return r.available ? t.plus(D(r.unitCost).mul(D(l.quantity))) : t; }, D(0)));
  await prisma.$transaction(async (tx) => {
    await tx.purchaseQuoteLine.deleteMany({ where: { quoteId } });
    await tx.purchaseQuoteLine.createMany({ data: rows.map((r) => ({ ...r, quoteId })) });
    await tx.purchaseQuote.update({ where: { id: quoteId }, data: {
      status: 'RECEIVED', total, deliveryDays: days, receivedAt: quote.receivedAt || new Date(),
      validUntil: input.validUntil ? new Date(input.validUntil) : null, paymentTerms: input.paymentTerms ? String(input.paymentTerms).slice(0, 200) : null,
      reference: input.reference ? String(input.reference).slice(0, 100) : null, notes: input.notes ? String(input.notes).slice(0, 1000) : null,
      paymentPlan: plan || null, ...(plan ? { paymentTerms: describePlan(plan) } : {}),
      warrantyMonths: warranty, qualityScore: quality, qualityNotes: input.qualityNotes ? String(input.qualityNotes).slice(0, 500) : null,
    } });
  });
  return loadRfq(prisma, rfq.id);
}

export async function declineQuote(rfqId, quoteId, actor) {
  const rfq = await loadRfq(prisma, rfqId);
  assertOpen(rfq);
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { category: true } });
  assertQuoter(actor, pr?.category);
  if (!rfq.quotes.some((q) => q.id === quoteId)) throw ApiError.notFound('Quote not found');
  await prisma.purchaseQuote.update({ where: { id: quoteId }, data: { status: 'DECLINED' } });
  return loadRfq(prisma, rfq.id);
}

/**
 * Check a quote can be awarded (pure checks plus the supplier register). Returns the
 * comparison and the quote.
 */
export async function awardableQuote(rfq, quoteId) {
  const cmp = compareQuotes(rfq);
  const q = cmp.quotes.find((x) => x.id === quoteId);
  if (!q || q.status !== 'RECEIVED') throw ApiError.badRequest('Choose a quote that has been received');
  if (!q.pricedLines) throw ApiError.badRequest('That quote prices nothing');
  if (q.validUntil && new Date(q.validUntil) < new Date(new Date().toDateString())) throw ApiError.badRequest('That quote has expired: ask the supplier to confirm it again');
  if (q.vendorId) assertNotBlocked(await prisma.supplierProfile.findUnique({ where: { companyId_vendorId: { companyId: rfq.companyId, vendorId: q.vendorId } } }), q.supplierName);
  return { cmp, q };
}

/**
 * Place the award: raise the purchase order at the quote's prices (the lines it
 * priced), mark it AWARDED and the others LOST. `approvedAmount` is a higher total
 * management approved in the award approval.
 */
export async function placeAward(rfq, q, { why = null, expectedAt = null, warehouseId = null, approvedAmount = null }, actor) {
  const cmp = compareQuotes(rfq);
  const lines = cmp.lines.filter((l) => q.prices[l.id] != null).map((l) => ({ requisitionLineId: rfq.lines.find((x) => x.id === l.id).requisitionLineId, quantity: l.quantity, unitCost: q.prices[l.id] }));
  const due = expectedAt || (q.deliveryDays != null ? new Date(Date.now() + q.deliveryDays * DAY).toISOString().slice(0, 10) : null);
  const order = await createPurchaseOrder({
    requisitionId: rfq.requisitionId, vendorId: q.vendorId, supplierName: q.supplierName, lines, expectedAt: due, warehouseId,
    paymentTerms: q.paymentTerms, paymentPlan: q.paymentPlan || null, notes: `Awarded from ${rfq.number}${q.reference ? ` (quote ${q.reference})` : ''}${why ? `: ${why}` : ''}`,
  }, actor, { approvedAmount });
  await prisma.$transaction(async (tx) => {
    await tx.purchaseQuote.update({ where: { id: q.id }, data: { status: 'AWARDED' } });
    await tx.purchaseQuote.updateMany({ where: { rfqId: rfq.id, id: { not: q.id }, status: 'RECEIVED' }, data: { status: 'LOST' } });
    await tx.purchaseRfq.update({ where: { id: rfq.id }, data: { status: 'AWARDED', awardedQuoteId: q.id, awardReason: why || null, awardedAt: new Date(), awardedById: actor.id, orderId: order.id } });
  });
  await logActivity({ userId: actor.id, action: 'APPROVE', entity: 'PurchaseRfq', entityId: rfq.id, metadata: { number: rfq.number, awarded: q.supplierName, total: q.total, order: order.number, recommended: q.id === cmp.recommendedQuoteId, reason: why || null } }).catch(() => null);
  return order;
}

/** Award a quote directly (the lowest complete one, or another with a reason). */
export async function awardRfq(rfqId, { quoteId, reason = null, expectedAt = null, warehouseId = null }, actor) {
  const rfq = await loadRfq(prisma, rfqId);
  assertOpen(rfq);
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { category: true } });
  assertBuyer(actor, pr?.category);
  const { cmp, q } = await awardableQuote(rfq, quoteId);
  const why = String(reason || '').trim();
  if (cmp.recommendedQuoteId && q.id !== cmp.recommendedQuoteId && !why) throw ApiError.badRequest('This is not the lowest complete quote: say why you chose it');
  const order = await placeAward(rfq, q, { why, expectedAt, warehouseId }, actor);
  return { rfq: await loadRfq(prisma, rfq.id), order };
}

export async function cancelRfq(rfqId, { reason = null }, actor) {
  const rfq = await loadRfq(prisma, rfqId);
  assertOpen(rfq);
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { category: true } });
  assertBuyer(actor, pr?.category);
  if (!String(reason || '').trim()) throw ApiError.badRequest('Say why the request is cancelled');
  await prisma.purchaseRfq.update({ where: { id: rfq.id }, data: { status: 'CANCELLED', cancelReason: String(reason).trim().slice(0, 300) } });
  return loadRfq(prisma, rfq.id);
}

export { loadRfq, assertBuyer, assertOpen };
