/*
 * Workshop & Stores → Stores API (/api/workshop/stores/…): stores, stock,
 * receipts, transfers, adjustments, material requisitions, stocktakes and
 * the stock picture. The stock rules live in services/stores/*.
 */
import prisma from '../../config/prisma.js';
import { storesAnalytics } from '../../services/stores/analytics.service.js';
import { storesDashboard } from '../../services/stores/dashboard.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany, companyScopeWhere } from '../../utils/companyScope.js';
import { notify } from '../../services/notification.service.js';
import { companyUsers } from '../../services/approvals/chain.service.js';
import { notifyOperationalApprovers, operationalView } from '../../services/approvals/operational.service.js';
import {
  STORE_CATEGORIES, CATEGORY_LABELS, ISSUE_ACCOUNTS, adjustStock, available, nextStoresNumber, receiveStock, transferStock, warehouseOf, defaultWarehouse,
} from '../../services/stores/stock.service.js';
import {
  REQUISITION_APPROVERS, PPE_APPROVERS, approversFor, approveRequisition, closeRequisition, createRequisition, issueRequisition, lineState, rejectRequisition, returnRequisition, topUpRequisition, topUpWaiting,
} from '../../services/stores/requisitions.service.js';
import { countVariances, loadStockPicture, openCount, postCount, saveCount } from '../../services/stores/stores.service.js';
import { groupReceipts, unbilledReceipts } from '../../services/stores/accounting.js';

// Who works in Stores. A store's keeper may run that store whatever their role.
export const STORES_VIEW_ROLES = ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'GCFO', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'COMPLIANCE_MANAGER', 'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER', 'PROCUREMENT_TRAINEE'];
export const STORES_REQUEST_ROLES = ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
export const STORES_OPERATE_ROLES = ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER'];

const MOVEMENT_TAKE = 500;

// Stores rows always belong to one company: no "shared" rows.
const scope = (req) => companyScopeWhere(req.user, 'companyId', req.actingCompanyId, { includeShared: false });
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
async function assertView(req) {
  if (STORES_VIEW_ROLES.includes(req.user.role)) return;
  if ((await keeperOf(req.user)).size) return;
  throw ApiError.forbidden('Stores is for Workshop, store keepers, Finance and managers');
}
async function assertOperate(req, companyId, warehouseIds) {
  if (STORES_OPERATE_ROLES.includes(req.user.role)) return;
  const mine = await keeperOf(req.user, companyId);
  if (warehouseIds.every((w) => mine.has(w))) return;
  throw ApiError.forbidden('Only a Workshop Manager or the store keeper can do this');
}
async function assertRequest(req, companyId) {
  if (STORES_REQUEST_ROLES.includes(req.user.role)) return;
  if ((await keeperOf(req.user, companyId)).size) return;
  throw ApiError.forbidden('You cannot raise Stores requisitions');
}
const audit = (req, action, entity, entityId, metadata = {}) => logActivity({ userId: req.user.id, action, entity, entityId, metadata, ipAddress: req.ip }).catch(() => null);
const tell = (userIds, payload) => Promise.all([...new Set(userIds.filter(Boolean))].map((userId) => notify({ userId, type: 'FLEET', link: '/stores/requisitions', ...payload }).catch(() => null)));

async function nameMaps(rows) {
  const itemIds = new Set(); const whIds = new Set(); const userIds = new Set(); const jobIds = new Set(); const vehIds = new Set(); const empIds = new Set();
  for (const r of rows) {
    if (r.itemId) itemIds.add(r.itemId);
    // A grouped stock receipt carries lines as a count, not as rows.
    (Array.isArray(r.lines) ? r.lines : []).forEach((l) => itemIds.add(l.itemId));
    [r.warehouseId, r.toWarehouseId].filter(Boolean).forEach((w) => whIds.add(w));
    [r.requestedById, r.approvedById, r.performedBy, r.createdById, r.postedById, r.keeperId].filter(Boolean).forEach((u) => userIds.add(u));
    if (r.jobId) jobIds.add(r.jobId);
    if (r.vehicleId) vehIds.add(r.vehicleId);
    if (r.recipientEmployeeId) empIds.add(r.recipientEmployeeId);
  }
  const [items, whs, users, jobs, vehicles, emps] = await Promise.all([
    itemIds.size ? prisma.inventoryItem.findMany({ where: { id: { in: [...itemIds] } }, select: { id: true, sku: true, name: true, unit: true, category: true } }) : [],
    whIds.size ? prisma.storeWarehouse.findMany({ where: { id: { in: [...whIds] } }, select: { id: true, code: true, name: true } }) : [],
    userIds.size ? prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, firstName: true, lastName: true } }) : [],
    jobIds.size ? prisma.workshopJob.findMany({ where: { id: { in: [...jobIds] } }, select: { id: true, jobNumber: true, status: true, vehicleId: true } }) : [],
    vehIds.size ? prisma.vehicle.findMany({ where: { id: { in: [...vehIds] } }, select: { id: true, registrationNumber: true } }) : [],
    empIds.size ? prisma.employee.findMany({ where: { id: { in: [...empIds] } }, select: { id: true, firstName: true, lastName: true } }).catch(() => []) : [],
  ]);
  const by = (list) => new Map(list.map((x) => [x.id, x]));
  const u = by(users);
  return { items: by(items), warehouses: by(whs), user: (id) => (u.get(id) ? `${u.get(id).firstName || ''} ${u.get(id).lastName || ''}`.trim() : null), jobs: by(jobs), vehicles: by(vehicles), employee: (id) => { const e = emps.find((x) => x.id === id); return e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() : null; } };
}

