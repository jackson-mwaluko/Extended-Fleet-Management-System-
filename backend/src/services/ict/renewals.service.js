/*
 * ICT ↔ Finance phase 2: subscription and licence renewals, and ICT spend.
 *
 *  - A renewal is a payment request (services/payments): category ICT_SUBSCRIPTION
 *    (software, licences, domains, hosting) or ICT_COMMUNICATIONS (internet, Wi-Fi),
 *    department ICT, source ICT_SUBSCRIPTION:<id>. It goes through Finance's payment
 *    chain to Treasury. Its idempotency key names the renewal date it pays for
 *    (ict-sub:<id>:<YYYY-MM-DD>), so one renewal is asked for once.
 *  - When the request is paid the subscription rolls forward one billing cycle and
 *    shows ACTIVE; if that payment is reversed it rolls back.
 *  - ICT may decline a renewal (the subscription is cancelled) while nothing is approved.
 *  - Subscriptions marked auto-renew have their request raised by the daily sweep,
 *    in the name of an ICT Admin of the company, when the reminder window opens.
 *  - ICT spend: equipment and services received on ICT purchase orders, renewals
 *    paid, what is committed or waiting for approval, renewals due in 90 days, and
 *    the ICT budget (Setting ict.budget.<companyId>) against actual by month.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { companyUsers } from '../approvals/chain.service.js';
import { budgetVsActual, monthsBetween } from '../workshop/reports.service.js';

export const RENEWAL_SOURCE = 'ICT_SUBSCRIPTION';
const ICT_LEADS = ['ICT_ADMIN'];
const DAY = 864e5;
const OPEN_REQUEST = ['DRAFT', 'SUBMITTED', 'RETURNED', 'PENDING_FINANCE_MANAGER', 'APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID'];
const IN_APPROVAL = ['DRAFT', 'SUBMITTED', 'RETURNED', 'PENDING_FINANCE_MANAGER'];
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
const monthOf = (d) => new Date(d).toISOString().slice(0, 7);

/* ── Pure rules ───────────────────────────────────────────────────────── */

/** The date one billing cycle on (MONTHLY, QUARTERLY, SEMI_ANNUAL, ANNUAL — the default — BIENNIAL, WEEKLY). */
export function nextRenewalDate(date, billingCycle) {
  const d = new Date(date);
  const cycle = String(billingCycle || 'ANNUAL').toUpperCase().replace(/[\s-]+/g, '_');
  if (/WEEK/.test(cycle)) return new Date(d.getTime() + 7 * DAY);
  const months = /^MONTH/.test(cycle) ? 1 : /QUARTER/.test(cycle) ? 3 : /SEMI|HALF|BIANNUAL|SIX/.test(cycle) ? 6 : /BIENNIAL|TWO_YEAR|2_YEAR/.test(cycle) ? 24 : 12;
  const out = new Date(d);
  const day = out.getUTCDate();
  out.setUTCMonth(out.getUTCMonth() + months, 1);
  const lastDay = new Date(out);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  out.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return out;
}

/** Internet and Wi-Fi are communications; everything else is software, licences and subscriptions. */
export const renewalCategory = (type) => (['WIFI', 'INTERNET'].includes(String(type || '').toUpperCase()) ? 'ICT_COMMUNICATIONS' : 'ICT_SUBSCRIPTION');
export const renewalDateOf = (sub) => sub.renewalDate || sub.expiryDate || null;
export const renewalKey = (sub) => `ict-sub:${sub.id}:${isoDay(renewalDateOf(sub))}`;
/** The renewal date a request pays for, from its idempotency key. */
export function keyDate(key) {
  const m = /^ict-sub:[^:]+:(\d{4}-\d{2}-\d{2})$/.exec(String(key || ''));
  return m ? m[1] : null;
}
/** A subscription's status from its date (the reminder check uses the same rule). */
export function subscriptionStatus(sub, now = new Date()) {
  const target = renewalDateOf(sub);
  if (!target) return 'ACTIVE';
  const daysLeft = Math.ceil((new Date(target) - now) / DAY);
  if (daysLeft < 0) return 'EXPIRED';
  return daysLeft <= (sub.reminderDaysBefore ?? 30) ? 'EXPIRING_SOON' : 'ACTIVE';
}

/* ── Renewal requests ─────────────────────────────────────────────────── */

