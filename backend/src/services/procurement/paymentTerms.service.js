/*
 * Centralized procurement, phase 3: the supplier's payment terms.
 *
 * A payment plan is stored on the supplier's quote and on the purchase order
 * (JSON, normalised by normalisePlan):
 *   FULL_ADVANCE   everything before delivery
 *   PART_ADVANCE   advancePct before delivery, the balance on delivery or creditDays after it
 *   ON_DELIVERY    everything on delivery
 *   CREDIT         everything creditDays (30, 60, 90 or any) after delivery
 *   INSTALMENTS / CUSTOM  milestones: { label, pct, trigger, days?, date? } adding up to 100%,
 *                  trigger ON_ORDER | ON_DELIVERY | AFTER_DELIVERY (days) | ON_DATE (date)
 *
 * What Finance gets:
 *  - Each part due before delivery (ON_ORDER) or on a fixed date (ON_DATE) is a
 *    payment request (category SUPPLIER_ADVANCE) raised when the order is placed:
 *    approved → Dr Supplier advances, Cr AP; paid → Dr AP, Cr bank.
 *  - Parts due on or after delivery are paid against the supplier's bill. When a
 *    bill for the order is approved, advances already paid are applied to it as a
 *    supplier payment of method ADVANCE: Dr AP, Cr Supplier advances.
 *  - supplierObligations: every order still owing the supplier, with its schedule,
 *    what is requested, paid, billed and outstanding, until settled.
 *  - forecastParts: the order's unpaid parts on their expected dates, for the cash forecast.
 */
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';

