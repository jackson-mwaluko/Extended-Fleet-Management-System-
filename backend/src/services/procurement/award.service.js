/*
 * Centralized procurement, phase 2: choosing the supplier.
 *
 *  - evaluateQuotes (pure): scores each received, complete quote on price,
 *    quality, delivery, warranty and payment terms, with weights from the
 *    company's procurement settings, and ranks them.
 *  - recommendAward: the Procurement officer recommends one quote with a
 *    justification. If it is the best-scored quote and within the amount already
 *    approved, the purchase order is raised at once. Otherwise it goes to the
 *    second approval: the same purchase approval chain (by amount, category and
 *    urgency) the requisition passed, now on the chosen supplier and price.
 *  - approveAward / returnAward: the approvers act from the Approvals inbox; the
 *    last approval raises the purchase order (up to the approved total).
 *  - addQuoteDocument: quotations and proformas attached to a supplier's quote,
 *    and shown on the request's shared timeline.
 *
 * History lives in PurchaseEvent (rfqId + requisitionId) as AWARD_SUBMIT,
 * AWARD_APPROVE_STEP / AWARD_APPROVE_EMERGENCY, AWARD_APPROVED, AWARD_RETURN,
 * AWARD_REJECT, so it shows on the request's timeline as well.
 */
import { Prisma } from '@prisma/client';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../notification.service.js';
import { storeFile } from '../storage.service.js';
import {
  PURCHASE_CATEGORIES, emergencyPeople, getChain, isEmergency, levelLabel, levelPeople, levelsFor, nameOf,
} from '../approvals/chain.service.js';
import { approvalProgress } from '../payments/paymentRequest.service.js';
import { procurementSettings, quoteRolesFor } from './procurement.service.js';
import { planCreditDays } from './paymentTerms.service.js';
import { assertBuyer, assertOpen, awardableQuote, compareQuotes, loadRfq, placeAward } from './sourcing.service.js';