function shapeRequisition(r, maps, actor) {
  const lines = (r.lines || []).map((l) => ({ ...l, item: maps.items.get(l.itemId) || null, ...lineState(l) }));
  const { approvalProgress, ...record } = r;
  return {
    ...record, lines, approval: operationalView(approvalProgress, actor, r.requestedById),
    warehouse: maps.warehouses.get(r.warehouseId) || null,
    job: r.jobId ? maps.jobs.get(r.jobId) || null : null,
    vehicle: r.vehicleId ? maps.vehicles.get(r.vehicleId) || null : null,
    requestedByName: maps.user(r.requestedById), approvedByName: maps.user(r.approvedById),
    recipientName: r.recipientEmployeeId && maps.employee ? maps.employee(r.recipientEmployeeId) : null,
    shortLines: lines.filter((l) => l.short > 0 && ['APPROVED', 'PARTIALLY_ISSUED'].includes(r.status)).length,
  };
}
async function oneRequisition(id, actor) {
  const r = await prisma.materialRequisition.findUnique({ where: { id }, include: { lines: true } });
  return shapeRequisition(r, await nameMaps([r]), actor);
}

const tellRequisitionLevel = (r) => notifyOperationalApprovers(r.approvalProgress, r.companyId, r.requestedById, {
  title: `Requisition ${r.number} to approve`, link: '/stores/requisitions',
}).catch(() => null);

/* ── Overview & reference data ─────────────────────────────────────────── */

export const meta = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = await scope(req);
  const warehouses = await prisma.storeWarehouse.findMany({ where, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  const maps = await nameMaps(warehouses);
  const mine = await keeperOf(req.user);
  res.json({ success: true, data: {
    categories: STORE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] || c, account: ISSUE_ACCOUNTS[c] })),
    warehouses: warehouses.map((w) => ({ ...w, keeperName: maps.user(w.keeperId) })),
    can: {
      operate: STORES_OPERATE_ROLES.includes(req.user.role) || mine.size > 0,
      operateAll: STORES_OPERATE_ROLES.includes(req.user.role),
      keeperOf: [...mine],
      request: STORES_REQUEST_ROLES.includes(req.user.role) || mine.size > 0,
      approve: REQUISITION_APPROVERS.includes(req.user.role),
      approvePpe: PPE_APPROVERS.includes(req.user.role),
      manage: STORES_OPERATE_ROLES.includes(req.user.role),
      postCount: [...REQUISITION_APPROVERS, 'FINANCE_MANAGER'].includes(req.user.role),
    },
  } });
});

export const overview = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = await scope(req);
  const [pic, pending, approvedOpen, receipts] = await Promise.all([
    loadStockPicture(where),
    prisma.materialRequisition.count({ where: { ...where, status: 'SUBMITTED' } }),
    prisma.materialRequisition.findMany({ where: { ...where, status: { in: ['APPROVED', 'PARTIALLY_ISSUED'] } }, include: { lines: true } }),
    unbilledReceipts(where),
  ]);
  res.json({ success: true, data: {
    totalValue: pic.totalValue, byWarehouse: pic.byWarehouse, byCategory: pic.byCategory,
    lowCount: pic.low.length, slowCount: pic.slowMoving.length, low: pic.low.slice(0, 20), slowMoving: pic.slowMoving.slice(0, 20),
    pendingApproval: pending,
    toIssue: approvedOpen.filter((r) => r.lines.some((l) => lineState(l).reserved > 0)).length,
    waitingStock: approvedOpen.filter((r) => r.lines.some((l) => lineState(l).short > 0)).length,
    unbilledReceipts: receipts.length, unbilledValue: Math.round(receipts.reduce((s, r) => s + r.value, 0) * 100) / 100,
  } });
});