const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();
const DAY = 864e5;
const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const money = (amount, currency) => `${currency || 'TZS'} ${Number(amount || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export const PLAN_TYPES = {
  FULL_ADVANCE: 'Full payment in advance',
  PART_ADVANCE: 'Part advance, balance later',
  ON_DELIVERY: 'Payment on delivery',
  CREDIT: 'Credit after delivery',
  INSTALMENTS: 'Instalments',
  CUSTOM: 'Custom arrangement',
};
export const TRIGGERS = { ON_ORDER: 'On order (advance)', ON_DELIVERY: 'On delivery', AFTER_DELIVERY: 'Days after delivery', ON_DATE: 'On a date' };
/** Parts paid ahead of (or apart from) the bill, as advance payment requests. */
export const ADVANCE_TRIGGERS = ['ON_ORDER', 'ON_DATE'];
const STANDARD_CREDIT = [30, 60, 90];

const intOr = (v, d = null) => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Math.round(Number(v)));

/**
 * A plan from a form or a stored value (pure). Throws a 400 for anything that
 * does not add up. Returns null when no plan is given.
 */
export function normalisePlan(input) {
  if (!input || typeof input !== 'object' || !input.type) return null;
  const type = String(input.type).toUpperCase();
  if (!PLAN_TYPES[type]) throw ApiError.badRequest('Choose the payment terms');
  const creditDays = intOr(input.creditDays);
  if (creditDays != null && (creditDays < 0 || creditDays > 365)) throw ApiError.badRequest('Credit must be 0 to 365 days');
  const notes = input.notes ? String(input.notes).slice(0, 300) : null;
  if (type === 'FULL_ADVANCE' || type === 'ON_DELIVERY') return { type, notes };
  if (type === 'CREDIT') {
    if (!creditDays) throw ApiError.badRequest('Enter the days of credit (for example 30, 60 or 90)');
    return { type, creditDays, notes };
  }
  if (type === 'PART_ADVANCE') {
    const advancePct = Number(input.advancePct);
    if (!Number.isFinite(advancePct) || advancePct <= 0 || advancePct >= 100) throw ApiError.badRequest('The advance is between 1% and 99% of the order');
    return { type, advancePct: Math.round(advancePct * 100) / 100, creditDays: creditDays || 0, notes };
  }
  // INSTALMENTS / CUSTOM
  const rows = (Array.isArray(input.milestones) ? input.milestones : []).slice(0, 24);
  if (!rows.length) throw ApiError.badRequest('Add the instalments');
  const milestones = rows.map((m, i) => {
    const pct = Number(m.pct);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw ApiError.badRequest(`Instalment ${i + 1}: enter its share of the order (1–100%)`);
    const trigger = String(m.trigger || '').toUpperCase();
    if (!TRIGGERS[trigger]) throw ApiError.badRequest(`Instalment ${i + 1}: say when it is due`);
    const days = trigger === 'AFTER_DELIVERY' ? intOr(m.days) : null;
    if (trigger === 'AFTER_DELIVERY' && (days == null || days < 0 || days > 365)) throw ApiError.badRequest(`Instalment ${i + 1}: enter the days after delivery`);
    const date = trigger === 'ON_DATE' ? (m.date ? new Date(m.date) : null) : null;
    if (trigger === 'ON_DATE' && (!date || Number.isNaN(date.getTime()))) throw ApiError.badRequest(`Instalment ${i + 1}: enter the date`);
    return { label: String(m.label || `Instalment ${i + 1}`).slice(0, 80), pct: Math.round(pct * 100) / 100, trigger, ...(days != null ? { days } : {}), ...(date ? { date: iso(date) } : {}) };
  });
  const sum = milestones.reduce((t, m) => t + m.pct, 0);
  if (Math.abs(sum - 100) > 0.01) throw ApiError.badRequest(`The instalments add up to ${Math.round(sum * 100) / 100}%: they must make 100%`);
  return { type, milestones, notes };
}

/** The parts of a plan, adding up to 100% (pure). */
export function scheduleOf(plan) {
  if (!plan) return [];
  switch (plan.type) {
    case 'FULL_ADVANCE': return [{ label: 'Full advance', pct: 100, trigger: 'ON_ORDER' }];
    case 'ON_DELIVERY': return [{ label: 'On delivery', pct: 100, trigger: 'ON_DELIVERY' }];
    case 'CREDIT': return [{ label: `${plan.creditDays} days credit`, pct: 100, trigger: 'AFTER_DELIVERY', days: plan.creditDays }];
    case 'PART_ADVANCE': return [
      { label: `${plan.advancePct}% advance`, pct: plan.advancePct, trigger: 'ON_ORDER' },
      plan.creditDays
        ? { label: `Balance ${plan.creditDays} days after delivery`, pct: Math.round((100 - plan.advancePct) * 100) / 100, trigger: 'AFTER_DELIVERY', days: plan.creditDays }
        : { label: 'Balance on delivery', pct: Math.round((100 - plan.advancePct) * 100) / 100, trigger: 'ON_DELIVERY' },
    ];
    default: return (plan.milestones || []).map((m) => ({ ...m }));
  }
}

/** The plan in words, for the order, the quote and Finance (pure). */
export function describePlan(plan) {
  if (!plan) return null;
  const part = (m) => (m.trigger === 'ON_ORDER' ? `${m.pct}% in advance`
    : m.trigger === 'ON_DELIVERY' ? `${m.pct}% on delivery`
      : m.trigger === 'AFTER_DELIVERY' ? `${m.pct}% ${m.days} days after delivery`
        : `${m.pct}% on ${m.date}`);
  let text;
  if (plan.type === 'FULL_ADVANCE') text = 'Full payment in advance';
  else if (plan.type === 'ON_DELIVERY') text = 'Payment on delivery';
  else if (plan.type === 'CREDIT') text = `${plan.creditDays} days credit after delivery${STANDARD_CREDIT.includes(plan.creditDays) ? '' : ''}`;
  else if (plan.type === 'PART_ADVANCE') text = `${plan.advancePct}% advance, balance ${plan.creditDays ? `${plan.creditDays} days after delivery` : 'on delivery'}`;
  else text = `${plan.type === 'CUSTOM' ? 'Custom' : 'Instalments'}: ${scheduleOf(plan).map(part).join(', ')}`;
  return `${text}${plan.notes ? ` (${plan.notes})` : ''}`.slice(0, 200);
}

/**
 * Effective days of credit a plan gives, for scoring quotes (pure): each part's
 * share × its days after delivery; money in advance counts as -30 days.
 */
export function planCreditDays(plan) {
  const parts = scheduleOf(plan);
  if (!parts.length) return null;
  return Math.round(parts.reduce((t, m) => t + (m.pct / 100) * (m.trigger === 'ON_ORDER' ? -30 : m.trigger === 'AFTER_DELIVERY' ? m.days : 0), 0) * 10) / 10;
}

/** When a part falls due (pure): on order → issue date; delivery-based → received, else expected (else issue + 30 days). */
export function dueDateOf(part, { issuedAt, expectedAt = null, receivedAt = null }) {
  if (part.trigger === 'ON_ORDER') return new Date(issuedAt);
  if (part.trigger === 'ON_DATE') return new Date(part.date);
  const delivery = receivedAt || expectedAt || new Date(new Date(issuedAt).getTime() + 30 * DAY);
  return new Date(new Date(delivery).getTime() + (part.trigger === 'AFTER_DELIVERY' ? (part.days || 0) * DAY : 0));
}

/** Amounts of each part of an order (pure): the last part takes the rounding. */
export function partAmounts(total, parts) {
  let left = D(total);
  return parts.map((p, i) => {
    const amount = i === parts.length - 1 ? m2(left) : m2(D(total).mul(p.pct).div(100));
    left = left.minus(amount);
    return amount;
  });
}

/** The due date of a supplier bill on an order (pure): its first part due on or after delivery. */
export function billDueDate(plan, { issuedAt, expectedAt = null, receivedAt = null, billDate = new Date() }) {
  const after = scheduleOf(plan).filter((p) => !ADVANCE_TRIGGERS.includes(p.trigger));
  if (!after.length) return null;
  const dates = after.map((p) => dueDateOf(p, { issuedAt, expectedAt, receivedAt: receivedAt || billDate }));
  return new Date(Math.min(...dates.map((d) => d.getTime())));
}

/* ── Advances ────────────────────────────────────────────────────────── */

/**
 * Raise a payment request for each advance part of a new order (best effort: an
 * order is never undone because a request could not be raised; Finance is told).
 * Returns the requests raised and any errors.
 */
export async function raiseAdvanceRequests(order, actor) {
  const plan = order.paymentPlan;
  const parts = scheduleOf(plan);
  const amounts = partAmounts(order.total, parts);
  const raised = [];
  const errors = [];
  const { createPaymentRequest } = await import('../payments/paymentRequest.service.js');
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i];
    if (!ADVANCE_TRIGGERS.includes(p.trigger) || !(amounts[i] > 0)) continue;
    try {
      const r = await createPaymentRequest({
        companyId: order.companyId, category: 'SUPPLIER_ADVANCE',
        source: { type: 'PURCHASE_ORDER', id: order.id, label: `${order.number} · ${p.label}` },
        description: `${p.trigger === 'ON_ORDER' ? 'Advance' : p.label} to ${order.supplierName} for ${order.number} (${p.pct}%)`,
        justification: `Payment terms agreed with the supplier: ${describePlan(plan)}.`,
        amount: amounts[i], currency: order.currency, dueDate: iso(dueDateOf(p, { issuedAt: order.issuedAt || new Date(), expectedAt: order.expectedAt })),
        payee: order.supplierName, actor, idempotencyKey: `po-advance:${order.id}:${i}`, purchaseOrderNumber: order.number,
      });
      raised.push({ id: r.id, number: r.number, amount: amounts[i], label: p.label });
    } catch (e) {
      errors.push(`${p.label}: ${e.message}`);
    }
  }
  return { raised, errors };
}

/** Finance and Procurement are told the terms of every order, and what was raised. */
export async function tellFinanceOfTerms(order, { raised = [], errors = [] }) {
  const finance = await prisma.user.findMany({
    where: { isActive: true, role: { in: ['FINANCE_MANAGER', 'FINANCE_OFFICER'] }, OR: [{ companyId: order.companyId }, { companyId: null }] },
    select: { id: true },
  }).catch(() => []);
  const terms = describePlan(order.paymentPlan) || order.paymentTerms || 'No terms recorded';
  const message = `${order.supplierName} · ${money(order.total, order.currency)} · ${terms}.${raised.length ? ` Advance payment request${raised.length > 1 ? 's' : ''} raised: ${raised.map((r) => `${r.number} (${money(r.amount, order.currency)})`).join(', ')}.` : ''}${errors.length ? ` Could not raise: ${errors.join('; ')}` : ''}`;
  for (const u of finance) {
    await notify({ userId: u.id, type: 'PROCUREMENT', severity: errors.length ? 'ACTION_REQUIRED' : 'INFO', title: `New purchase order ${order.number}: payment terms`, message, link: '/finance/supplier-obligations' }).catch(() => null);
  }
}

/** Advances paid on an order (payment requests of category SUPPLIER_ADVANCE), and what is already applied to its bills. */
async function advancesFor(companyId, orderNumbers, client = prisma) {
  if (!orderNumbers.length) return { requests: [], applied: [] };
  const [requests, applied] = await Promise.all([
    client.paymentRequest.findMany({
      where: { companyId, purchaseOrderNumber: { in: orderNumbers }, deletedAt: null, status: { notIn: ['CANCELLED', 'REJECTED'] } },
      select: { id: true, number: true, status: true, totalAmount: true, paidAmount: true, outstandingAmount: true, dueDate: true, paymentDate: true, purchaseOrderNumber: true, riskFlags: true, description: true },
    }),
    client.finSupplierPayment.findMany({ where: { companyId, method: 'ADVANCE', reversedAt: null, bill: { purchaseOrderRef: { in: orderNumbers } } }, select: { amount: true, bill: { select: { purchaseOrderRef: true } } } }),
  ]);
  return { requests: requests.filter((r) => r.riskFlags?.category === 'SUPPLIER_ADVANCE'), applied };
}

export async function lockSupplierOrder(tx, companyId, orderNumber) {
  await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE "companyId" = ${companyId} AND number = ${orderNumber} FOR UPDATE`;
}