async function loadSub(id) {
  const sub = await prisma.subscription.findUnique({ where: { id: String(id) }, include: { vendor: { select: { id: true, name: true } } } });
  if (!sub) throw ApiError.notFound('Subscription not found');
  return sub;
}
const openRequestFor = (sub) => prisma.paymentRequest.findFirst({ where: { sourceRecordType: RENEWAL_SOURCE, sourceRecordId: sub.id, status: { in: OPEN_REQUEST } }, orderBy: { createdAt: 'desc' } });

async function tellIct(companyId, payload, extra = []) {
  const ids = [...new Set([...(await companyUsers(companyId, ICT_LEADS).catch(() => [])).map((u) => u.id), ...extra].filter(Boolean))];
  for (const userId of ids) await notify({ userId, type: 'SUBSCRIPTION_RENEWAL', link: '/ict/renewals', ...payload }).catch(() => null);
}

/** Ask Finance to pay the next renewal. Asking again for the same renewal date returns the request already raised. */
export async function requestRenewal(id, actor, { companyId = null, amount = null, note = null, auto = false } = {}) {
  const sub = await loadSub(id);
  if (sub.status === 'CANCELLED') throw ApiError.badRequest('This subscription is cancelled');
  const due = renewalDateOf(sub);
  if (!due) throw ApiError.badRequest('Set the renewal or expiry date first');
  const company = sub.companyId || companyId;
  if (!company) throw ApiError.badRequest('This subscription is shared by every company: choose the company that pays for it');
  const value = amount != null && amount !== '' ? Number(amount) : Number(sub.cost || 0);
  if (!(value > 0)) throw ApiError.badRequest('Enter the renewal amount (the subscription has no cost set)');
  const key = renewalKey(sub);
  const existing = await prisma.paymentRequest.findFirst({
    where: { sourceRecordType: RENEWAL_SOURCE, sourceRecordId: sub.id, deletedAt: null, OR: [{ idempotencyKey: key }, { idempotencyKey: { startsWith: `${key}:` } }] },
    orderBy: { createdAt: 'desc' },
  });
  if (existing && existing.status !== 'CANCELLED' && existing.status !== 'REJECTED') return { request: existing, created: false };
  const { createPaymentRequest } = await import('../payments/paymentRequest.service.js');
  const attemptKey = existing ? `${key}:${existing.id}` : key;
  try {
    const request = await createPaymentRequest({
      companyId: company, category: renewalCategory(sub.type),
      source: { type: RENEWAL_SOURCE, id: sub.id, label: sub.name, department: 'ICT', expiryBeforeRenewal: sub.expiryDate ? new Date(sub.expiryDate).toISOString() : null },
      description: `Renewal: ${sub.name}${sub.seats ? ` (${sub.seats} seats)` : ''} · ${String(sub.billingCycle || 'annual').toLowerCase()} · due ${isoDay(due)}`,
      justification: [auto ? 'Raised automatically: the subscription is set to renew automatically.' : null, note].filter(Boolean).join(' ') || null,
      amount: value, currency: 'TZS', dueDate: due, payee: sub.vendor?.name || sub.provider || null,
      actor, idempotencyKey: attemptKey,
    });
    return { request, created: true };
  } catch (err) {
    if (err.code !== 'P2002') throw err;
    const alreadyRaised = await prisma.paymentRequest.findUnique({ where: { idempotencyKey: attemptKey } });
    if (!alreadyRaised) throw err;
    return { request: alreadyRaised, created: false };
  }
}

/** A renewal request was paid in full: move the subscription on one billing cycle. */
export async function onRenewalPaid(request) {
  if (request?.sourceRecordType !== RENEWAL_SOURCE || !request.sourceRecordId) return null;
  try {
    const sub = await prisma.subscription.findUnique({ where: { id: request.sourceRecordId } });
    const paidFor = keyDate(String(request.idempotencyKey || '').split(':').slice(0, 3).join(':'));
    if (!sub || !paidFor || isoDay(renewalDateOf(sub)) !== paidFor) return null; // already moved on, or edited by hand
    const next = nextRenewalDate(paidFor, sub.billingCycle);
    const data = { renewalDate: next, ...(sub.expiryDate ? { expiryDate: nextRenewalDate(sub.expiryDate, sub.billingCycle) } : {}) };
    data.status = subscriptionStatus({ ...sub, ...data });
    const moved = await prisma.subscription.updateMany({ where: { id: sub.id, updatedAt: sub.updatedAt }, data });
    if (moved.count && request.companyId) {
      await tellIct(request.companyId, { severity: 'INFO', title: `Renewed: ${sub.name}`, message: `${request.number} was paid. ${sub.name} now renews on ${isoDay(next)}.` });
    }
    return moved.count ? { renewalDate: next } : null;
  } catch (err) {
    logger.warn({ err: err.message, request: request.id }, 'Subscription not rolled forward');
    return null;
  }
}

