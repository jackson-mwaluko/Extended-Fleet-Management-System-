/*
 * Stores in the books (finance/journal.service.js). Each stock movement posts
 * once, keyed STOCK:<movement id> (see stock.service.js for the legs), and a
 * supplier bill raised for a stores receipt clears goods received:
 *
 *   Bill for receipt SR-…   Dr goods received not yet billed (the receipt's value)
 *                           Dr/Cr stock adjustments (any price difference)
 *                           Cr trade payables (the bill)
 *
 * A goods received note (procurement) is a receipt numbered GRN-…: its stock
 * lines are ordinary RECEIPT movements; its service lines post on their own,
 * keyed GRN_SERVICE:<line id> (Dr the line's expense, Cr goods received).
 */
import prisma from '../../config/prisma.js';
import { D, round2 } from '../finance/money.js';

export const STORES_INVENTORY = 'STORES_INVENTORY';
export const GOODS_RECEIVED = 'GOODS_RECEIVED_NOT_BILLED';
export const STOCK_ADJUSTMENT = 'STOCK_ADJUSTMENT';
export const OPENING = 'OPENING_BALANCES';
export const POSTED_KINDS = ['OPENING', 'RECEIPT', 'ISSUE', 'RETURN', 'ADJUSTMENT', 'STOCKTAKE'];

/** Journal legs for one stock movement (pure): [{ key, side, amount }]. */
export function stockLegs(m) {
  const value = Math.abs(Number(m.totalCost || 0));
  if (!value) return [];
  const up = Number(m.qty || 0) > 0;
  switch (m.kind) {
    case 'OPENING': return [{ key: STORES_INVENTORY, side: 'D', amount: value }, { key: OPENING, side: 'C', amount: value }];
    case 'RECEIPT': return [{ key: STORES_INVENTORY, side: 'D', amount: value }, { key: GOODS_RECEIVED, side: 'C', amount: value }];
    case 'ISSUE': return [{ key: m.postingKey || 'MAINTENANCE_PARTS_EXPENSE', side: 'D', amount: value }, { key: STORES_INVENTORY, side: 'C', amount: value }];
    case 'RETURN': return [{ key: STORES_INVENTORY, side: 'D', amount: value }, { key: m.postingKey || 'MAINTENANCE_PARTS_EXPENSE', side: 'C', amount: value }];
    case 'ADJUSTMENT':
    case 'STOCKTAKE':
      return up
        ? [{ key: STORES_INVENTORY, side: 'D', amount: value }, { key: STOCK_ADJUSTMENT, side: 'C', amount: value }]
        : [{ key: STOCK_ADJUSTMENT, side: 'D', amount: value }, { key: STORES_INVENTORY, side: 'C', amount: value }];
    default: return [];
  }
}

/** Debit legs for a bill raised against a stores receipt (pure). A negative amount is a credit. */
export function receiptBillLegs(billAmount, receiptValue) {
  const value = round2(receiptValue);
  const diff = round2(D(billAmount).minus(value));
  return [{ key: GOODS_RECEIVED, amount: value }, ...(diff ? [{ key: STOCK_ADJUSTMENT, amount: diff }] : [])];
}

/** Journal legs for a GRN service line (pure). */
export function serviceLegs(l) {
  const value = Math.abs(Number(l.totalCost || 0));
  if (!value) return [];
  return [{ key: l.postingKey || 'COST:OTHER', side: 'D', amount: value }, { key: GOODS_RECEIVED, side: 'C', amount: value }];
}

/** The value of each receipt number for a company (stock received plus GRN service lines). */
export async function receiptValues(companyId, receiptNos, db = prisma) {
  if (!receiptNos.length) return new Map();
  const rows = await db.stockMovement.findMany({ where: { companyId, receiptNo: { in: receiptNos }, kind: 'RECEIPT' }, select: { receiptNo: true, totalCost: true } });
  const out = new Map();
  for (const r of rows) out.set(r.receiptNo, D(out.get(r.receiptNo) || 0).plus(D(r.totalCost)).toNumber());
  const grnNos = receiptNos.filter((n) => String(n).startsWith('GRN-'));
  if (grnNos.length && db.goodsReceiptLine) {
    const services = await db.goodsReceiptLine.findMany({ where: { itemId: null, receipt: { companyId, number: { in: grnNos } } }, select: { totalCost: true, receipt: { select: { number: true } } } }).catch(() => []);
    for (const l of services) out.set(l.receipt.number, D(out.get(l.receipt.number) || 0).plus(D(l.totalCost)).toNumber());
  }
  return out;
}