export async function assertAdvanceCanReverse(tx, companyId, orderNumber, amount) {
  const { requests, applied } = await advancesFor(companyId, [orderNumber], tx);
  const remaining = requests.reduce((total, request) => total.plus(request.paidAmount), D(0)).minus(amount);
  const allocated = applied.reduce((total, payment) => total.plus(payment.amount), D(0));
  if (remaining.lt(allocated)) throw ApiError.conflict('Reverse the advance allocation from the supplier bill before reversing this payment');
}

/**
 * Apply advances already paid on the bill's order to the bill (when it is
 * approved): a supplier payment of method ADVANCE, Dr AP, Cr Supplier advances.
 * Returns the amount applied (0 when nothing to apply).
 */
export async function applyAdvancesToBill(tx, bill, user, { nextNumber, settledStatus }) {
  if (!bill.purchaseOrderRef) return 0;
  const { requests, applied } = await advancesFor(bill.companyId, [bill.purchaseOrderRef], tx);
  const paid = requests.reduce((t, r) => t.plus(D(r.paidAmount)), D(0));
  const used = applied.reduce((t, a) => t.plus(D(a.amount)), D(0));
  const amount = m2(Decimal.min(paid.minus(used), D(bill.amount).minus(D(bill.amountPaid))));
  if (!(amount > 0)) return 0;
  const paidAt = new Date();
  await tx.finSupplierPayment.create({ data: {
    companyId: bill.companyId, number: await nextNumber(tx, 'finSupplierPayment', bill.companyId, 'PAY', paidAt), billId: bill.id,
    amount, currency: bill.currency, paidAt, method: 'ADVANCE', reference: `Advance on ${bill.purchaseOrderRef}`, accountId: null, createdById: user.id,
  } });
  const total = m2(D(bill.amountPaid).plus(amount));
  await tx.finSupplierBill.update({ where: { id: bill.id }, data: { amountPaid: total, status: settledStatus(bill.amount, total, { openStatus: 'APPROVED', partStatus: 'PARTIALLY_PAID', paidStatus: 'PAID' }) } });
  return amount;
}