export const valuation = asyncHandler(async (req, res) => {
  await assertView(req);
  res.json({ success: true, data: await loadStockPicture(await scope(req)) });
});

/* ── Stores (warehouses) ───────────────────────────────────────────────── */

export const createWarehouse = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!STORES_OPERATE_ROLES.includes(req.user.role)) throw ApiError.forbidden('Only a Workshop Manager can add stores');
  const code = String(req.body.code || '').trim().toUpperCase();
  const name = String(req.body.name || '').trim();
  if (!code || !name) throw ApiError.badRequest('Enter the store code and name');
  const row = await prisma.storeWarehouse.create({ data: {
    companyId, code, name, kind: String(req.body.kind || 'MAIN').toUpperCase(), location: req.body.location || null,
    keeperId: req.body.keeperId || null, notes: req.body.notes || null, createdById: req.user.id,
  } }).catch((e) => { if (e.code === 'P2002') throw ApiError.conflict('A store with this code already exists'); throw e; });
  await audit(req, 'CREATE', 'StoreWarehouse', row.id, { code });
  res.status(201).json({ success: true, data: row });
});

export const updateWarehouse = asyncHandler(async (req, res) => {
  const w = await prisma.storeWarehouse.findUnique({ where: { id: req.params.id } });
  if (!w || !(await canAccessCompany(req.user, w.companyId))) throw ApiError.notFound('Store not found');
  if (!STORES_OPERATE_ROLES.includes(req.user.role)) throw ApiError.forbidden('Only a Workshop Manager can change stores');
  if (req.body.isActive === false) {
    const held = await prisma.stockBalance.findMany({ where: { warehouseId: w.id } });
    if (held.some((b) => Number(b.quantity) > 0)) throw ApiError.conflict('Move or adjust the stock in this store before closing it');
  }
  const data = {};
  for (const k of ['name', 'location', 'notes', 'keeperId']) if (req.body[k] !== undefined) data[k] = req.body[k] || null;
  if (req.body.kind) data.kind = String(req.body.kind).toUpperCase();
  if (req.body.isActive !== undefined) data.isActive = !!req.body.isActive;
  if (data.name === null) throw ApiError.badRequest('A store needs a name');
  const row = await prisma.storeWarehouse.update({ where: { id: w.id }, data });
  await audit(req, 'UPDATE', 'StoreWarehouse', w.id, data);
  res.json({ success: true, data: row });
});

/* ── Stock ─────────────────────────────────────────────────────────────── */

// GET /stock?warehouseId&category&search&low=1 — one row per item, with each store's balance.
export const listStock = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = await scope(req);
  const itemWhere = { ...where, category: { in: req.query.category ? [String(req.query.category)] : STORE_CATEGORIES } };
  if (req.query.search) itemWhere.OR = [{ name: { contains: String(req.query.search), mode: 'insensitive' } }, { sku: { contains: String(req.query.search), mode: 'insensitive' } }];
  const items = await prisma.inventoryItem.findMany({ where: itemWhere, orderBy: [{ category: 'asc' }, { name: 'asc' }], take: 2000 });
  const balances = items.length ? await prisma.stockBalance.findMany({ where: { itemId: { in: items.map((i) => i.id) }, ...(req.query.warehouseId ? { warehouseId: String(req.query.warehouseId) } : {}) } }) : [];
  const whs = await prisma.storeWarehouse.findMany({ where });
  const whName = new Map(whs.map((w) => [w.id, w]));
  const byItem = new Map();
  balances.forEach((b) => byItem.set(b.itemId, [...(byItem.get(b.itemId) || []), b]));
  let rows = items.map((i) => {
    const bs = byItem.get(i.id) || [];
    // Before Stores first touches an item, its stock is the old item quantity.
    const legacy = !bs.length;
    const quantity = legacy ? Number(i.quantity || 0) : bs.reduce((s, b) => s + Number(b.quantity), 0);
    const reserved = bs.reduce((s, b) => s + Number(b.reserved), 0);
    const value = legacy ? quantity * Number(i.unitCost || 0) : bs.reduce((s, b) => s + Number(b.quantity) * Number(b.avgCost), 0);
    const minSum = bs.filter((b) => b.minLevel != null).reduce((s, b) => s + Number(b.minLevel), 0);
    const reorderLevel = bs.some((b) => b.minLevel != null) ? minSum : Number(i.reorderLevel || 0);
    const free = Math.round((quantity - reserved) * 1000) / 1000;
    return {
      ...i, categoryLabel: CATEGORY_LABELS[i.category] || i.category,
      onHand: Math.round(quantity * 1000) / 1000, reserved: Math.round(reserved * 1000) / 1000, free,
      value: Math.round(value * 100) / 100, averageCost: quantity > 0 ? Math.round((value / quantity) * 100) / 100 : Number(i.unitCost || 0),
      reorderLevel, low: free <= reorderLevel,
      balances: bs.map((b) => ({ ...b, warehouse: whName.get(b.warehouseId) ? { id: b.warehouseId, code: whName.get(b.warehouseId).code, name: whName.get(b.warehouseId).name } : null, free: available(b) })),
    };
  });
  if (req.query.warehouseId) rows = rows.filter((r) => r.balances.length);
  if (req.query.low === '1') rows = rows.filter((r) => r.low);
  res.json({ success: true, data: rows });
});

