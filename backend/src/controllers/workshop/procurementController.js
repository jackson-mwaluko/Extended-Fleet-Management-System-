/*
 * Workshop & Stores → Procurement API (/api/workshop/stores/…): purchase
 * requisitions, purchase orders and goods received notes. Approving a
 * purchase requisition is in the approvals inbox (/api/approvals/purchase/…),
 * so Finance can approve it too. The rules live in services/procurement.
 */
import { STANDARD_CONDITIONS, purchaseOrderPdf } from '../../services/procurement/purchaseOrderPdf.service.js';
import { REJECT_REASONS, markReturned } from '../../services/procurement/inspection.service.js';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, companyScopeWhere } from '../../utils/companyScope.js';
import { PURCHASE_CATEGORIES } from '../../services/approvals/chain.service.js';
import { loadStockPicture } from '../../services/stores/stores.service.js';
import { unbilledReceipts } from '../../services/stores/accounting.js';
import {
  BUYER_ROLES, QUOTE_ROLES, ICT_ACCOUNTS, OPEN_PO, OPEN_PR, SERVICE_ACCOUNTS, buyerRolesFor, URGENCIES, cancelPurchaseOrder, cancelPurchaseRequisition, createPurchaseOrder,
  createPurchaseRequisition, procurementSettings, purchaseStates, receiveGoods, resubmitPurchaseRequisition, saveProcurementSettings, shortagePrefill,
} from '../../services/procurement/procurement.service.js';
import { STORES_REQUEST_ROLES, STORES_VIEW_ROLES } from './storesController.js';

const scope = (req) => companyScopeWhere(req.user, 'companyId', req.actingCompanyId, { includeShared: false });

/*
 * ICT buys through the same requisitions, orders and receipts, on its own routes
 * (/api/ict/purchasing, which set req.purchaseScope = 'ICT'). ICT staff — and anyone on
 * those routes — see and act on ICT purchases only; the Workshop routes leave ICT out.
 */
export const ICT_PURCHASE_ROLES = ['ICT_ADMIN', 'ICT_TECHNICIAN'];
const ictScope = (req) => req.purchaseScope === 'ICT' || ICT_PURCHASE_ROLES.includes(req.user.role);
const prCategoryWhere = (req) => (ictScope(req) ? { category: 'ICT' } : { category: { not: 'ICT' } });
const poCategoryWhere = (req) => (ictScope(req) ? { requisition: { category: 'ICT' } } : { OR: [{ requisitionId: null }, { requisition: { category: { not: 'ICT' } } }] });
export function inPurchaseScope(req, category, what) {
  if (ictScope(req) !== (category === 'ICT')) throw ApiError.notFound(`${what} not found`);
}
async function writeCompany(req) {
  const c = req.body?.companyId || req.actingCompanyId || req.user.companyId;
  if (!c) throw ApiError.badRequest('Choose the company');
  if (!(await canAccessCompany(req.user, c))) throw ApiError.forbidden('No access to this company');
  return c;
}
async function keeperOf(user, companyId = null) {
  const rows = await prisma.storeWarehouse.findMany({ where: { keeperId: user.id, isActive: true, ...(companyId ? { companyId } : {}) }, select: { id: true } }).catch(() => []);
  return new Set(rows.map((r) => r.id));
}
export async function assertView(req) {
  if (STORES_VIEW_ROLES.includes(req.user.role) || ICT_PURCHASE_ROLES.includes(req.user.role)) return;
  if ((await keeperOf(req.user)).size) return;
  throw ApiError.forbidden('Procurement is for Workshop, store keepers, Finance and managers');
}
async function assertRequest(req, companyId) {
  if (STORES_REQUEST_ROLES.includes(req.user.role) || (ictScope(req) && ICT_PURCHASE_ROLES.includes(req.user.role))) return;
  // The Procurement Manager and Officers raise restocking requisitions (not material requests).
  if (!ictScope(req) && ['PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER'].includes(req.user.role)) return;
  if ((await keeperOf(req.user, companyId)).size) return;
  throw ApiError.forbidden('You cannot raise purchase requisitions');
}
async function assertBuyer(req, companyId, warehouseId = null, category = null) {
  if (buyerRolesFor(category).includes(req.user.role)) return;
  if (category !== 'ICT' && warehouseId && (await keeperOf(req.user, companyId)).has(warehouseId)) return;
  throw ApiError.forbidden(category === 'ICT' ? 'Only an ICT Admin can do this' : 'Only a Workshop Manager (or the store keeper, for their store) can do this');
}
export async function inScope(req, row, what) {
  if (!row) throw ApiError.notFound(`${what} not found`);
  if (!(await canAccessCompany(req.user, row.companyId))) throw ApiError.notFound(`${what} not found`);
  return row;
}