/** A paid renewal's payment was reversed: put the subscription back to the date it was paid for. */
export async function onRenewalPaymentReversed(request) {
  if (request?.sourceRecordType !== RENEWAL_SOURCE || !request.sourceRecordId) return null;
  const sub = await prisma.subscription.findUnique({ where: { id: request.sourceRecordId } }).catch(() => null);
  const paidFor = keyDate(String(request.idempotencyKey || '').split(':').slice(0, 3).join(':'));
  if (!sub || !paidFor) return null;
  const rolled = nextRenewalDate(paidFor, sub.billingCycle);
  if (isoDay(renewalDateOf(sub)) !== isoDay(rolled)) return null;
  const back = new Date(`${paidFor}T00:00:00.000Z`);
  const data = { renewalDate: back };
  if (sub.expiryDate) {
    const originalExpiry = request.riskFlags?.ictExpiryBeforeRenewal;
    if (originalExpiry && isoDay(sub.expiryDate) === isoDay(nextRenewalDate(originalExpiry, sub.billingCycle))) {
      data.expiryDate = new Date(originalExpiry);
    } else if (!Object.hasOwn(request.riskFlags || {}, 'ictExpiryBeforeRenewal') && isoDay(sub.expiryDate) === isoDay(rolled)) {
      data.expiryDate = back;
    }
  }
  data.status = subscriptionStatus({ ...sub, ...data });
  const moved = await prisma.subscription.updateMany({ where: { id: sub.id, updatedAt: sub.updatedAt }, data }).catch(() => null);
  return moved?.count ? { renewalDate: back } : null;
}

/** Don't renew: the subscription is cancelled. Refused once Finance has approved the payment. */
export async function declineRenewal(id, actor, { reason } = {}) {
  const sub = await loadSub(id);
  const why = String(reason || '').trim();
  if (why.length < 3) throw ApiError.badRequest('Say why it will not be renewed');
  const open = await openRequestFor(sub);
  if (open && !IN_APPROVAL.includes(open.status)) throw ApiError.conflict(`${open.number} is already approved: ask Finance to cancel it first`);
  if (open) {
    // Cancelled in the actor's own name: the requester, or Finance management (cancelPaymentRequest checks).
    const { cancelPaymentRequest } = await import('../payments/paymentRequest.service.js');
    await cancelPaymentRequest(open.id, actor, { reason: `Not renewing: ${why}` }).catch((err) => {
      if (err.statusCode === 403) throw ApiError.forbidden(`${open.number} was raised by someone else: they or Finance must cancel it first`);
      throw err;
    });
  }
  const notes = [sub.notes, `Not renewed (${isoDay(new Date())}): ${why}`].filter(Boolean).join('\n').slice(0, 4000);
  return prisma.subscription.update({ where: { id: sub.id }, data: { status: 'CANCELLED', autoRenew: false, notes } });
}

/** Renewals due within `days` (or overdue), each with its latest renewal request. */
export async function renewalsBoard(companyWhere = {}, { days = 90, now = new Date() } = {}) {
  const until = new Date(now.getTime() + days * DAY);
  const subs = await prisma.subscription.findMany({
    where: { status: { not: 'CANCELLED' }, OR: [{ renewalDate: { lte: until } }, { renewalDate: null, expiryDate: { lte: until } }], ...companyWhere },
    include: { vendor: { select: { id: true, name: true } } }, orderBy: { renewalDate: 'asc' }, take: 500,
  });
  const requests = subs.length ? await prisma.paymentRequest.findMany({
    where: { sourceRecordType: RENEWAL_SOURCE, sourceRecordId: { in: subs.map((s) => s.id) } }, orderBy: { createdAt: 'desc' },
    select: { id: true, number: true, status: true, totalAmount: true, paidAmount: true, dueDate: true, sourceRecordId: true, idempotencyKey: true, createdAt: true },
  }) : [];
  const latest = new Map();
  for (const r of requests) if (!latest.has(r.sourceRecordId)) latest.set(r.sourceRecordId, r);
  return subs.map((s) => {
    const due = renewalDateOf(s);
    const req = latest.get(s.id) || null;
    const forThisRenewal = req && keyDate(String(req.idempotencyKey || '').split(':').slice(0, 3).join(':')) === (due ? isoDay(due) : null);
    return {
      id: s.id, name: s.name, type: s.type, provider: s.provider, vendor: s.vendor?.name || null, seats: s.seats, cost: s.cost != null ? Number(s.cost) : null,
      billingCycle: s.billingCycle, renewalDate: due, autoRenew: s.autoRenew, status: s.status, companyId: s.companyId,
      daysLeft: due ? Math.ceil((new Date(due) - now) / DAY) : null, category: renewalCategory(s.type),
      request: forThisRenewal ? { ...req, totalAmount: Number(req.totalAmount), paidAmount: Number(req.paidAmount) } : null,
    };
  });
}