// POST /items — a new Stores item, optionally with opening stock in a store.
export const createItem = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!STORES_OPERATE_ROLES.includes(req.user.role)) throw ApiError.forbidden('Only a Workshop Manager can add stock items');
  const category = String(req.body.category || 'SPARE_PART').toUpperCase();
  if (!STORE_CATEGORIES.includes(category)) throw ApiError.badRequest('Choose a Stores category');
  const sku = String(req.body.sku || '').trim();
  const name = String(req.body.name || '').trim();
  if (!sku || !name) throw ApiError.badRequest('Enter the SKU and name');
  const opening = Number(req.body.openingQuantity || 0);
  const unitCost = req.body.unitCost === '' || req.body.unitCost == null ? null : Number(req.body.unitCost);
  if (opening < 0 || (unitCost != null && (!Number.isFinite(unitCost) || unitCost < 0))) throw ApiError.badRequest('Quantities and costs cannot be negative');
  const row = await prisma.$transaction(async (tx) => {
    const item = await tx.inventoryItem.create({ data: {
      companyId, allCompanies: false, sku, name, category, unit: req.body.unit || 'pcs', quantity: 0,
      reorderLevel: Math.max(0, Math.floor(Number(req.body.reorderLevel ?? 5))), unitCost, location: req.body.bin || null,
    } }).catch((e) => { if (e.code === 'P2002') throw ApiError.conflict('A stock item with this SKU already exists'); throw e; });
    const wh = req.body.warehouseId ? await warehouseOf(tx, companyId, req.body.warehouseId) : await defaultWarehouse(tx, companyId);
    if (opening > 0) {
      const receiptNo = await nextStoresNumber(tx, 'stockMovement', companyId, 'SR', 'receiptNo');
      await receiveStock(tx, { companyId, warehouseId: wh.id, lines: [{ itemId: item.id, quantity: opening, unitCost: unitCost || 0 }], actor: req.user, mode: 'OPENING', receiptNo });
    } else {
      await tx.stockBalance.create({ data: { companyId, warehouseId: wh.id, itemId: item.id, bin: req.body.bin || null } });
    }
    return tx.inventoryItem.findUnique({ where: { id: item.id } });
  });
  await audit(req, 'CREATE', 'InventoryItem', row.id, { module: 'STORES', category, opening });
  res.status(201).json({ success: true, data: row });
});

// PATCH /items/:id — name, unit, reorder level, category.
export const updateItem = asyncHandler(async (req, res) => {
  const item = await prisma.inventoryItem.findUnique({ where: { id: req.params.id } });
  if (!item || !STORE_CATEGORIES.includes(item.category) || !(await canAccessCompany(req.user, item.companyId))) throw ApiError.notFound('Stock item not found');
  if (!STORES_OPERATE_ROLES.includes(req.user.role)) throw ApiError.forbidden('Only a Workshop Manager can change stock items');
  const data = {};
  if (req.body.name) data.name = String(req.body.name).trim();
  if (req.body.unit) data.unit = String(req.body.unit).trim();
  if (req.body.reorderLevel !== undefined) data.reorderLevel = Math.max(0, Math.floor(Number(req.body.reorderLevel || 0)));
  if (req.body.category) {
    const c = String(req.body.category).toUpperCase();
    if (!STORE_CATEGORIES.includes(c)) throw ApiError.badRequest('Choose a Stores category');
    data.category = c;
  }
  const row = await prisma.inventoryItem.update({ where: { id: item.id }, data });
  await audit(req, 'UPDATE', 'InventoryItem', item.id, data);
  res.json({ success: true, data: row });
});

// PATCH /balances/:id — bin and the store's own reorder level.
export const updateBalance = asyncHandler(async (req, res) => {
  const b = await prisma.stockBalance.findUnique({ where: { id: req.params.id } });
  if (!b || !(await canAccessCompany(req.user, b.companyId))) throw ApiError.notFound('Stock line not found');
  await assertOperate(req, b.companyId, [b.warehouseId]);
  const data = {};
  if (req.body.bin !== undefined) data.bin = req.body.bin || null;
  if (req.body.minLevel !== undefined) {
    const v = req.body.minLevel === '' || req.body.minLevel == null ? null : Number(req.body.minLevel);
    if (v != null && (!Number.isFinite(v) || v < 0)) throw ApiError.badRequest('The reorder level cannot be negative');
    data.minLevel = v;
  }
  const row = await prisma.stockBalance.update({ where: { id: b.id }, data });
  await audit(req, 'UPDATE', 'StockBalance', b.id, data);
  res.json({ success: true, data: row });
});