const { Decimal } = Prisma;
const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();
const money = (amount, currency) => `${currency || 'TZS'} ${Number(amount || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export const CRITERIA = { price: 'Price', quality: 'Quality', delivery: 'Delivery time', warranty: 'Warranty', terms: 'Payment terms' };
export const DEFAULT_WEIGHTS = { price: 50, quality: 20, delivery: 15, warranty: 10, terms: 5 };

/** Weights that add up to 100 (pure): saved ones where valid, the defaults otherwise. */
export function cleanWeights(input) {
  const w = {};
  for (const k of Object.keys(CRITERIA)) {
    const v = Number(input?.[k]);
    w[k] = Number.isFinite(v) && v >= 0 ? v : DEFAULT_WEIGHTS[k];
  }
  const sum = Object.values(w).reduce((a, b) => a + b, 0);
  if (!sum) return { ...DEFAULT_WEIGHTS };
  return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Math.round((v / sum) * 1000) / 10]));
}

/**
 * Days of credit a supplier's terms give (pure): 30/60/90 days → that many;
 * cash or on delivery → 0; any advance or prepayment → -1 (we pay before
 * getting anything); unknown → null.
 */
export function creditDaysOf(terms) {
  const t = String(terms || '').toLowerCase();
  if (!t.trim()) return null;
  if (/advance|prepay|pre-pay|upfront|up-front|deposit|before delivery/.test(t)) return -1;
  const days = t.match(/(\d{1,3})\s*(?:days?|dys?|d\b)/);
  if (days) return Number(days[1]);
  if (/net\s*(\d{1,3})/.test(t)) return Number(t.match(/net\s*(\d{1,3})/)[1]);
  if (/cash|on delivery|cod\b|c\.o\.d|delivery/.test(t)) return 0;
  return null;
}

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Score and rank the quotes of a comparison (pure). Only received, complete
 * quotes are ranked; each criterion scores 0–100 against the best offer:
 *   price: lowest total ÷ this total
 *   delivery: quickest ÷ these days (unknown 50)
 *   warranty: these months ÷ longest (no warranty offered by anyone: all 100)
 *   quality: the buyer's 1–5 score (unscored 50)
 *   terms: credit days ÷ most credit (advance 0, cash/on delivery 0 unless no one gives credit, unknown 50)
 */
export function evaluateQuotes(cmp, weights = DEFAULT_WEIGHTS) {
  const w = cleanWeights(weights);
  const ranked = cmp.quotes.filter((q) => ['RECEIVED', 'AWARDED', 'LOST'].includes(q.status) && q.complete);
  if (!ranked.length) return { weights: w, rows: [], bestQuoteId: null };
  const minTotal = Math.min(...ranked.map((q) => q.total));
  const days = ranked.map((q) => q.deliveryDays).filter((d) => d != null);
  const minDays = days.length ? Math.min(...days) : null;
  const maxWarranty = Math.max(0, ...ranked.map((q) => q.warrantyMonths || 0));
  // Structured terms when the quote has them, else read from the words.
  const credit = ranked.map((q) => (q.paymentPlan ? planCreditDays(q.paymentPlan) : creditDaysOf(q.paymentTerms)));
  const maxCredit = Math.max(0, ...credit.filter((c) => c != null));
  const rows = ranked.map((q, i) => {
    const c = credit[i];
    const scores = {
      price: q.total > 0 ? round1((minTotal / q.total) * 100) : 100,
      delivery: q.deliveryDays == null || minDays == null ? 50 : round1(((Math.max(minDays, 0) + 1) / (q.deliveryDays + 1)) * 100),
      warranty: maxWarranty ? round1(((q.warrantyMonths || 0) / maxWarranty) * 100) : 100,
      quality: q.qualityScore ? round1((q.qualityScore / 5) * 100) : 50,
      terms: c == null ? 50 : c < 0 ? 0 : maxCredit ? round1((c / maxCredit) * 100) : 100,
    };
    const total = round1(Object.keys(CRITERIA).reduce((t, k) => t + (scores[k] * w[k]) / 100, 0));
    return { quoteId: q.id, supplierName: q.supplierName, total: q.total, creditDays: c, scores, score: total };
  });
  rows.sort((a, b) => b.score - a.score || a.total - b.total);
  rows.forEach((r, i) => { r.rank = i + 1; });
  return { weights: w, rows, bestQuoteId: rows[0].quoteId };
}

/**
 * Whether the chosen quote needs the second approval, and why (pure):
 *  - NOT_BEST: it is not the best-scored complete quote (or no quote is complete);
 *  - ABOVE_APPROVED: with what is already ordered it costs more than the approved requisition.
 */
export function awardApprovalReasons({ chosenId, bestQuoteId, quoteTotal, alreadyOrdered = 0, approvedTotal }) {
  const reasons = [];
  if (!bestQuoteId || chosenId !== bestQuoteId) reasons.push('NOT_BEST');
  if (D(alreadyOrdered).plus(D(quoteTotal)).gt(D(approvedTotal).plus(0.005))) reasons.push('ABOVE_APPROVED');
  return reasons;
}
export const REASON_TEXT = { NOT_BEST: 'not the best-scored quote', ABOVE_APPROVED: 'above the approved amount' };

/* ── Award approval state ─────────────────────────────────────────────── */

const chainOf = (companyId, category) => getChain(companyId, { kind: 'purchase', department: PURCHASE_CATEGORIES[category] ? category : null });
const metaOf = (rfq) => (rfq?.approvalChain && typeof rfq.approvalChain === 'object' ? rfq.approvalChain : {});
const AWARD_TO_STEP = { AWARD_SUBMIT: 'SUBMIT', AWARD_APPROVE_STEP: 'APPROVE_STEP', AWARD_APPROVE_EMERGENCY: 'APPROVE_EMERGENCY' };

async function awardHistory(rfqIds) {
  if (!rfqIds.length) return new Map();
  const rows = await prisma.purchaseEvent.findMany({ where: { rfqId: { in: rfqIds } }, orderBy: { createdAt: 'asc' } });
  const ids = [...new Set(rows.map((r) => r.userId).filter(Boolean))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const name = new Map(people.map((u) => [u.id, nameOf(u)]));
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.rfqId)) out.set(r.rfqId, []);
    out.get(r.rfqId).push({ ...r, userName: name.get(r.userId) || null });
  }
  return out;
}

/** The award approval of many RFQs: levels, approvals, who it waits for, whether `user` may act. */
export async function awardStates(rfqs, user = null) {
  const hist = await awardHistory(rfqs.map((r) => r.id));
  const prs = await prisma.purchaseRequisition.findMany({ where: { id: { in: [...new Set(rfqs.map((r) => r.requisitionId))] } }, select: { id: true, category: true, requestedById: true } });
  const prOf = new Map(prs.map((p) => [p.id, p]));
  const out = new Map();
  for (const rfq of rfqs) {
    const h = (hist.get(rfq.id) || []).map((e) => ({ ...e, action: AWARD_TO_STEP[e.action] || e.action }));
    const p = approvalProgress({ status: rfq.status === 'PENDING_APPROVAL' ? 'SUBMITTED' : rfq.status, riskFlags: { chain: metaOf(rfq).chain || [] } }, h);
    const { current, ...st } = p;
    st.waitingFor = null;
    st.reasons = metaOf(rfq).reasons || [];
    if (current) {
      const people = await levelPeople(current, rfq.companyId);
      st.waitingFor = { step: p.done + 1, label: levelLabel(current), people: people.map((u) => ({ id: u.id, name: nameOf(u), role: u.role })) };
      if (user) {
        const chain = await chainOf(rfq.companyId, prOf.get(rfq.requisitionId)?.category);
        const already = st.approvals.some((a) => a.by?.id === user.id);
        const own = rfq.recommendedById === user.id;
        const emergency = isEmergency(user, chain) || user.role === 'SUPER_ADMIN';
        st.yourTurn = people.some((u) => u.id === user.id) && !already && !own;
        st.canAct = st.yourTurn || (emergency && (!own || user.role === 'SUPER_ADMIN'));
        st.actsAsEmergency = st.canAct && !st.yourTurn;
      }
    }
    out.set(rfq.id, st);
  }
  return out;
}

async function event(rfq, action, user, { from = null, to = null, comment = null } = {}) {
  return prisma.purchaseEvent.create({ data: { companyId: rfq.companyId, requisitionId: rfq.requisitionId, rfqId: rfq.id, action, fromStatus: from, toStatus: to, userId: user?.id || null, userRole: user?.role || null, comment } });
}
async function tell(userIds, { title, message, link, severity = 'INFO' }) {
  for (const userId of [...new Set(userIds.filter(Boolean))]) await notify({ userId, type: 'PROCUREMENT', severity, title, message, link }).catch(() => null);
}
const requestLink = (rfq) => `/procurement/requests?open=${rfq.requisitionId}`;

async function orderedSoFar(requisitionId) {
  const orders = await prisma.purchaseOrder.findMany({ where: { requisitionId, status: { not: 'CANCELLED' } }, select: { total: true } });
  return orders.reduce((t, o) => t.plus(D(o.total)), D(0));
}

/* ── Recommend ───────────────────────────────────────────────────────── */

/**
 * The officer recommends a quote with a justification. Best-scored and within
 * the approved amount → the purchase order is raised now. Otherwise → the
 * second approval.
 */
export async function recommendAward(rfqId, { quoteId, justification = null, expectedAt = null, warehouseId = null }, actor) {
  const rfq = await loadRfq(prisma, rfqId);
  assertOpen(rfq);
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { id: true, number: true, category: true, estimatedTotal: true, urgency: true, requestedById: true, currency: true } });
  assertBuyer(actor, pr?.category);
  const why = String(justification || '').trim();
  if (why.length < 5) throw ApiError.badRequest('Say why you recommend this supplier');
  const { cmp, q } = await awardableQuote(rfq, quoteId);
  const { evaluationWeights } = await procurementSettings(rfq.companyId);
  const evaluation = evaluateQuotes(cmp, evaluationWeights);
  const before = await orderedSoFar(pr.id);
  const reasons = awardApprovalReasons({ chosenId: q.id, bestQuoteId: evaluation.bestQuoteId, quoteTotal: q.total, alreadyOrdered: before, approvedTotal: pr.estimatedTotal });
  const recommendation = {
    recommendedQuoteId: q.id, recommendation: why.slice(0, 2000), evaluation, recommendedAt: new Date(), recommendedById: actor.id,
    awardExpectedAt: expectedAt ? new Date(expectedAt) : null, awardWarehouseId: warehouseId || null,
  };

  if (!reasons.length) {
    // Best value and already approved: no second approval needed.
    await prisma.purchaseRfq.update({ where: { id: rfq.id }, data: recommendation });
    await event(rfq, 'AWARD_RECOMMENDED', actor, { comment: `${q.supplierName}, ${money(q.total, rfq.currency)}: ${why}`.slice(0, 500) });
    const order = await placeAward(rfq, q, { why, expectedAt, warehouseId }, actor);
    await tell([pr.requestedById].filter((u) => u !== actor.id), { title: `${pr.number}: ordered from ${q.supplierName}`, message: `Purchase order ${order.number} was raised after comparing quotes (${rfq.number}).`, link: requestLink(rfq) });
    return { rfq: await loadRfq(prisma, rfq.id), order, approvalNeeded: false };
  }

  const chain = await chainOf(rfq.companyId, pr.category);
  const { levels, band } = await levelsFor(chain, rfq.companyId, q.total, rfq.currency, new Date());
  const approvalChain = { chain: levels, bandUpTo: band.upTo, chainCurrency: chain.currency, emergency: pr.urgency === 'EMERGENCY', reasons, amount: q.total, approvedTotal: Number(pr.estimatedTotal) };
  const res = await prisma.purchaseRfq.updateMany({ where: { id: rfq.id, status: 'OPEN' }, data: { ...recommendation, status: 'PENDING_APPROVAL', approvalChain } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this request for quotation just now; refresh and try again');
  await event(rfq, 'AWARD_SUBMIT', actor, { from: 'OPEN', to: 'PENDING_APPROVAL', comment: `${q.supplierName}, ${money(q.total, rfq.currency)} (${reasons.map((r) => REASON_TEXT[r]).join(', ')}): ${why}`.slice(0, 500) });
  await logActivity({ userId: actor.id, action: 'SUBMIT', entity: 'PurchaseRfq', entityId: rfq.id, metadata: { number: rfq.number, supplier: q.supplierName, total: q.total, reasons } }).catch(() => null);
  if (levels.length) {
    const first = await levelPeople(levels[0], rfq.companyId);
    await tell(first.map((u) => u.id).filter((id) => id !== actor.id), {
      severity: 'ACTION_REQUIRED', title: `Your approval: supplier for ${pr.number} (step 1 of ${levels.length})`,
      message: `${q.supplierName}, ${money(q.total, rfq.currency)}, ${reasons.map((r) => REASON_TEXT[r]).join(' and ')}. ${why}`, link: '/approvals',
    });
    if (approvalChain.emergency) {
      const em = await emergencyPeople(chain, rfq.companyId);
      await tell(em.map((u) => u.id).filter((id) => id !== actor.id), { severity: 'ACTION_REQUIRED', title: `Emergency purchase: supplier for ${pr.number}`, message: `${q.supplierName}, ${money(q.total, rfq.currency)}. As an emergency approver you may approve it ahead of the remaining levels.`, link: '/approvals' });
    }
  }
  await tell([pr.requestedById].filter((u) => u !== actor.id), { title: `${pr.number}: supplier chosen, waiting for approval`, message: `Procurement recommends ${q.supplierName} (${rfq.number}); management approves it before ordering.`, link: requestLink(rfq) });
  return { rfq: await loadRfq(prisma, rfq.id), order: null, approvalNeeded: true, reasons };
}

/* ── Approve, return, reject ─────────────────────────────────────────── */

async function pendingRfq(id) {
  const rfq = await loadRfq(prisma, id);
  if (rfq.status !== 'PENDING_APPROVAL') throw ApiError.conflict('This supplier choice is not waiting for approval');
  return rfq;
}

/** One approval level; the last one raises the purchase order (up to the approved total). */
export async function approveAward(id, user, { note = null, ip = null } = {}) {
  const rfq = await pendingRfq(id);
  const st = (await awardStates([rfq], user)).get(rfq.id);
  if (!st.waitingFor) throw ApiError.conflict('This supplier choice has passed every approval level');
  if (rfq.recommendedById === user.id && user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('You cannot approve a supplier you recommended yourself');
  if (!st.canAct) {
    const already = st.approvals.some((a) => a.by?.id === user.id);
    throw ApiError.forbidden(already
      ? 'You have already approved an earlier level; the next level needs someone else'
      : `This is waiting for ${st.waitingFor.label}${st.waitingFor.people.length ? ` (${st.waitingFor.people.map((p) => p.name).join(', ')})` : ''}`);
  }
  const completesEmergency = !!metaOf(rfq).emergency && !!st.actsAsEmergency;
  const last = completesEmergency || st.done + 1 >= st.total;
  await event(rfq, st.actsAsEmergency ? 'AWARD_APPROVE_EMERGENCY' : 'AWARD_APPROVE_STEP', user, { from: 'PENDING_APPROVAL', to: last ? 'APPROVED' : 'PENDING_APPROVAL', comment: note });
  await logActivity({ userId: user.id, action: 'APPROVE', entity: 'PurchaseRfq', entityId: rfq.id, metadata: { step: st.done + 1, of: st.total, emergency: !!st.actsAsEmergency }, ipAddress: ip }).catch(() => null);
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { number: true, requestedById: true } });
  if (!last) {
    const lvl = st.levels[st.done + 1];
    if (lvl) {
      const people = await levelPeople({ roles: lvl.roles, userIds: lvl.userIds }, rfq.companyId);
      await tell(people.map((u) => u.id).filter((x) => x !== rfq.recommendedById), { severity: 'ACTION_REQUIRED', title: `Your approval: supplier for ${pr?.number} (step ${st.done + 2} of ${st.total})`, message: `${rfq.recommendation || ''}`.slice(0, 300), link: '/approvals' });
    }
    return { rfq: await loadRfq(prisma, rfq.id), order: null };
  }
  // Fully approved: raise the order at the approved price.
  const res = await prisma.purchaseRfq.updateMany({ where: { id: rfq.id, status: 'PENDING_APPROVAL' }, data: { status: 'OPEN', awardApprovedAt: new Date() } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this just now; refresh and try again');
  const fresh = await loadRfq(prisma, rfq.id);
  const q = compareQuotes(fresh).quotes.find((x) => x.id === rfq.recommendedQuoteId);
  let order;
  try {
    order = await placeAward(fresh, q, {
      why: rfq.recommendation, expectedAt: rfq.awardExpectedAt ? rfq.awardExpectedAt.toISOString().slice(0, 10) : null, warehouseId: rfq.awardWarehouseId,
      approvedAmount: metaOf(rfq).amount ?? q.total,
    }, user);
  } catch (e) {
    // The order could not be raised (e.g. the requisition changed): keep it waiting at the last step.
    await prisma.purchaseRfq.update({ where: { id: rfq.id }, data: { status: 'PENDING_APPROVAL', awardApprovedAt: null } });
    throw e;
  }
  await event(fresh, 'AWARD_APPROVED', user, { from: 'PENDING_APPROVAL', to: 'AWARDED', comment: `${order.number} raised${completesEmergency ? ' (approved as an emergency)' : ''}` });
  await tell([rfq.recommendedById, pr?.requestedById].filter((u) => u && u !== user.id), {
    title: `${pr?.number}: supplier approved, ordered from ${q.supplierName}`, message: `Purchase order ${order.number} was raised at ${money(q.total, rfq.currency)}.`, link: requestLink(rfq),
  });
  return { rfq: await loadRfq(prisma, rfq.id), order };
}

/** Send the recommendation back to Procurement (return) or refuse it (reject, which cancels the RFQ; the requisition stays approved). */
export async function returnAward(id, user, { reject = false, reason = null, ip = null } = {}) {
  const rfq = await pendingRfq(id);
  const why = String(reason || '').trim();
  if (!why) throw ApiError.badRequest(reject ? 'Give a reason when rejecting' : 'Say what needs to change');
  const st = (await awardStates([rfq], user)).get(rfq.id);
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { number: true, category: true, requestedById: true } });
  const chain = await chainOf(rfq.companyId, pr?.category);
  const atLevel = st.waitingFor?.people.some((p) => p.id === user.id);
  if (!(atLevel || isEmergency(user, chain) || user.role === 'SUPER_ADMIN')) throw ApiError.forbidden(st.waitingFor ? `Only ${st.waitingFor.label} can return or reject it at this step` : 'Not allowed');
  const to = reject ? 'CANCELLED' : 'OPEN';
  const res = await prisma.purchaseRfq.updateMany({ where: { id: rfq.id, status: 'PENDING_APPROVAL' }, data: { status: to, ...(reject ? { cancelReason: `Supplier choice rejected: ${why}`.slice(0, 300) } : {}) } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this just now; refresh and try again');
  await event(rfq, reject ? 'AWARD_REJECT' : 'AWARD_RETURN', user, { from: 'PENDING_APPROVAL', to, comment: why });
  await logActivity({ userId: user.id, action: reject ? 'REJECT' : 'RETURN', entity: 'PurchaseRfq', entityId: rfq.id, metadata: { reason: why }, ipAddress: ip }).catch(() => null);
  await tell([rfq.recommendedById, reject ? pr?.requestedById : null].filter((u) => u && u !== user.id), {
    severity: 'ACTION_REQUIRED', title: `${pr?.number}: supplier choice ${reject ? 'rejected' : 'sent back'}`, message: `${rfq.number}: ${why}`, link: requestLink(rfq),
  });
  return { rfq: await loadRfq(prisma, rfq.id) };
}

/** Supplier choices waiting for approval, as Approvals inbox items. */
export async function awardInbox(user, { companyId = null } = {}) {
  const rows = await prisma.purchaseRfq.findMany({ where: { status: 'PENDING_APPROVAL', ...(companyId ? { companyId } : {}) }, include: { lines: true, quotes: { include: { lines: true } } }, orderBy: { recommendedAt: 'asc' }, take: 200 });
  if (!rows.length) return [];
  const states = await awardStates(rows, user);
  const prs = await prisma.purchaseRequisition.findMany({ where: { id: { in: rows.map((r) => r.requisitionId) } }, select: { id: true, number: true, category: true, urgency: true, justification: true, estimatedTotal: true } });
  const prOf = new Map(prs.map((p) => [p.id, p]));
  const recs = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.recommendedById).filter(Boolean))] } }, select: { id: true, firstName: true, lastName: true, email: true } });
  const nm = new Map(recs.map((u) => [u.id, nameOf(u)]));
  return rows.map((r) => {
    const pr = prOf.get(r.requisitionId) || {};
    const q = compareQuotes(r).quotes.find((x) => x.id === r.recommendedQuoteId);
    const st = states.get(r.id);
    return {
      id: r.id, kind: 'PURCHASE_AWARD', actionPath: `/approvals/award/${r.id}`, companyId: r.companyId, number: r.number,
      description: `Supplier for ${pr.number}: ${q?.supplierName || '—'}`, justification: r.recommendation,
      category: pr.category, categoryLabel: PURCHASE_CATEGORIES[pr.category] || pr.category, urgency: pr.urgency, isEmergency: pr.urgency === 'EMERGENCY',
      department: 'WORKSHOP_STORES', amount: q?.total ?? null, currency: r.currency, approvedAmount: Number(pr.estimatedTotal || 0), status: r.status, createdAt: r.recommendedAt,
      createdBy: { id: r.recommendedById, name: nm.get(r.recommendedById) || null },
      supplierName: q?.supplierName || null, requisition: { id: pr.id, number: pr.number }, evaluation: r.evaluation || null,
      reasons: st.reasons, reasonText: st.reasons.map((x) => REASON_TEXT[x]),
      ...st,
    };
  }).filter((x) => x.waitingFor);
}

/* ── Quotations and proformas ────────────────────────────────────────── */

export const QUOTE_DOCUMENTS = { QUOTATION: 'Quotation', PROFORMA: 'Proforma invoice', SPECIFICATION: 'Specification', OTHER: 'Other' };

/** Attach a quotation or proforma to a supplier's quote; it also shows on the request's timeline. */
export async function addQuoteDocument(rfqId, quoteId, file, { docType = 'QUOTATION' } = {}, actor) {
  if (!file?.buffer) throw ApiError.badRequest('Choose a file');
  const rfq = await loadRfq(prisma, rfqId);
  if (rfq.status === 'CANCELLED') throw ApiError.conflict('This request for quotation is cancelled');
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { id: true, companyId: true, category: true } });
  if (!quoteRolesFor(pr?.category).includes(actor.role)) throw ApiError.forbidden('Only the procurement team can attach supplier documents');
  const quote = rfq.quotes.find((q) => q.id === quoteId);
  if (!quote) throw ApiError.notFound('Quote not found');
  const type = QUOTE_DOCUMENTS[docType] ? docType : 'OTHER';
  const stored = await storeFile({ buffer: file.buffer, originalName: file.originalname, mimeType: file.mimetype, mediaType: 'other-files' });
  const doc = { name: String(file.originalname || 'document').slice(0, 200), url: stored.url, docType: type, size: file.size || null, at: new Date().toISOString(), by: actor.id };
  await prisma.purchaseQuote.update({ where: { id: quote.id }, data: { documents: [...(Array.isArray(quote.documents) ? quote.documents : []), doc] } });
  await prisma.operationalComment.create({ data: {
    companyId: pr.companyId, entityType: 'PurchaseRequisition', entityId: pr.id, userId: actor.id,
    body: `${QUOTE_DOCUMENTS[type]} from ${quote.supplierName} (${rfq.number}): ${doc.name}`, attachments: [doc],
  } }).catch(() => null);
  return loadRfq(prisma, rfq.id);
}

export { m2 };