/* ── What Finance sees ───────────────────────────────────────────────── */

const LIVE_BILL = ['SUBMITTED', 'VERIFIED', 'APPROVED', 'PARTIALLY_PAID', 'PAID'];

/**
 * One order's obligations (pure): each part with its amount, due date and how
 * far it is paid, and the totals. Advance parts are matched to their requests
 * in order; the other parts are covered by bill payments, oldest part first.
 */
export function orderObligations(order, { requests = [], bills = [], receivedAt = null, now = new Date() }) {
  const plan = order.paymentPlan || null;
  const parts = plan ? scheduleOf(plan) : [{ label: order.paymentTerms || 'Against the bill', pct: 100, trigger: 'AFTER_DELIVERY', days: 30, assumed: true }];
  const amounts = partAmounts(order.total, parts);
  const advanceReqs = [...requests].sort((a, b) => String(a.number).localeCompare(String(b.number)));
  const liveBills = bills.filter((b) => LIVE_BILL.includes(b.status));
  const billed = liveBills.reduce((t, b) => t.plus(D(b.amount)), D(0));
  const billCash = liveBills.reduce((t, b) => t.plus(D(b.cashPaid ?? b.amountPaid)), D(0)); // excluding advances applied
  let billPool = billCash;
  let advIdx = 0;
  const rows = parts.map((p, i) => {
    const due = dueDateOf(p, { issuedAt: order.issuedAt || order.createdAt, expectedAt: order.expectedAt, receivedAt });
    const base = { label: p.label, pct: p.pct, trigger: p.trigger, amount: amounts[i], dueDate: iso(due) };
    if (ADVANCE_TRIGGERS.includes(p.trigger)) {
      const r = advanceReqs[advIdx++];
      const paid = r ? Number(r.paidAmount || 0) : 0;
      return { ...base, kind: 'ADVANCE', request: r ? { id: r.id, number: r.number, status: r.status } : null, paid: m2(paid), outstanding: m2(Math.max(0, amounts[i] - paid)),
        status: !r ? 'NOT_RAISED' : paid >= amounts[i] - 0.005 ? 'PAID' : paid > 0 ? 'PART_PAID' : ['APPROVED', 'READY_FOR_PAYMENT'].includes(r.status) ? 'APPROVED' : 'REQUESTED' };
    }
    const take = Decimal.min(billPool, D(amounts[i]));
    billPool = billPool.minus(take);
    const paid = m2(take);
    return { ...base, kind: 'BILL', paid, outstanding: m2(amounts[i] - paid), status: paid >= amounts[i] - 0.005 ? 'PAID' : paid > 0 ? 'PART_PAID' : billed.gt(0) ? 'BILLED' : receivedAt ? 'TO_BILL' : 'NOT_DUE' };
  });
  const paid = rows.reduce((t, r) => t + r.paid, 0);
  const outstanding = m2(Number(order.total) - paid);
  const overdue = rows.filter((r) => r.outstanding > 0.005 && r.dueDate && new Date(r.dueDate) < new Date(new Date(now).toDateString()));
  const advancePaid = rows.filter((r) => r.kind === 'ADVANCE').reduce((t, r) => t + r.paid, 0);
  return {
    terms: describePlan(plan) || order.paymentTerms || null, structured: !!plan, rows,
    total: Number(order.total), billed: m2(billed), paid: m2(paid), outstanding: Math.max(0, outstanding),
    advancePaid: m2(advancePaid), overdue: m2(overdue.reduce((t, r) => t + r.outstanding, 0)),
    nextDue: rows.find((r) => r.outstanding > 0.005) || null,
    // A cancelled order with an advance paid: money the supplier must refund or credit.
    toRecover: order.status === 'CANCELLED' ? m2(advancePaid) : 0,
  };
}