/* ── Receipts, transfers, adjustments, movements ───────────────────────── */

// GET /receipts — receipts with whether Finance has billed them.
export const listReceipts = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = await scope(req);
  const rows = await prisma.stockMovement.findMany({ where: { ...where, kind: 'RECEIPT', receiptNo: { not: null } }, orderBy: { createdAt: 'desc' }, take: 2000 });
  const receipts = groupReceipts(rows);
  const bills = receipts.length ? await prisma.finSupplierBill.findMany({ where: { stockReceiptNo: { in: receipts.map((r) => r.receiptNo) }, status: { notIn: ['CANCELLED', 'REJECTED'] } }, select: { id: true, number: true, status: true, stockReceiptNo: true, companyId: true, amount: true } }) : [];
  const billOf = new Map(bills.map((b) => [`${b.companyId}:${b.stockReceiptNo}`, b]));
  const maps = await nameMaps(receipts);
  res.json({ success: true, data: receipts.map((r) => ({ ...r, warehouse: maps.warehouses.get(r.warehouseId) || null, bill: billOf.get(`${r.companyId}:${r.receiptNo}`) || null })) });
});

// POST /receipts { warehouseId, supplierName, vendorId?, supplierRef?, currency?, lines: [{ itemId, quantity, unitCost }] }
export const receive = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  // Before any store exists, the company's main store is created on the first receipt.
  const warehouseId = req.body.warehouseId || (await prisma.$transaction((tx) => defaultWarehouse(tx, companyId))).id;
  await assertOperate(req, companyId, [warehouseId]);
  const { movements, receiptNo, topped } = await prisma.$transaction(async (tx) => {
    const no = await nextStoresNumber(tx, 'stockMovement', companyId, 'SR', 'receiptNo');
    const mv = await receiveStock(tx, {
      companyId, warehouseId, lines: req.body.lines, actor: req.user, receiptNo: no,
      vendorId: req.body.vendorId || null, supplierName: req.body.supplierName ? String(req.body.supplierName).trim() : null,
      supplierRef: req.body.supplierRef || null, currency: req.body.currency || 'TZS',
    });
    const t = await topUpWaiting(tx, { companyId, warehouseId, itemIds: mv.map((m) => m.itemId) });
    return { movements: mv, receiptNo: no, topped: t };
  });
  await audit(req, 'STOCK_RECEIPT', 'StockMovement', receiptNo, { lines: movements.length, value: movements.reduce((s, m) => s + Number(m.totalCost), 0) });
  for (const r of topped) await tell([r.requestedById], { title: `Stock arrived for ${r.number}`, message: 'Items you were waiting for are now reserved and can be issued.' });
  res.status(201).json({ success: true, data: { receiptNo, movements, requisitionsTopped: topped.map((r) => r.number) } });
});

// POST /transfers { fromWarehouseId, toWarehouseId, lines: [{ itemId, quantity }], reason? }
export const transfer = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  const { fromWarehouseId, toWarehouseId } = req.body;
  if (!fromWarehouseId || !toWarehouseId) throw ApiError.badRequest('Choose both stores');
  await assertOperate(req, companyId, [fromWarehouseId]);
  const lines = req.body.lines || [];
  if (!lines.length) throw ApiError.badRequest('Add at least one item to move');
  const out = await prisma.$transaction(async (tx) => {
    const mv = [];
    for (const l of lines) mv.push(await transferStock(tx, { companyId, fromWarehouseId, toWarehouseId, itemId: l.itemId, quantity: l.quantity, actor: req.user, reason: req.body.reason || null }));
    await topUpWaiting(tx, { companyId, warehouseId: toWarehouseId, itemIds: lines.map((l) => l.itemId) });
    return mv;
  });
  await audit(req, 'STOCK_TRANSFER', 'StockMovement', out[0]?.id, { fromWarehouseId, toWarehouseId, lines: out.length });
  res.status(201).json({ success: true, data: out });
});