async function names(rows) {
  const userIds = new Set(); const whIds = new Set(); const vehIds = new Set(); const jobIds = new Set(); const mrIds = new Set();
  for (const r of rows) {
    [r.requestedById, r.createdById, r.receivedById].filter(Boolean).forEach((u) => userIds.add(u));
    if (r.warehouseId) whIds.add(r.warehouseId);
    if (r.vehicleId) vehIds.add(r.vehicleId);
    if (r.jobId) jobIds.add(r.jobId);
    if (r.materialRequisitionId) mrIds.add(r.materialRequisitionId);
  }
  const [users, whs, vehicles, jobs, mrs] = await Promise.all([
    userIds.size ? prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, firstName: true, lastName: true } }) : [],
    whIds.size ? prisma.storeWarehouse.findMany({ where: { id: { in: [...whIds] } }, select: { id: true, code: true, name: true } }) : [],
    vehIds.size ? prisma.vehicle.findMany({ where: { id: { in: [...vehIds] } }, select: { id: true, registrationNumber: true } }) : [],
    jobIds.size ? prisma.workshopJob.findMany({ where: { id: { in: [...jobIds] } }, select: { id: true, jobNumber: true } }) : [],
    mrIds.size ? prisma.materialRequisition.findMany({ where: { id: { in: [...mrIds] } }, select: { id: true, number: true } }) : [],
  ]);
  const by = (l) => new Map(l.map((x) => [x.id, x]));
  const u = by(users);
  return { user: (id) => (u.get(id) ? `${u.get(id).firstName || ''} ${u.get(id).lastName || ''}`.trim() : null), wh: by(whs), veh: by(vehicles), job: by(jobs), mr: by(mrs) };
}

const remaining = (l) => Math.max(0, Math.round((Number(l.quantity) - Number(l.orderedQty || 0)) * 1000) / 1000);
function shapePr(r, n, st) {
  return {
    ...r,
    estimatedTotal: Number(r.estimatedTotal),
    categoryLabel: PURCHASE_CATEGORIES[r.category] || r.category,
    lines: (r.lines || []).map((l) => ({ ...l, quantity: Number(l.quantity), estUnitCost: Number(l.estUnitCost), orderedQty: Number(l.orderedQty || 0), remaining: remaining(l) })),
    requestedByName: n.user(r.requestedById),
    warehouse: n.wh.get(r.warehouseId) || null,
    vehicle: n.veh.get(r.vehicleId) || null,
    job: n.job.get(r.jobId) || null,
    materialRequisition: n.mr.get(r.materialRequisitionId) || null,
    approval: st || null,
  };
}
function shapePo(o, n) {
  const lines = (o.lines || []).map((l) => ({ ...l, quantity: Number(l.quantity), unitCost: Number(l.unitCost), receivedQty: Number(l.receivedQty || 0), due: Math.max(0, Math.round((Number(l.quantity) - Number(l.receivedQty || 0)) * 1000) / 1000) }));
  const open = OPEN_PO.includes(o.status);
  return {
    ...o, total: Number(o.total), lines,
    outstandingValue: open ? Math.round(lines.reduce((s, l) => s + l.due * l.unitCost, 0) * 100) / 100 : 0,
    warehouse: n.wh.get(o.warehouseId) || null,
    createdByName: n.user(o.createdById),
    receipts: (o.receipts || []).map((g) => ({ ...g, value: Number(g.value), receivedByName: n.user(g.receivedById) })),
  };
}

async function onePr(req, id) {
  const r = await inScope(req, await prisma.purchaseRequisition.findUnique({ where: { id }, include: { lines: true, orders: { select: { id: true, number: true, status: true, supplierName: true, total: true } } } }), 'Purchase requisition');
  inPurchaseScope(req, r.category, 'Purchase requisition');
  const st = (await purchaseStates([r], req.user)).get(r.id);
  return shapePr(r, await names([r]), st);
}
async function onePo(req, id) {
  const o = await inScope(req, await prisma.purchaseOrder.findUnique({ where: { id }, include: { lines: true, receipts: { include: { lines: true }, orderBy: { receivedAt: 'desc' } }, requisition: { select: { id: true, number: true, justification: true, urgency: true, category: true } } } }), 'Purchase order');
  inPurchaseScope(req, o.requisition?.category || null, 'Purchase order');
  return shapePo(o, await names([o, ...(o.receipts || [])]));
}