/** Daily: raise the renewal request of auto-renewing subscriptions whose reminder window has opened. */
export async function runIctRenewalSweep({ now = new Date() } = {}) {
  const subs = await prisma.subscription.findMany({ where: { autoRenew: true, status: { not: 'CANCELLED' }, companyId: { not: null }, cost: { gt: 0 } } });
  let raised = 0;
  for (const s of subs) {
    const due = renewalDateOf(s);
    if (!due) continue;
    const daysLeft = Math.ceil((new Date(due) - now) / DAY);
    if (daysLeft > (s.reminderDaysBefore ?? 30)) continue;
    if (await prisma.paymentRequest.findFirst({ where: { idempotencyKey: renewalKey(s) }, select: { id: true } })) continue;
    const [admin] = await companyUsers(s.companyId, ICT_LEADS).catch(() => []);
    if (!admin) continue;
    try {
      await requestRenewal(s.id, admin, { auto: true });
      raised += 1;
    } catch (err) {
      logger.warn({ err: err.message, subscription: s.id }, 'Automatic renewal request not raised');
    }
  }
  return { raised };
}

/* ── ICT spend and budget ─────────────────────────────────────────────── */

export const ictBudgetKey = (companyId) => `ict.budget.${companyId}`;
export async function getIctBudget(companyId) {
  const row = await prisma.setting.findUnique({ where: { key: ictBudgetKey(companyId) } }).catch(() => null);
  try { return row?.value ? JSON.parse(row.value) : null; } catch { return null; }
}
export async function saveIctBudget(companyId, input = {}, actor) {
  const months = {};
  for (const [k, v] of Object.entries(input.months || {})) {
    if (!/^\d{4}-\d{2}$/.test(k)) throw ApiError.badRequest('Months are YYYY-MM');
    if (v === '' || v == null) continue;
    if (!(Number(v) >= 0)) throw ApiError.badRequest(`The budget for ${k} must be zero or more`);
    months[k] = Number(v);
  }
  const monthly = input.monthly === '' || input.monthly == null ? null : Number(input.monthly);
  if (monthly != null && !(monthly >= 0)) throw ApiError.badRequest('The monthly budget must be zero or more');
  const value = { currency: input.currency || 'TZS', monthly, months, updatedById: actor?.id || null, updatedAt: new Date().toISOString() };
  const json = JSON.stringify(value);
  await prisma.setting.upsert({ where: { key: ictBudgetKey(companyId) }, create: { key: ictBudgetKey(companyId), value: json }, update: { value: json } });
  return value;
}

const ACCOUNT_LABEL = {
  IT_EQUIPMENT: 'IT equipment (capitalised)', IT_SOFTWARE_EXPENSE: 'Software, licences & subscriptions',
  IT_COMMUNICATIONS_EXPENSE: 'Internet & communications', IT_SUPPLIES_EXPENSE: 'IT supplies, accessories & repairs',
};
const CATEGORY_ACCOUNT = { ICT_SUBSCRIPTION: 'IT_SOFTWARE_EXPENSE', ICT_COMMUNICATIONS: 'IT_COMMUNICATIONS_EXPENSE' };