// POST /adjustments { warehouseId, itemId, newQuantity | delta, unitCost?, reason }
export const adjust = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  const { warehouseId, itemId } = req.body;
  if (!warehouseId || !itemId) throw ApiError.badRequest('Choose the store and item');
  // Correcting stock changes the books: Workshop / Department Managers only, not store keepers.
  if (!STORES_OPERATE_ROLES.includes(req.user.role)) throw ApiError.forbidden('Only a Workshop or Department Manager can adjust stock');
  const mv = await prisma.$transaction(async (tx) => {
    await warehouseOf(tx, companyId, warehouseId);
    return adjustStock(tx, {
      companyId, warehouseId, itemId, actor: req.user, reason: req.body.reason,
      ...(req.body.delta != null && req.body.delta !== '' ? { delta: Number(req.body.delta) } : { newQuantity: Number(req.body.newQuantity) }),
      unitCost: req.body.unitCost === '' || req.body.unitCost == null ? null : Number(req.body.unitCost),
    });
  });
  if (!mv) throw ApiError.badRequest('That is already the quantity held');
  await audit(req, 'STOCK_ADJUSTMENT', 'StockMovement', mv.id, { itemId, warehouseId, qty: Number(mv.qty), reason: req.body.reason });
  res.status(201).json({ success: true, data: mv });
});

// GET /movements?itemId&warehouseId&kind&jobId&vehicleId&from&to
/** GET /stores/dashboard?months=6|12 — the Stores & Procurement dashboard. */
export const dashboard = asyncHandler(async (req, res) => {
  await assertView(req);
  res.json({ success: true, data: await storesDashboard(await scope(req), { companyId: req.actingCompanyId || req.user.companyId || null, months: req.query.months }) });
});

/** GET /stores/analytics?from=&to= — usage, slow and dead stock, stock-outs, ABC and reorder suggestions. */
export const analytics = asyncHandler(async (req, res) => {
  await assertView(req);
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : undefined);
  res.json({ success: true, data: await storesAnalytics(await scope(req), { from: day(req.query.from), to: day(req.query.to) }) });
});

export const listMovements = asyncHandler(async (req, res) => {
  await assertView(req);
  const where = { ...(await scope(req)), kind: { not: null } };
  for (const k of ['itemId', 'jobId', 'vehicleId', 'requisitionId', 'receiptNo']) if (req.query[k]) where[k] = String(req.query[k]);
  if (req.query.kind) where.kind = String(req.query.kind);
  if (req.query.warehouseId) where.OR = [{ warehouseId: String(req.query.warehouseId) }, { toWarehouseId: String(req.query.warehouseId) }];
  if (req.query.from || req.query.to) where.createdAt = { ...(req.query.from ? { gte: new Date(req.query.from) } : {}), ...(req.query.to ? { lte: new Date(`${req.query.to}T23:59:59.999Z`) } : {}) };
  const rows = await prisma.stockMovement.findMany({ where, orderBy: { createdAt: 'desc' }, take: MOVEMENT_TAKE });
  const maps = await nameMaps(rows);
  res.json({ success: true, data: rows.map((m) => ({
    ...m, item: maps.items.get(m.itemId) || null, warehouse: maps.warehouses.get(m.warehouseId) || null, toWarehouse: maps.warehouses.get(m.toWarehouseId) || null,
    job: m.jobId ? maps.jobs.get(m.jobId) || null : null, vehicle: m.vehicleId ? maps.vehicles.get(m.vehicleId) || null : null, performedByName: maps.user(m.performedBy),
  })) });
});

/* ── Requisitions ──────────────────────────────────────────────────────── */

export const listRequisitions = asyncHandler(async (req, res) => {
  await assertView(req).catch(async (e) => { if (!STORES_REQUEST_ROLES.includes(req.user.role)) throw e; });
  const where = await scope(req);
  if (req.query.status === 'OPEN') where.status = { in: ['SUBMITTED', 'APPROVED', 'PARTIALLY_ISSUED'] };
  else if (req.query.status) where.status = String(req.query.status);
  if (req.query.jobId) where.jobId = String(req.query.jobId);
  if (req.query.purpose) where.purpose = String(req.query.purpose).toUpperCase();
  if (req.query.mine === '1') where.requestedById = req.user.id;
  const rows = await prisma.materialRequisition.findMany({ where, include: { lines: true }, orderBy: { createdAt: 'desc' }, take: 500 });
  const maps = await nameMaps(rows);
  res.json({ success: true, data: rows.map((r) => shapeRequisition(r, maps, req.user)) });
});

export const getRequisition = asyncHandler(async (req, res) => {
  const r = await prisma.materialRequisition.findUnique({ where: { id: req.params.id }, include: { lines: true } });
  if (!r || !(await canAccessCompany(req.user, r.companyId))) throw ApiError.notFound('Requisition not found');
  const movements = await prisma.stockMovement.findMany({ where: { requisitionId: r.id }, orderBy: { createdAt: 'asc' } });
  const maps = await nameMaps([r, ...movements]);
  res.json({ success: true, data: { ...shapeRequisition(r, maps, req.user), movements: movements.map((m) => ({ ...m, item: maps.items.get(m.itemId) || null, performedByName: maps.user(m.performedBy) })) } });
});