/* ── Overview & settings ──────────────────────────────────────────────── */

export const procurementOverview = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = await scope(req);
  const [prs, pos, receipts, settings] = await Promise.all([
    prisma.purchaseRequisition.findMany({ where: { ...where, status: { in: OPEN_PR } }, select: { status: true, estimatedTotal: true, currency: true, urgency: true } }),
    prisma.purchaseOrder.findMany({ where: { ...where, status: { in: OPEN_PO } }, include: { lines: true } }),
    unbilledReceipts(where),
    procurementSettings(req.actingCompanyId || req.user.companyId),
  ]);
  const committed = pos.reduce((s, o) => s + o.lines.reduce((t, l) => t + Math.max(0, Number(l.quantity) - Number(l.receivedQty || 0)) * Number(l.unitCost), 0), 0);
  const grns = receipts.filter((r) => r.isGrn);
  res.json({ success: true, data: {
    awaitingApproval: prs.filter((p) => p.status === 'SUBMITTED').length,
    returned: prs.filter((p) => p.status === 'RETURNED').length,
    toOrder: prs.filter((p) => ['APPROVED', 'PARTIALLY_ORDERED'].includes(p.status)).length,
    emergencies: prs.filter((p) => p.urgency === 'EMERGENCY' && p.status === 'SUBMITTED').length,
    openOrders: pos.length,
    committedValue: Math.round(committed * 100) / 100,
    receivedNotBilled: grns.length,
    receivedNotBilledValue: Math.round(grns.reduce((s, r) => s + r.value, 0) * 100) / 100,
    priceTolerancePct: settings.priceTolerancePct,
    // The full settings for the Super Admin's settings dialog, and the printed order's wording.
    settings: { priceTolerancePct: settings.priceTolerancePct, evaluationWeights: settings.evaluationWeights, lpoValidDays: settings.lpoValidDays ?? 30, poConditions: settings.poConditions || null },
    standardConditions: STANDARD_CONDITIONS,
    rejectReasons: Object.entries(REJECT_REASONS).map(([value, label]) => ({ value, label })),
    suppliers: await prisma.vendor.findMany({ where: { OR: [{ companyId: req.actingCompanyId || req.user.companyId || undefined }, { allCompanies: true }, { companyId: null }] }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 1000 }).catch(() => []),
    categories: Object.entries(PURCHASE_CATEGORIES).map(([value, label]) => ({ value, label })),
    serviceAccounts: Object.entries(SERVICE_ACCOUNTS).map(([value, label]) => ({ value, label })),
    urgencies: URGENCIES,
    can: {
      request: STORES_REQUEST_ROLES.includes(req.user.role) || ['PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER'].includes(req.user.role) || (await keeperOf(req.user)).size > 0,
      buy: BUYER_ROLES.includes(req.user.role),
      // The Procurement Trainee records quotes too, without buying.
      quote: QUOTE_ROLES.includes(req.user.role),
      receive: BUYER_ROLES.includes(req.user.role) || (await keeperOf(req.user)).size > 0,
      settings: req.user.role === 'SUPER_ADMIN',
    },
  } });
});

export const putProcurementSettings = asyncHandler(async (req, res) => {
  if (req.user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the Super Admin sets procurement rules');
  const companyId = await writeCompany(req);
  res.json({ success: true, data: await saveProcurementSettings(companyId, req.body || {}, req.user) });
});

/* ── Purchase requisitions ────────────────────────────────────────────── */

export const listPurchaseRequisitions = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = await scope(req);
  const status = String(req.query.status || '').toUpperCase();
  const filter = status === 'OPEN' ? { status: { in: OPEN_PR } } : status ? { status } : {};
  const rows = await prisma.purchaseRequisition.findMany({ where: { ...where, ...filter, ...prCategoryWhere(req), ...(req.query.mine === '1' ? { requestedById: req.user.id } : {}) }, include: { lines: true }, orderBy: { createdAt: 'desc' }, take: 300 });
  const [n, states] = await Promise.all([names(rows), purchaseStates(rows.filter((r) => r.status === 'SUBMITTED'), req.user)]);
  res.json({ success: true, data: rows.map((r) => shapePr(r, n, states.get(r.id))) });
});

export const getPurchaseRequisition = asyncHandler(async (req, res) => {
  await assertView(req);
  res.json({ success: true, data: await onePr(req, req.params.id) });
});