/** Give bills raised for a stores receipt their goods-received legs (debitLegs). */
export async function applyStockReceiptAccounts(bills, db = prisma) {
  const linked = bills.filter((b) => b.stockReceiptNo && !b.claimLegs);
  if (!linked.length) return bills;
  const byCompany = new Map();
  for (const b of linked) byCompany.set(b.companyId, [...(byCompany.get(b.companyId) || []), b.stockReceiptNo]);
  const values = new Map();
  for (const [companyId, nos] of byCompany) {
    const v = await receiptValues(companyId, [...new Set(nos)], db);
    for (const [no, amt] of v) values.set(`${companyId}:${no}`, amt);
  }
  return bills.map((b) => {
    if (!b.stockReceiptNo || b.claimLegs) return b;
    const value = values.get(`${b.companyId}:${b.stockReceiptNo}`);
    return value == null ? b : { ...b, debitLegs: receiptBillLegs(b.amount, value) };
  });
}

/** Stock movements dated in the window that post to the books. */
export async function loadStockDocs(companyWhere, range, db = prisma) {
  const rows = await db.stockMovement.findMany({
    where: { ...companyWhere, kind: { in: POSTED_KINDS }, createdAt: range },
    include: { item: { select: { name: true, sku: true } } },
  });
  const grnServiceLines = db.goodsReceiptLine ? await db.goodsReceiptLine.findMany({
    where: { itemId: null, receipt: { ...companyWhere, receivedAt: range } },
    include: { receipt: { select: { number: true, receivedAt: true, currency: true, companyId: true } } },
  }).catch(() => []) : [];
  if (grnServiceLines.length) {
    const ols = await db.purchaseOrderLine.findMany({ where: { id: { in: [...new Set(grnServiceLines.map((l) => l.orderLineId))] } }, select: { id: true, description: true } }).catch(() => []);
    const desc = new Map(ols.map((o) => [o.id, o.description]));
    for (const l of grnServiceLines) l.orderLine = { description: desc.get(l.orderLineId) || null };
  }
  return { stockMovements: rows, grnServiceLines };
}

/* Receipts (Stores receipts and goods received notes) and whether a supplier bill covers them. */
export async function unbilledReceipts(where) {
  const rows = await prisma.stockMovement.findMany({ where: { ...where, kind: 'RECEIPT', receiptNo: { not: null } }, orderBy: { createdAt: 'desc' }, take: 2000 });
  const grns = prisma.goodsReceipt ? await prisma.goodsReceipt.findMany({
    where: { AND: [where, { OR: [{ inspectionStatus: null }, { inspectionStatus: { not: 'REJECTED' } }] }] }, orderBy: { receivedAt: 'desc' }, take: 2000,
    include: { order: { select: { number: true, total: true, supplierName: true, vendorId: true, requisition: { select: { number: true } } } }, _count: { select: { lines: true } } },
  }).catch(() => []) : [];
  if (!rows.length && !grns.length) return [];
  const grnNos = new Set(grns.map((g) => g.number));
  const fromGrn = grns.map((g) => ({
    receiptNo: g.number, companyId: g.companyId, warehouseId: g.warehouseId, receivedAt: g.receivedAt,
    supplierName: g.order?.supplierName || null, vendorId: g.order?.vendorId || null, supplierRef: g.supplierRef, currency: g.currency || 'TZS',
    value: Number(g.value || 0), lines: g._count?.lines || 0, isGrn: true,
    purchaseOrderNo: g.order?.number || null, purchaseOrderTotal: g.order ? Number(g.order.total || 0) : null, requisitionNo: g.order?.requisition?.number || null,
  }));
  const merged = [...groupReceipts(rows.filter((r) => !grnNos.has(r.receiptNo))), ...fromGrn].sort((a, b) => new Date(b.receivedAt) - new Date(a.receivedAt));
  const nos = merged.map((r) => r.receiptNo);
  const billed = await prisma.finSupplierBill.findMany({ where: { stockReceiptNo: { in: nos }, status: { notIn: ['CANCELLED', 'REJECTED'] } }, select: { stockReceiptNo: true, companyId: true } });
  const done = new Set(billed.map((b) => `${b.companyId}:${b.stockReceiptNo}`));
  return merged.filter((r) => !done.has(`${r.companyId}:${r.receiptNo}`));
}
export function groupReceipts(rows) {
  const by = new Map();
  for (const m of rows) {
    const r = by.get(m.receiptNo) || { receiptNo: m.receiptNo, companyId: m.companyId, warehouseId: m.warehouseId, receivedAt: m.createdAt, supplierName: m.supplierName, vendorId: m.vendorId, supplierRef: m.supplierRef, currency: m.currency || 'TZS', value: 0, lines: 0 };
    r.value = Math.round((r.value + Number(m.totalCost || 0)) * 100) / 100;
    r.lines += 1;
    by.set(m.receiptNo, r);
  }
  return [...by.values()];
}

export default { serviceLegs, stockLegs, receiptBillLegs, applyStockReceiptAccounts, loadStockDocs, receiptValues };