/** ICT spend for a company and period (amounts in the company's TZS; other currencies listed apart). */
export async function ictSpend(companyId, { from = null, to = null, now = new Date() } = {}) {
  const end = to ? new Date(to) : now;
  const start = from ? new Date(from) : new Date(Date.UTC(end.getUTCFullYear(), 0, 1));
  if (!(start < end)) throw ApiError.badRequest('The period must start before it ends');
  const ictOrder = { requisition: { category: 'ICT' } };
  const [receipts, paidRenewals, openOrders, openPrs, renewalRequests, upcoming, budget] = await Promise.all([
    prisma.goodsReceipt.findMany({ where: { companyId, receivedAt: { gte: start, lte: end }, order: ictOrder }, include: { lines: true } }),
    prisma.paymentRequest.findMany({ where: { companyId, sourceRecordType: RENEWAL_SOURCE, status: { in: ['PAID', 'PARTIALLY_PAID'] }, paymentDate: { gte: start, lte: end } }, select: { paidAmount: true, currency: true, paymentDate: true, riskFlags: true } }),
    prisma.purchaseOrder.findMany({ where: { companyId, status: { in: ['ISSUED', 'PARTIALLY_RECEIVED'] }, ...ictOrder }, include: { lines: true } }),
    prisma.purchaseRequisition.findMany({ where: { companyId, category: 'ICT', status: { in: ['SUBMITTED', 'RETURNED'] } }, select: { estimatedTotal: true } }),
    prisma.paymentRequest.findMany({ where: { companyId, sourceRecordType: RENEWAL_SOURCE, status: { in: OPEN_REQUEST } }, select: { status: true, outstandingAmount: true } }),
    renewalsBoard({ OR: [{ companyId }, { allCompanies: true }] }, { days: 90, now }),
    getIctBudget(companyId),
  ]);
  const byAccount = new Map();
  const add = (key, amount) => byAccount.set(key, r2((byAccount.get(key) || 0) + amount));
  const spentByMonth = new Map();
  const addMonth = (d, amount) => spentByMonth.set(monthOf(d), (spentByMonth.get(monthOf(d)) || 0) + amount);
  for (const g of receipts) {
    if (g.currency && g.currency !== 'TZS') continue;
    for (const l of g.lines) { add(l.postingKey || 'COST:OTHER', Number(l.totalCost || 0)); addMonth(g.receivedAt, Number(l.totalCost || 0)); }
  }
  for (const p of paidRenewals) {
    if (p.currency && p.currency !== 'TZS') continue;
    const account = CATEGORY_ACCOUNT[p.riskFlags?.category] || 'IT_SOFTWARE_EXPENSE';
    add(account, Number(p.paidAmount || 0)); addMonth(p.paymentDate, Number(p.paidAmount || 0));
  }
  const onOrder = r2(openOrders.reduce((s, o) => s + o.lines.reduce((t, l) => t + Math.max(0, Number(l.quantity) - Number(l.receivedQty || 0)) * Number(l.unitCost), 0), 0));
  const renewalsToPay = r2(renewalRequests.filter((r) => !IN_APPROVAL.includes(r.status)).reduce((s, r) => s + Number(r.outstandingAmount || 0), 0));
  const inApproval = r2(openPrs.reduce((s, p) => s + Number(p.estimatedTotal || 0), 0) + renewalRequests.filter((r) => IN_APPROVAL.includes(r.status)).reduce((s, r) => s + Number(r.outstandingAmount || 0), 0));
  const months = monthsBetween(start, end);
  const total = r2([...byAccount.values()].reduce((s, v) => s + v, 0));
  return {
    period: { from: start, to: end }, currency: 'TZS',
    summary: {
      spent: total, capitalised: byAccount.get('IT_EQUIPMENT') || 0, expensed: r2(total - (byAccount.get('IT_EQUIPMENT') || 0)),
      onOrder, renewalsToPay, inApproval,
      renewalsDue90: r2(upcoming.filter((u) => !u.request || IN_APPROVAL.includes(u.request.status)).reduce((s, u) => s + (u.cost || 0), 0)),
    },
    byAccount: [...byAccount.entries()].map(([key, amount]) => ({ key, label: ACCOUNT_LABEL[key] || key, amount })).sort((a, b) => b.amount - a.amount),
    upcomingRenewals: upcoming,
    budget: { setting: budget, ...budgetVsActual(budget, months, spentByMonth) },
  };
}

export default { requestRenewal, onRenewalPaid, onRenewalPaymentReversed, declineRenewal, renewalsBoard, runIctRenewalSweep, ictSpend, getIctBudget, saveIctBudget, nextRenewalDate, renewalCategory, keyDate, subscriptionStatus };