export const createPurchaseRequisitionHandler = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  await assertRequest(req, companyId);
  const pr = await createPurchaseRequisition({ ...req.body, ...(ictScope(req) ? { category: 'ICT' } : {}), companyId }, req.user);
  res.status(201).json({ success: true, data: await onePr(req, pr.id) });
});

export const resubmitPurchaseRequisitionHandler = asyncHandler(async (req, res) => {
  const row = await inScope(req, await prisma.purchaseRequisition.findUnique({ where: { id: req.params.id } }), 'Purchase requisition');
  inPurchaseScope(req, row.category, 'Purchase requisition');
  const pr = await resubmitPurchaseRequisition(req.params.id, req.user, req.body || {});
  res.json({ success: true, data: await onePr(req, pr.id) });
});

export const cancelPurchaseRequisitionHandler = asyncHandler(async (req, res) => {
  const row = await inScope(req, await prisma.purchaseRequisition.findUnique({ where: { id: req.params.id } }), 'Purchase requisition');
  inPurchaseScope(req, row.category, 'Purchase requisition');
  const pr = await cancelPurchaseRequisition(req.params.id, req.user, { reason: req.body?.reason });
  res.json({ success: true, data: await onePr(req, pr.id) });
});

/** A ready-made requisition for a Stores requisition's shortages. */
export const shortagePrefillHandler = asyncHandler(async (req, res) => {
  await assertView(req);
  const mr = await inScope(req, await prisma.materialRequisition.findUnique({ where: { id: String(req.query.materialRequisitionId || '') } }), 'Stores requisition');
  res.json({ success: true, data: await shortagePrefill(mr.id) });
});

/** A ready-made requisition for stock at or below its reorder level (not already being bought). */
export const reorderPrefillHandler = asyncHandler(async (req, res) => {
  await assertView(req);
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.badRequest('Choose the company');
  const pic = await loadStockPicture({ companyId });
  const open = await prisma.purchaseRequisitionLine.findMany({ where: { itemId: { in: pic.low.map((r) => r.itemId) }, requisition: { companyId, status: { in: OPEN_PR } } }, select: { itemId: true } });
  const buying = new Set(open.map((l) => l.itemId));
  const lines = pic.low.filter((r) => !buying.has(r.itemId)).map((r) => ({
    itemId: r.itemId, description: r.name, unit: r.unit,
    quantity: Math.max(1, Math.ceil(Number(r.reorderLevel || 0) * 2 - Number(r.free || 0))),
    estUnitCost: Number(r.averageCost || 0), sku: r.sku, free: r.free, reorderLevel: r.reorderLevel,
  }));
  res.json({ success: true, data: { companyId, source: 'REORDER', justification: 'Restock items at or below their reorder level', lines, alreadyBuying: buying.size } });
});

/* ── Purchase orders ──────────────────────────────────────────────────── */

export const listPurchaseOrders = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = await scope(req);
  const status = String(req.query.status || '').toUpperCase();
  const filter = status === 'OPEN' ? { status: { in: OPEN_PO } } : status ? { status } : {};
  const rows = await prisma.purchaseOrder.findMany({ where: { AND: [{ ...where, ...filter }, poCategoryWhere(req)] }, include: { lines: true, requisition: { select: { id: true, number: true, urgency: true, category: true } } }, orderBy: { createdAt: 'desc' }, take: 300 });
  const n = await names(rows);
  res.json({ success: true, data: rows.map((o) => shapePo(o, n)) });
});

/**
 * GET /purchase-orders/:id/pdf?kind=PO|LPO&download=1: the order on the company letterhead,
 * as a Purchase Order or a Local Purchase Order.
 */
export const purchaseOrderPdfHandler = asyncHandler(async (req, res) => {
  await assertView(req);
  const po = await inScope(req, await prisma.purchaseOrder.findUnique({ where: { id: req.params.id }, include: { requisition: { select: { category: true } } } }), 'Purchase order');
  inPurchaseScope(req, po.requisition?.category || null, 'Purchase order');
  const kind = String(req.query.kind || 'PO').toUpperCase() === 'LPO' ? 'LPO' : 'PO';
  const out = await purchaseOrderPdf(po.id, kind);
  if (!out) throw ApiError.notFound('Purchase order not found');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${out.number}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(out.buffer);
});

export const getPurchaseOrder = asyncHandler(async (req, res) => {
  await assertView(req);
  res.json({ success: true, data: await onePo(req, req.params.id) });
});