/** Every order still owing the supplier (or holding an advance to recover), for Finance. */
export async function supplierObligations(companyWhere, { now = new Date() } = {}) {
  const orders = await prisma.purchaseOrder.findMany({
    where: { ...companyWhere, status: { in: ['ISSUED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'] } },
    select: { id: true, companyId: true, number: true, supplierName: true, vendorId: true, status: true, total: true, currency: true, expectedAt: true, issuedAt: true, createdAt: true, paymentTerms: true, paymentPlan: true, requisitionId: true, receipts: { select: { receivedAt: true }, orderBy: { receivedAt: 'desc' }, take: 1 } },
    orderBy: { issuedAt: 'desc' }, take: 1000,
  });
  if (!orders.length) return [];
  const numbers = orders.map((o) => o.number);
  const byCompany = new Map();
  for (const o of orders) byCompany.set(o.companyId, [...(byCompany.get(o.companyId) || []), o.number]);
  const advancesByCompany = new Map(await Promise.all([...byCompany].map(async ([companyId, nums]) => [companyId, await advancesFor(companyId, nums)])));
  const bills = await prisma.finSupplierBill.findMany({ where: { ...companyWhere, purchaseOrderRef: { in: numbers } }, select: { id: true, companyId: true, number: true, status: true, amount: true, amountPaid: true, dueDate: true, purchaseOrderRef: true } });
  const prs = await prisma.purchaseRequisition.findMany({ where: { id: { in: orders.map((o) => o.requisitionId).filter(Boolean) } }, select: { id: true, number: true, requestingDepartment: true } }).catch(() => []);
  const prOf = new Map(prs.map((p) => [p.id, p]));
  const out = [];
  for (const o of orders) {
    const { requests, applied } = advancesByCompany.get(o.companyId);
    const myBills = bills.filter((b) => b.companyId === o.companyId && b.purchaseOrderRef === o.number);
    const liveBills = myBills.filter((b) => LIVE_BILL.includes(b.status));
    // Bill payments made from advances are counted with the advance, not twice.
    const used = applied.filter((a) => a.bill.purchaseOrderRef === o.number).reduce((total, a) => total.plus(a.amount), D(0));
    const cash = liveBills.reduce((t, b) => t.plus(D(b.amountPaid)), D(0)).minus(used);
    const shaped = liveBills.map((b, i) => ({ ...b, cashPaid: i === 0 ? m2(Decimal.max(cash, 0)) : 0 }));
    const ob = orderObligations(o, { requests: requests.filter((r) => r.purchaseOrderNumber === o.number), bills: shaped, receivedAt: o.receipts[0]?.receivedAt || null, now });
    if (o.status === 'CANCELLED' ? !(ob.toRecover > 0) : !(ob.outstanding > 0.005)) continue;
    const pr = o.requisitionId ? prOf.get(o.requisitionId) : null;
    out.push({
      orderId: o.id, number: o.number, supplierName: o.supplierName, status: o.status, currency: o.currency, expectedAt: o.expectedAt, issuedAt: o.issuedAt,
      requisition: pr ? { id: pr.id, number: pr.number, department: pr.requestingDepartment } : null,
      bills: myBills.map((b) => ({ id: b.id, number: b.number, status: b.status, amount: Number(b.amount), amountPaid: Number(b.amountPaid) })),
      advanceApplied: m2(used), ...ob,
    });
  }
  return out;
}