export const createRequisitionHandler = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  await assertRequest(req, companyId);
  const r = await prisma.$transaction((tx) => createRequisition(tx, { ...req.body, companyId }, req.user));
  await audit(req, 'CREATE', 'MaterialRequisition', r.id, { number: r.number, jobId: r.jobId, lines: r.lines.length });
  if (r.approvalProgress) await tellRequisitionLevel(r);
  else {
    const approvers = (await companyUsers(companyId, approversFor(r.purpose).filter((x) => x !== 'SUPER_ADMIN')).catch(() => [])).map((u) => u.id).filter((id) => id !== req.user.id);
    await tell(approvers, { title: `${r.purpose === 'PPE' ? 'PPE requisition' : 'Requisition'} ${r.number} to approve`, message: `${r.lines.length} item${r.lines.length === 1 ? '' : 's'}${r.priority === 'URGENT' ? ' · URGENT' : ''}`, severity: r.priority === 'URGENT' ? 'ACTION_REQUIRED' : undefined });
  }
  res.status(201).json({ success: true, data: await oneRequisition(r.id, req.user) });
});

async function act(req, fn) {
  const r0 = await prisma.materialRequisition.findUnique({ where: { id: req.params.id } });
  if (!r0 || !(await canAccessCompany(req.user, r0.companyId))) throw ApiError.notFound('Requisition not found');
  return { r0, out: await prisma.$transaction((tx) => fn(tx, r0)) };
}

export const approveRequisitionHandler = asyncHandler(async (req, res) => {
  const { out } = await act(req, (tx) => approveRequisition(tx, req.params.id, req.user, { lines: req.body.lines || [] }));
  if (out.status === 'SUBMITTED') {
    await audit(req, 'APPROVE_STEP', 'MaterialRequisition', out.id, { level: out.approvalProgress.decisions.length });
    await tellRequisitionLevel(out);
    return res.json({ success: true, data: await oneRequisition(out.id, req.user) });
  }
  const short = out.lines.filter((l) => lineState(l).short > 0);
  await audit(req, 'APPROVE', 'MaterialRequisition', out.id, { short: short.length });
  const w = await prisma.storeWarehouse.findUnique({ where: { id: out.warehouseId }, select: { keeperId: true } });
  await tell([out.requestedById, w?.keeperId], { title: `Requisition ${out.number} approved`, message: short.length ? `${short.length} item${short.length === 1 ? ' is' : 's are'} short in the store and will be reserved when stock arrives.` : 'All items are reserved and ready to issue.' });
  res.json({ success: true, data: await oneRequisition(out.id, req.user) });
});

export const rejectRequisitionHandler = asyncHandler(async (req, res) => {
  const { out } = await act(req, (tx) => rejectRequisition(tx, req.params.id, req.user, { reason: req.body.reason }));
  await audit(req, 'REJECT', 'MaterialRequisition', out.id, { reason: req.body.reason });
  await tell([out.requestedById], { title: `Requisition ${out.number} rejected`, message: req.body.reason });
  res.json({ success: true, data: await oneRequisition(out.id, req.user) });
});

export const issueRequisitionHandler = asyncHandler(async (req, res) => {
  const { r0, out } = await act(req, async (tx, r) => {
    await assertOperate(req, r.companyId, [r.warehouseId]);
    return issueRequisition(tx, req.params.id, req.user, { lines: req.body.lines || null });
  });
  await audit(req, 'ISSUE', 'MaterialRequisition', r0.id, { issued: out.issued.map((i) => ({ itemId: i.itemId, quantity: i.quantity, totalCost: i.totalCost })) });
  await tell([r0.requestedById], { title: `Stores issued items on ${r0.number}`, message: out.issued.map((i) => `${i.quantity} × ${i.name}`).join(', ') });
  res.json({ success: true, data: await oneRequisition(r0.id, req.user), issued: out.issued });
});

export const returnRequisitionHandler = asyncHandler(async (req, res) => {
  const { r0 } = await act(req, async (tx, r) => {
    await assertOperate(req, r.companyId, [r.warehouseId]);
    return returnRequisition(tx, req.params.id, req.user, { lineId: req.body.lineId, quantity: req.body.quantity, reason: req.body.reason });
  });
  await audit(req, 'RETURN', 'MaterialRequisition', r0.id, { lineId: req.body.lineId, quantity: req.body.quantity });
  res.json({ success: true, data: await oneRequisition(r0.id, req.user) });
});