export const createPurchaseOrderHandler = asyncHandler(async (req, res) => {
  const pr = await inScope(req, await prisma.purchaseRequisition.findUnique({ where: { id: String(req.body?.requisitionId || '') } }), 'Purchase requisition');
  inPurchaseScope(req, pr.category, 'Purchase requisition');
  await assertBuyer(req, pr.companyId, null, pr.category);
  const po = await createPurchaseOrder(req.body || {}, req.user);
  res.status(201).json({ success: true, data: await onePo(req, po.id) });
});

export const receiveGoodsHandler = asyncHandler(async (req, res) => {
  const po = await inScope(req, await prisma.purchaseOrder.findUnique({ where: { id: req.params.id }, include: { requisition: { select: { category: true } } } }), 'Purchase order');
  inPurchaseScope(req, po.requisition?.category || null, 'Purchase order');
  await assertBuyer(req, po.companyId, po.warehouseId, po.requisition?.category || null);
  const grn = await receiveGoods(po.id, req.body || {}, req.user);
  res.status(201).json({ success: true, data: { receipt: grn, order: await onePo(req, po.id) } });
});

export const cancelPurchaseOrderHandler = asyncHandler(async (req, res) => {
  const po = await inScope(req, await prisma.purchaseOrder.findUnique({ where: { id: req.params.id }, include: { requisition: { select: { category: true } } } }), 'Purchase order');
  inPurchaseScope(req, po.requisition?.category || null, 'Purchase order');
  await assertBuyer(req, po.companyId, null, po.requisition?.category || null);
  await cancelPurchaseOrder(po.id, req.user, { reason: req.body?.reason });
  res.json({ success: true, data: await onePo(req, po.id) });
});

/** POST /goods-receipts/:id/returned { reference, lineIds?, notes? }: rejected goods sent back to the supplier. */
export const returnedToSupplier = asyncHandler(async (req, res) => {
  const grn = await inScope(req, await prisma.goodsReceipt.findUnique({ where: { id: req.params.id }, include: { order: { select: { warehouseId: true, requisition: { select: { category: true } } } } } }), 'Goods received note');
  await assertBuyer(req, grn.companyId, grn.order?.warehouseId || null, grn.order?.requisition?.category || null);
  res.json({ success: true, data: await markReturned(grn.id, req.body || {}, req.user) });
});

export const listGoodsReceipts = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = await scope(req);
  const rows = await prisma.goodsReceipt.findMany({ where: { AND: [where, { order: poCategoryWhere(req) }] }, include: { lines: true, order: { select: { id: true, number: true, supplierName: true } } }, orderBy: { receivedAt: 'desc' }, take: 300 });
  const billed = await prisma.finSupplierBill.findMany({ where: { stockReceiptNo: { in: rows.map((r) => r.number) }, status: { notIn: ['CANCELLED', 'REJECTED'] } }, select: { stockReceiptNo: true, number: true, status: true } });
  const bill = new Map(billed.map((b) => [b.stockReceiptNo, b]));
  const n = await names(rows);
  res.json({ success: true, data: rows.map((g) => ({ ...g, value: Number(g.value), receivedByName: n.user(g.receivedById), warehouse: n.wh.get(g.warehouseId) || null, bill: bill.get(g.number) || null })) });
});

/* ── ICT purchasing (/api/ict/purchasing) ─────────────────────────────── */

/** Mark a request as ICT purchasing: the shared handlers then work on ICT purchases only. */
export function ictPurchasing(req, _res, next) {
  req.purchaseScope = 'ICT';
  next();
}

// GET /ict/purchasing/meta — what the ICT purchasing page needs: suppliers, asset categories,
// the accounts an ICT line may go to, and what this user may do.
export const ictPurchasingMeta = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = await scope(req);
  const companyIds = where.companyId?.in || (where.companyId ? [where.companyId] : null);
  const [suppliers, categories] = await Promise.all([
    prisma.vendor.findMany({ where: companyIds ? { OR: [{ companyId: { in: companyIds } }, { allCompanies: true }, { companyId: null }] } : {}, select: { id: true, name: true, category: true }, orderBy: { name: 'asc' }, take: 1000 }),
    prisma.assetCategory.findMany({ select: { id: true, name: true, abbr: true }, orderBy: { name: 'asc' } }).catch(() => []),
  ]);
  res.json({ success: true, data: {
    suppliers, assetCategories: categories,
    accounts: ICT_ACCOUNTS.map((key) => ({ key, label: SERVICE_ACCOUNTS[key], capitalised: key === 'IT_EQUIPMENT' })),
    can: { request: ICT_PURCHASE_ROLES.includes(req.user.role) || req.user.role === 'SUPER_ADMIN', buy: buyerRolesFor('ICT').includes(req.user.role) },
  } });
});