/**
 * What an open order still adds to the cash forecast (pure), on each part's expected
 * date. The forecast already counts supplier bills and approved payment requests,
 * so: an advance part counts only while its request is not raised or not yet
 * approved (less anything paid); the parts paid against the bill count only for
 * what no bill covers yet (bills cover the earliest parts first).
 */
export function poForecastParts(order, { requests = [], billed = 0, receivedAt = null }) {
  const plan = order.paymentPlan || null;
  const parts = plan ? scheduleOf(plan) : [{ label: 'Not yet billed', pct: 100, trigger: 'AFTER_DELIVERY', days: 30 }];
  const amounts = partAmounts(order.total, parts);
  const reqs = [...requests].sort((x, y) => String(x.number).localeCompare(String(y.number)));
  const COUNTED = ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'];
  let pool = D(billed);
  let advIdx = 0;
  const out = [];
  parts.forEach((p, i) => {
    const date = iso(dueDateOf(p, { issuedAt: order.issuedAt || order.createdAt || new Date(), expectedAt: order.expectedAt, receivedAt }));
    if (ADVANCE_TRIGGERS.includes(p.trigger)) {
      const r = reqs[advIdx++];
      if (r && COUNTED.includes(r.status)) return;
      const left = m2(amounts[i] - Number(r?.paidAmount || 0));
      if (left > 0.005) out.push({ label: p.label, amount: left, date, kind: 'ADVANCE', note: r ? 'Advance waiting for approval' : 'Advance not yet requested' });
      return;
    }
    const covered = Decimal.min(pool, D(amounts[i]));
    pool = pool.minus(covered);
    const left = m2(D(amounts[i]).minus(covered));
    if (left > 0.005) out.push({ label: p.label, amount: left, date, kind: 'BILL', note: 'Not yet billed' });
  });
  return out;
}
