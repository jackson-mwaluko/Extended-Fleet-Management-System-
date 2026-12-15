/*
 * Centralized procurement, phase 4: goods received to final handover.
 *
 *  - inspectLines (pure): on receipt each line records what was delivered and
 *    what was rejected (with the reason). Only the accepted quantity goes into
 *    stock, counts as received on the order and can be billed; what was rejected
 *    goes back to the supplier and stays due on the order (a replacement).
 *  - markReturned: Stores records the rejected goods as returned to the supplier.
 *  - issueToDepartment: stock bought for a department (not a store restock) is
 *    received into the store and an approved material requisition is raised for
 *    that department with it reserved; Stores issues it as usual and the
 *    department confirms receipt (the request tracker follows it).
 *  - threeWayMatch (pure) / billMatch: the supplier's bill against the purchase
 *    order and the goods accepted, checked when Finance verifies the bill.
 */
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../notification.service.js';

const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const q3 = (d) => D(d).toDecimalPlaces(3).toNumber();
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();
const money = (amount, currency) => `${currency || 'TZS'} ${Number(amount || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export const REJECT_REASONS = {
  DAMAGED: 'Damaged', WRONG_ITEM: 'Wrong item or specification', POOR_QUALITY: 'Poor quality', EXPIRED: 'Expired or near expiry',
  COUNTERFEIT: 'Not genuine', SHORT_LIFE: 'Used or refurbished', OTHER: 'Other',
};

/**
 * What was delivered, rejected and accepted on each line of a delivery (pure).
 * `wanted`: [{ orderLineId, quantity (delivered), rejectedQty?, rejectReason?, rejectNote? }].
 * The accepted quantity may not exceed what is still due on the line.
 */
export function inspectLines(orderLines, wanted) {
  const rows = (wanted || []).filter((w) => Number(w.quantity) > 0);
  if (!rows.length) throw ApiError.badRequest('Enter what was delivered');
  if (new Set(rows.map((row) => row.orderLineId)).size !== rows.length) throw ApiError.badRequest('Enter each purchase order line once per delivery.');
  return rows.map((w) => {
    const ol = orderLines.find((l) => l.id === w.orderLineId);
    if (!ol) throw ApiError.badRequest('Line not found on the order');
    const delivered = q3(w.quantity);
    const rejected = w.rejectedQty === '' || w.rejectedQty == null ? 0 : q3(w.rejectedQty);
    if (rejected < 0 || rejected > delivered + 1e-9) throw ApiError.badRequest(`${ol.description}: the rejected quantity must be between 0 and what was delivered`);
    const accepted = q3(D(delivered).minus(rejected));
    const left = q3(D(ol.quantity).minus(D(ol.receivedQty)));
    if (accepted > left + 1e-9) throw ApiError.badRequest(`Only ${left} more of ${ol.description} is due on the order`);
    const code = String(w.rejectReason || '').toUpperCase();
    if (rejected > 0 && !REJECT_REASONS[code]) throw ApiError.badRequest(`${ol.description}: say why it was rejected`);
    const note = w.rejectNote ? String(w.rejectNote).trim().slice(0, 300) : '';
    return { ol, qty: accepted, delivered, rejected, rejectReason: rejected > 0 ? `${REJECT_REASONS[code]}${note ? `: ${note}` : ''}` : null };
  });
}

/** The inspection result of a delivery (pure). */
export function inspectionStatusOf(lines) {
  const rejected = lines.some((l) => l.rejected > 0);
  const accepted = lines.some((l) => l.qty > 0);
  return !rejected ? 'ACCEPTED' : accepted ? 'PARTIAL' : 'REJECTED';
}

/** Tell the buyers / Procurement officer what to send back. */
export async function tellRejected({ po, grn, lines, pr, buyerIds = [] }) {
  const out = lines.filter((l) => l.rejected > 0);
  if (!out.length) return;
  const what = out.map((l) => `${l.rejected} ${l.ol.unit || ''} ${l.ol.description} (${l.rejectReason})`.replace(/\s+/g, ' ')).join('; ');
  const people = [...new Set([...buyerIds, pr?.officerId, pr?.requestedById].filter(Boolean))];
  for (const userId of people) {
    await notify({
      userId, type: 'PROCUREMENT', severity: 'ACTION_REQUIRED', title: `${grn.number}: goods rejected on ${po.number}`,
      message: `Return to ${po.supplierName}: ${what}. The order stays open for the replacement.`, link: pr && userId === pr.requestedById ? `/procurement/requests?open=${pr.id}` : '/stores/receipts',
    }).catch(() => null);
  }
}

/** Record rejected goods as returned to the supplier (all of the receipt's, or the lines given). */
export async function markReturned(receiptId, { lineIds = null, reference = null, notes = null } = {}, actor) {
  const grn = await prisma.goodsReceipt.findUnique({ where: { id: String(receiptId) }, include: { lines: true, order: { select: { id: true, number: true, supplierName: true, requisitionId: true, companyId: true } } } });
  if (!grn) throw ApiError.notFound('Goods received note not found');
  const due = grn.lines.filter((l) => l.returnStatus === 'TO_RETURN' && (!lineIds?.length || lineIds.includes(l.id)));
  if (!due.length) throw ApiError.conflict('Nothing on this receipt is waiting to go back to the supplier');
  const ref = String(reference || '').trim();
  if (ref.length < 2) throw ApiError.badRequest('Enter the return note or the supplier’s collection reference');
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const returned = await tx.goodsReceiptLine.updateMany({
      where: { receiptId: grn.id, id: { in: due.map((line) => line.id) }, returnStatus: 'TO_RETURN' },
      data: { returnStatus: 'RETURNED', returnedAt: now, returnRef: ref.slice(0, 100) },
    });
    if (returned.count !== due.length) throw ApiError.conflict('The supplier return changed. Refresh the receipt and try again.');
    await tx.purchaseEvent.create({ data: {
      companyId: grn.companyId, requisitionId: grn.order.requisitionId, orderId: grn.order.id, action: 'RETURNED_TO_SUPPLIER',
      userId: actor.id, userRole: actor.role, comment: `${grn.number}: ${due.length} line${due.length === 1 ? '' : 's'} returned (${ref})${notes ? ` · ${String(notes).slice(0, 200)}` : ''}`,
    } });
  });
  await logActivity({ userId: actor.id, action: 'UPDATE', entity: 'GoodsReceipt', entityId: grn.id, metadata: { returned: due.map((l) => l.id), reference: ref } }).catch(() => null);
  return prisma.goodsReceipt.findUnique({ where: { id: grn.id }, include: { lines: true } });
}

/**
 * Stock bought for a department (its own request, or for a job card): raise an approved material requisition for it
 * with the accepted stock reserved (inside the receipt's transaction, before the
 * store tops up other waiting requisitions). Once per purchase requisition; later
 * deliveries are reserved to it by the store's usual top-up. Returns it, or null.
 */
export async function issueToDepartment(tx, { pr, po, stockLines, actor, deps }) {
  if (!pr || !stockLines.length || !po.warehouseId) return null;
  if (pr.materialRequisitionId || ['REORDER', 'STORES_SHORTAGE'].includes(String(pr.source || '').toUpperCase()) || pr.requestingDepartment === 'STORES') return null;
  // Only a department's own request (raised through Procurement's request form) or a purchase for a job card;
  // Stores buying for its own shelves keeps the stock for whoever is waiting.
  if (!pr.sourceModule && !pr.jobId) return null;
  const { createRequisition, reserveStock, departmentLabel } = deps;
  const items = new Map();
  for (const l of pr.lines || []) if (l.itemId) items.set(l.itemId, D(items.get(l.itemId) || 0).plus(D(l.quantity)));
  if (!items.size) return null;
  const input = {
    companyId: pr.companyId, warehouseId: po.warehouseId, priority: pr.urgency === 'NORMAL' ? 'NORMAL' : 'URGENT',
    department: departmentLabel(pr), notes: `Bought on ${pr.number} (${po.number}): issue to the department`,
    lines: [...items].map(([itemId, qty]) => ({ itemId, quantity: q3(qty) })),
  };
  let mr = null;
  if (pr.jobId) mr = await createRequisition(tx, { ...input, purpose: 'JOB', jobId: pr.jobId }, { id: pr.requestedById }).catch(() => null);
  if (!mr) mr = await createRequisition(tx, { ...input, purpose: 'DEPARTMENT' }, { id: pr.requestedById });
  for (const l of mr.lines) {
    const got = await reserveStock(tx, { companyId: mr.companyId, warehouseId: mr.warehouseId, itemId: l.itemId, wanted: Number(l.quantity), actor });
    await tx.materialRequisitionLine.update({ where: { id: l.id }, data: { reservedQty: got } });
  }
  await tx.materialRequisition.update({ where: { id: mr.id }, data: { status: 'APPROVED', approvedById: actor.id, approvedAt: new Date() } });
  await tx.purchaseRequisition.update({ where: { id: pr.id }, data: { materialRequisitionId: mr.id } });
  return mr;
}

/* ── Three-way match ─────────────────────────────────────────────────── */

export const MATCH_TOLERANCE_PCT = 2;

/**
 * The bill against the order and the goods accepted (pure). The bill carries
 * one amount, so the match is on value:
 *   ORDER    this bill and the order's earlier bills ≤ the order total
 *   RECEIPT  ≤ the value of goods accepted (on its GRN when it names one, else on the order)
 * each within the tolerance (per cent, at least 1 in the currency).
 */
export function threeWayMatch({ bill, order = null, receiptValue = null, billedBefore = 0, tolerancePct = MATCH_TOLERANCE_PCT }) {
  if (!bill.purchaseOrderRef && !bill.stockReceiptNo) return { status: 'NOT_APPLICABLE', checks: [], note: 'Not a purchase order bill' };
  const amount = Number(bill.amount);
  const allow = (base) => Math.max(1, (Number(base) * tolerancePct) / 100);
  const checks = [];
  if (!order) checks.push({ key: 'ORDER', ok: false, text: `Purchase order ${bill.purchaseOrderRef || ''} not found`.trim() });
  else {
    const toDate = m2(D(billedBefore).plus(amount));
    const over = m2(toDate - Number(order.total));
    checks.push({ key: 'ORDER', ok: over <= allow(order.total), expected: Number(order.total), actual: toDate, difference: Math.max(0, over),
      text: over <= allow(order.total) ? `Within the order (${money(toDate, bill.currency)} of ${money(order.total, bill.currency)})` : `${money(over, bill.currency)} more than the order ${order.number}` });
  }
  if (receiptValue == null || Number(receiptValue) <= 0) checks.push({ key: 'RECEIPT', ok: false, text: 'Nothing accepted into stores yet for this bill' });
  else {
    const base = bill.stockReceiptNo ? amount : m2(D(billedBefore).plus(amount));
    const over = m2(base - Number(receiptValue));
    checks.push({ key: 'RECEIPT', ok: over <= allow(receiptValue), expected: Number(receiptValue), actual: base, difference: Math.max(0, over),
      text: over <= allow(receiptValue) ? `Matches the goods accepted (${money(receiptValue, bill.currency)})` : `${money(over, bill.currency)} more than the goods accepted (${money(receiptValue, bill.currency)})` });
  }
  return { status: checks.every((c) => c.ok) ? 'MATCHED' : 'VARIANCE', checks, tolerancePct };
}

/** Load what the bill is matched against, and match it. */
export async function billMatch(bill) {
  if (!bill.purchaseOrderRef && !bill.stockReceiptNo) return threeWayMatch({ bill });
  let grn = null;
  if (bill.stockReceiptNo?.startsWith('GRN-')) grn = await prisma.goodsReceipt.findFirst({ where: { companyId: bill.companyId, number: bill.stockReceiptNo }, select: { value: true, orderId: true } });
  const order = bill.purchaseOrderRef
    ? await prisma.purchaseOrder.findFirst({ where: { companyId: bill.companyId, number: bill.purchaseOrderRef }, select: { id: true, number: true, total: true } })
    : grn ? await prisma.purchaseOrder.findUnique({ where: { id: grn.orderId }, select: { id: true, number: true, total: true } }) : null;
  if (!order && bill.stockReceiptNo && !grn) {
    // A plain stores receipt (not from a purchase order): its stock value is the receipt.
    const moves = await prisma.stockMovement.findMany({ where: { companyId: bill.companyId, receiptNo: bill.stockReceiptNo, kind: 'RECEIPT' }, select: { totalCost: true } });
    const value = moves.reduce((t, m) => t.plus(D(m.totalCost).abs()), D(0));
    const res = threeWayMatch({ bill: { ...bill, purchaseOrderRef: null }, order: { number: bill.stockReceiptNo, total: m2(value) }, receiptValue: m2(value) });
    return { ...res, checks: res.checks.filter((c) => c.key === 'RECEIPT') };
  }
  const receiptValue = grn ? Number(grn.value) : order
    ? Number((await prisma.goodsReceipt.aggregate({ where: { orderId: order.id }, _sum: { value: true } }))._sum.value || 0) : null;
  const others = order ? await prisma.finSupplierBill.findMany({
    where: { companyId: bill.companyId, id: { not: bill.id }, status: { notIn: ['REJECTED', 'CANCELLED'] }, purchaseOrderRef: order.number },
    select: { amount: true },
  }) : [];
  return threeWayMatch({ bill, order, receiptValue, billedBefore: others.reduce((t, b) => t + Number(b.amount), 0) });
}

/** Who may verify a bill that does not match, with a reason. */
export const MATCH_OVERRIDE_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO'];