export const closeRequisitionHandler = asyncHandler(async (req, res) => {
  const { r0 } = await act(req, (tx) => closeRequisition(tx, req.params.id, req.user, { reason: req.body.reason }));
  await audit(req, 'CLOSE', 'MaterialRequisition', r0.id, { reason: req.body.reason });
  res.json({ success: true, data: await oneRequisition(r0.id, req.user) });
});

export const reserveRequisitionHandler = asyncHandler(async (req, res) => {
  const { r0, out } = await act(req, async (tx, r) => {
    await assertOperate(req, r.companyId, [r.warehouseId]);
    if (!['APPROVED', 'PARTIALLY_ISSUED'].includes(r.status)) throw ApiError.conflict('Only an approved requisition can reserve stock');
    const fresh = await tx.materialRequisition.findUnique({ where: { id: r.id }, include: { lines: true } });
    return topUpRequisition(tx, fresh, req.user);
  });
  await audit(req, 'RESERVE', 'MaterialRequisition', r0.id, { added: out });
  res.json({ success: true, data: await oneRequisition(r0.id, req.user), reserved: out });
});

/* ── Stocktakes ────────────────────────────────────────────────────────── */

async function shapeCount(c) {
  const maps = await nameMaps([c]);
  const variances = countVariances(c.lines);
  return {
    ...c, warehouse: maps.warehouses.get(c.warehouseId) || null, createdByName: maps.user(c.createdById), postedByName: maps.user(c.postedById),
    lines: c.lines.map((l) => ({ ...l, item: maps.items.get(l.itemId) || null })).sort((a, b) => String(a.item?.name).localeCompare(String(b.item?.name))),
    counted: variances.length, varianceValue: Math.round(variances.reduce((s, v) => s + v.value, 0) * 100) / 100,
  };
}

export const listCounts = asyncHandler(async (req, res) => {
  await assertView(req);
  const rows = await prisma.stockCount.findMany({ where: await scope(req), include: { lines: true }, orderBy: { createdAt: 'desc' }, take: 200 });
  res.json({ success: true, data: await Promise.all(rows.map(shapeCount)) });
});

export const getCount = asyncHandler(async (req, res) => {
  const c = await prisma.stockCount.findUnique({ where: { id: req.params.id }, include: { lines: true } });
  if (!c || !(await canAccessCompany(req.user, c.companyId))) throw ApiError.notFound('Stocktake not found');
  res.json({ success: true, data: await shapeCount(c) });
});

export const openCountHandler = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!req.body.warehouseId) throw ApiError.badRequest('Choose the store to count');
  await assertOperate(req, companyId, [req.body.warehouseId]);
  const c = await prisma.$transaction((tx) => openCount(tx, { companyId, warehouseId: req.body.warehouseId, category: req.body.category || null, notes: req.body.notes || null }, req.user));
  await audit(req, 'CREATE', 'StockCount', c.id, { number: c.number, lines: c.lines.length });
  res.status(201).json({ success: true, data: await shapeCount(c) });
});

export const saveCountHandler = asyncHandler(async (req, res) => {
  const c0 = await prisma.stockCount.findUnique({ where: { id: req.params.id } });
  if (!c0 || !(await canAccessCompany(req.user, c0.companyId))) throw ApiError.notFound('Stocktake not found');
  await assertOperate(req, c0.companyId, [c0.warehouseId]);
  const c = await prisma.$transaction((tx) => saveCount(tx, c0.id, req.body.lines || []));
  res.json({ success: true, data: await shapeCount(c) });
});

export const postCountHandler = asyncHandler(async (req, res) => {
  const c0 = await prisma.stockCount.findUnique({ where: { id: req.params.id } });
  if (!c0 || !(await canAccessCompany(req.user, c0.companyId))) throw ApiError.notFound('Stocktake not found');
  const { count, variances } = await prisma.$transaction((tx) => postCount(tx, c0.id, req.user));
  await audit(req, 'POST', 'StockCount', c0.id, { variances: variances.filter((v) => v.diff !== 0).length, value: variances.reduce((s, v) => s + v.value, 0) });
  res.json({ success: true, data: await shapeCount(count) });
});

export const cancelCountHandler = asyncHandler(async (req, res) => {
  const c0 = await prisma.stockCount.findUnique({ where: { id: req.params.id } });
  if (!c0 || !(await canAccessCompany(req.user, c0.companyId))) throw ApiError.notFound('Stocktake not found');
  await assertOperate(req, c0.companyId, [c0.warehouseId]);
  const done = await prisma.stockCount.updateMany({ where: { id: c0.id, status: 'OPEN' }, data: { status: 'CANCELLED' } });
  if (done.count !== 1) throw ApiError.conflict('This stocktake is already closed');
  await audit(req, 'CANCEL', 'StockCount', c0.id);
  res.json({ success: true });
});

