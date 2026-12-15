/*
 * Stores: stock held per store (StockBalance) at a weighted average cost.
 *
 * InventoryItem stays the one item list for the whole system; a balance row
 * says how much of an item one store holds, how much of it is reserved for
 * approved requisitions and at what average unit cost. Every change is a
 * StockMovement carrying its value and what it was for (job card, truck, trip,
 * requisition, stocktake), so each shilling of stock can be traced, and the
 * journal (finance/journal.service.js) posts each movement once, keyed
 * STOCK:<movement id>:
 *
 *   OPENING     Dr stores stock        Cr opening balances
 *   RECEIPT     Dr stores stock        Cr goods received not yet billed
 *   ISSUE       Dr expense (by item)   Cr stores stock
 *   RETURN      Dr stores stock        Cr the expense it was issued to
 *   ADJUSTMENT / STOCKTAKE  gain: Dr stores stock, Cr stock adjustments; loss: the reverse
 *   TRANSFER    nothing (stock stays in the same account)
 *
 * The supplier's bill for a receipt (FinSupplierBill.stockReceiptNo) then
 * clears goods received against the supplier (stores/accounting.js).
 *
 * Every function takes the transaction client first and locks the balance
 * rows it changes, so two store clerks can't both take the last unit.
 */
import Decimal from 'decimal.js';
import ApiError from '../../utils/ApiError.js';

const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const q3 = (d) => D(d).toDecimalPlaces(3).toNumber();
const c4 = (d) => D(d).toDecimalPlaces(4).toNumber();
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();

// Item categories Stores manages. The first seven are the Workshop catalogue's.
export const STORE_CATEGORIES = ['SPARE_PART', 'WORKSHOP_ASSET', 'WORKSHOP_CONSUMABLE', 'SAFETY_ITEM', 'TOOL', 'TYRE', 'OTHER_WORKSHOP', 'LUBRICANT', 'BATTERY', 'PPE'];
export const CATEGORY_LABELS = {
  SPARE_PART: 'Spare parts', TYRE: 'Tyres', LUBRICANT: 'Lubricants & oils', BATTERY: 'Batteries', PPE: 'PPE',
  SAFETY_ITEM: 'Safety equipment', TOOL: 'Tools', WORKSHOP_CONSUMABLE: 'Consumables', WORKSHOP_ASSET: 'Workshop equipment', OTHER_WORKSHOP: 'Other',
};

// Where an issue is charged, by item category (accounts in finance/journal.service.js MANUAL_ACCOUNTS).
export const ISSUE_ACCOUNTS = {
  SPARE_PART: 'MAINTENANCE_PARTS_EXPENSE', BATTERY: 'MAINTENANCE_PARTS_EXPENSE', OTHER_WORKSHOP: 'MAINTENANCE_PARTS_EXPENSE',
  TYRE: 'TYRE_EXPENSE',
  LUBRICANT: 'LUBRICANT_EXPENSE',
  WORKSHOP_CONSUMABLE: 'WORKSHOP_CONSUMABLES_EXPENSE', TOOL: 'WORKSHOP_CONSUMABLES_EXPENSE', WORKSHOP_ASSET: 'WORKSHOP_CONSUMABLES_EXPENSE',
  PPE: 'PPE_EXPENSE', SAFETY_ITEM: 'PPE_EXPENSE',
};
export const issueAccountFor = (category) => ISSUE_ACCOUNTS[String(category || '').toUpperCase()] || 'MAINTENANCE_PARTS_EXPENSE';

export const STOCK_KINDS = ['OPENING', 'RECEIPT', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUSTMENT', 'STOCKTAKE'];
const LEGACY_TYPE = { OPENING: 'IN', RECEIPT: 'IN', RETURN: 'IN', ISSUE: 'OUT', TRANSFER: 'ADJUSTMENT', ADJUSTMENT: 'ADJUSTMENT', STOCKTAKE: 'ADJUSTMENT' };

/** New average unit cost after adding qty at unitCost to a balance (pure). */
export function averageCost(onHand, avg, qty, unitCost) {
  const have = D(onHand);
  const add = D(qty);
  const total = have.plus(add);
  if (total.lte(0)) return c4(unitCost ?? avg);
  if (have.lte(0)) return c4(unitCost);
  return c4(have.mul(D(avg)).plus(add.mul(D(unitCost))).div(total));
}

/** What a balance can still give out: on hand less reserved (pure). */
export const available = (b) => q3(D(b?.quantity).minus(D(b?.reserved)));

const positive = (v, what = 'Quantity') => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw ApiError.badRequest(`${what} must be greater than zero`);
  return q3(n);
};

async function lockRow(tx, table, id) {
  if (typeof tx.$executeRawUnsafe !== 'function' || !id) return;
  // Table names are fixed constants below, never user input.
  if (!['StockBalance', 'MaterialRequisition', 'StockCount', 'StoreWarehouse', 'WorkshopJob'].includes(table)) throw new Error('lockRow: unknown table');
  await tx.$executeRawUnsafe(`SELECT id FROM "${table}" WHERE id = $1 FOR UPDATE`, id);
}
export const lockRequisition = (tx, id) => lockRow(tx, 'MaterialRequisition', id);
export const lockCount = (tx, id) => lockRow(tx, 'StockCount', id);
export const lockWarehouse = (tx, id) => lockRow(tx, 'StoreWarehouse', id);
export const lockJob = (tx, id) => lockRow(tx, 'WorkshopJob', id);

/** A store item of this company, or a clear error. */
export async function storeItem(tx, companyId, itemId) {
  const item = await tx.inventoryItem.findUnique({ where: { id: itemId } });
  if (!item || (item.companyId && item.companyId !== companyId)) throw ApiError.badRequest('Stock item not found for this company');
  if (!STORE_CATEGORIES.includes(item.category)) throw ApiError.badRequest(`${item.name} is not a Stores item`);
  return item;
}

export async function warehouseOf(tx, companyId, warehouseId) {
  const w = await tx.storeWarehouse.findUnique({ where: { id: warehouseId } });
  if (!w || w.companyId !== companyId) throw ApiError.badRequest('Store not found for this company');
  if (!w.isActive) throw ApiError.badRequest(`${w.name} is closed`);
  return w;
}

/** The company's main store, created the first time Stores is used. */
export async function defaultWarehouse(tx, companyId) {
  const found = await tx.storeWarehouse.findFirst({ where: { companyId, isActive: true }, orderBy: { createdAt: 'asc' } });
  if (found) return found;
  try {
    return await tx.storeWarehouse.create({ data: { companyId, code: 'MAIN', name: 'Main store', kind: 'MAIN' } });
  } catch (e) {
    if (e?.code !== 'P2002') throw e;
    return tx.storeWarehouse.findFirst({ where: { companyId, code: 'MAIN' } });
  }
}

/** The balance row for an item in a store, created empty if needed, locked. */
export async function lockBalance(tx, { companyId, warehouseId, itemId }) {
  let row = await tx.stockBalance.findFirst({ where: { warehouseId, itemId } });
  if (!row) {
    try {
      row = await tx.stockBalance.create({ data: { companyId, warehouseId, itemId } });
    } catch (e) {
      if (e?.code !== 'P2002') throw e;
      row = await tx.stockBalance.findFirst({ where: { warehouseId, itemId } });
    }
  }
  await lockRow(tx, 'StockBalance', row.id);
  return (await tx.stockBalance.findUnique({ where: { id: row.id } })) || row;
}

/** Keep InventoryItem.quantity (whole units, for older screens) and unitCost equal to what the stores hold. */
export async function syncItemTotal(tx, itemId) {
  const rows = await tx.stockBalance.findMany({ where: { itemId } });
  const qty = rows.reduce((s, r) => s.plus(D(r.quantity)), D(0));
  const value = rows.reduce((s, r) => s.plus(D(r.quantity).mul(D(r.avgCost))), D(0));
  const data = { quantity: Math.max(0, Math.floor(qty.toNumber() + 1e-9)) };
  if (qty.gt(0)) data.unitCost = m2(value.div(qty));
  await tx.inventoryItem.update({ where: { id: itemId }, data });
}

async function record(tx, { item, companyId, kind, warehouseId, toWarehouseId = null, qty, unitCost, actor, reason = null, reference = null, ...links }) {
  const total = m2(D(qty).mul(D(unitCost)));
  return tx.stockMovement.create({ data: {
    itemId: item.id, type: LEGACY_TYPE[kind], quantity: Math.round(Math.abs(Number(qty))),
    reason: reason || kind.toLowerCase(), reference, performedBy: actor?.id || null,
    companyId, warehouseId, toWarehouseId, kind, qty: q3(qty), unitCost: c4(unitCost), totalCost: total,
    currency: links.currency || 'TZS',
    postingKey: links.postingKey || null, jobId: links.jobId || null, vehicleId: links.vehicleId || null, tripId: links.tripId || null,
    requisitionId: links.requisitionId || null, requisitionLineId: links.requisitionLineId || null, countId: links.countId || null,
    vendorId: links.vendorId || null, supplierName: links.supplierName || null, receiptNo: links.receiptNo || null, supplierRef: links.supplierRef || null,
  } });
}

/**
 * Before Stores, an item's stock lived only in InventoryItem.quantity. The
 * first time Stores touches such an item, that stock becomes an opening
 * balance in the main store at the item's unit cost (posted once).
 */
export async function ensureOpening(tx, item, companyId, actor = null) {
  const any = await tx.stockBalance.findFirst({ where: { itemId: item.id } });
  if (any) return null;
  const wh = await defaultWarehouse(tx, companyId);
  const bal = await lockBalance(tx, { companyId, warehouseId: wh.id, itemId: item.id });
  const qty = Number(item.quantity || 0);
  if (qty <= 0) return bal;
  const unitCost = Number(item.unitCost || 0);
  await tx.stockBalance.update({ where: { id: bal.id }, data: { quantity: qty, avgCost: c4(unitCost), bin: item.location || null } });
  await record(tx, { item, companyId, kind: 'OPENING', warehouseId: wh.id, qty, unitCost, actor, reason: 'Opening stock (carried into Stores)', reference: item.sku });
  return bal;
}

/** Add stock to a store and re-average its cost. */
async function addStock(tx, { item, companyId, warehouseId, qty, unitCost, at = new Date() }) {
  const bal = await lockBalance(tx, { companyId, warehouseId, itemId: item.id });
  const avg = averageCost(bal.quantity, bal.avgCost, qty, unitCost);
  return tx.stockBalance.update({ where: { id: bal.id }, data: { quantity: q3(D(bal.quantity).plus(D(qty))), avgCost: avg, lastReceivedAt: at } });
}

/**
 * Receive goods into a store: one receipt number for all its lines.
 * mode SUPPLIER (default) owes the supplier until the bill comes;
 * OPENING records stock already held when Stores started.
 */
export async function receiveStock(tx, { companyId, warehouseId, lines, actor, mode = 'SUPPLIER', receiptNo, vendorId = null, supplierName = null, supplierRef = null, currency = 'TZS', reason = null }) {
  if (!Array.isArray(lines) || !lines.length) throw ApiError.badRequest('Add at least one item to receive');
  if (mode === 'SUPPLIER' && !supplierName && !vendorId) throw ApiError.badRequest('Enter the supplier the goods came from');
  await warehouseOf(tx, companyId, warehouseId);
  const kind = mode === 'OPENING' ? 'OPENING' : 'RECEIPT';
  const out = [];
  for (const l of lines) {
    const qty = positive(l.quantity);
    const unitCost = Number(l.unitCost);
    if (!Number.isFinite(unitCost) || unitCost < 0) throw ApiError.badRequest('Enter the unit cost of each item');
    const item = await storeItem(tx, companyId, l.itemId);
    await ensureOpening(tx, item, companyId, actor);
    await addStock(tx, { item, companyId, warehouseId, qty, unitCost });
    out.push(await record(tx, { item, companyId, kind, warehouseId, qty, unitCost, actor, reason: reason || (kind === 'OPENING' ? 'Opening stock' : `Received from ${supplierName || 'supplier'}`), reference: receiptNo, receiptNo, vendorId, supplierName, supplierRef, currency }));
    await syncItemTotal(tx, item.id);
  }
  return out;
}

/**
 * Take stock out of a store for use, at its average cost. `fromReserved` is
 * how much of qty was already reserved for this purpose (a requisition line):
 * that part may use reserved stock, the rest must be free stock.
 */
export async function issueStock(tx, { companyId, warehouseId, itemId, quantity, fromReserved = 0, actor, reason = null, reference = null, jobId = null, vehicleId = null, tripId = null, requisitionId = null, requisitionLineId = null }) {
  const qty = positive(quantity);
  const item = await storeItem(tx, companyId, itemId);
  await ensureOpening(tx, item, companyId, actor);
  const bal = await lockBalance(tx, { companyId, warehouseId, itemId });
  const reservedUse = Math.min(qty, Number(fromReserved || 0), Number(bal.reserved || 0));
  const free = available(bal);
  if (D(qty).minus(reservedUse).gt(D(free).plus(1e-9)) || D(qty).gt(D(bal.quantity).plus(1e-9))) {
    throw ApiError.conflict(`Not enough ${item.name} in stock: ${q3(free)} ${item.unit || 'unit(s)'} free to issue`);
  }
  const unitCost = Number(bal.avgCost || 0);
  await tx.stockBalance.update({ where: { id: bal.id }, data: {
    quantity: q3(D(bal.quantity).minus(qty)), reserved: q3(Decimal.max(0, D(bal.reserved).minus(reservedUse))), lastIssuedAt: new Date(),
  } });
  const movement = await record(tx, {
    item, companyId, kind: 'ISSUE', warehouseId, qty: -qty, unitCost, actor, reason, reference,
    postingKey: issueAccountFor(item.category), jobId, vehicleId, tripId, requisitionId, requisitionLineId,
  });
  await syncItemTotal(tx, item.id);
  return { movement, item, unitCost, totalCost: m2(D(qty).mul(unitCost)), reservedUsed: reservedUse };
}

/** Put issued stock back on the shelf at the cost it went out at; credits the account it was charged to. */
export async function returnStock(tx, { companyId, warehouseId, itemId, quantity, unitCost, postingKey = null, actor, reason = null, reference = null, jobId = null, vehicleId = null, tripId = null, requisitionId = null, requisitionLineId = null }) {
  const qty = positive(quantity);
  const item = await storeItem(tx, companyId, itemId);
  await ensureOpening(tx, item, companyId, actor);
  const bal0 = await lockBalance(tx, { companyId, warehouseId, itemId });
  const cost = unitCost != null ? Number(unitCost) : Number(bal0.avgCost || 0);
  await addStock(tx, { item, companyId, warehouseId, qty, unitCost: cost });
  const movement = await record(tx, {
    item, companyId, kind: 'RETURN', warehouseId, qty, unitCost: cost, actor, reason: reason || 'Returned to stores', reference,
    postingKey: postingKey || issueAccountFor(item.category), jobId, vehicleId, tripId, requisitionId, requisitionLineId,
  });
  await syncItemTotal(tx, item.id);
  return { movement, item, unitCost: cost };
}

/** Move stock between two stores of the company at the sending store's average cost. */
export async function transferStock(tx, { companyId, fromWarehouseId, toWarehouseId, itemId, quantity, actor, reason = null, reference = null }) {
  if (fromWarehouseId === toWarehouseId) throw ApiError.badRequest('Choose two different stores');
  const qty = positive(quantity);
  await warehouseOf(tx, companyId, fromWarehouseId);
  await warehouseOf(tx, companyId, toWarehouseId);
  const item = await storeItem(tx, companyId, itemId);
  await ensureOpening(tx, item, companyId, actor);
  // Lock in a fixed order so two opposite transfers can't deadlock.
  const [a, b] = [fromWarehouseId, toWarehouseId].sort();
  await lockBalance(tx, { companyId, warehouseId: a, itemId });
  await lockBalance(tx, { companyId, warehouseId: b, itemId });
  const from = await lockBalance(tx, { companyId, warehouseId: fromWarehouseId, itemId });
  if (D(qty).gt(D(available(from)).plus(1e-9))) throw ApiError.conflict(`Only ${available(from)} ${item.unit || 'unit(s)'} of ${item.name} free to move`);
  const unitCost = Number(from.avgCost || 0);
  await tx.stockBalance.update({ where: { id: from.id }, data: { quantity: q3(D(from.quantity).minus(qty)) } });
  await addStock(tx, { item, companyId, warehouseId: toWarehouseId, qty, unitCost });
  const movement = await record(tx, { item, companyId, kind: 'TRANSFER', warehouseId: fromWarehouseId, toWarehouseId, qty: -qty, unitCost, actor, reason: reason || 'Transfer between stores', reference });
  await syncItemTotal(tx, item.id);
  return movement;
}

/**
 * Set a store's quantity of an item (a correction or a stocktake result).
 * A gain is valued at the average cost (or unitCost when the store held none).
 * Stock reserved for requisitions can't be adjusted away.
 */
export async function adjustStock(tx, { companyId, warehouseId, itemId, newQuantity, delta, unitCost = null, actor, reason, kind = 'ADJUSTMENT', countId = null, reference = null }) {
  if (!reason || String(reason).trim().length < 3) throw ApiError.badRequest('Give the reason for the adjustment');
  const item = await storeItem(tx, companyId, itemId);
  await ensureOpening(tx, item, companyId, actor);
  const bal = await lockBalance(tx, { companyId, warehouseId, itemId });
  const target = delta != null ? D(bal.quantity).plus(D(delta)) : D(newQuantity);
  if (!target.isFinite() || target.lt(0)) throw ApiError.badRequest('Stock cannot go below zero');
  if (target.lt(D(bal.reserved).minus(1e-9))) throw ApiError.conflict(`${q3(bal.reserved)} ${item.unit || 'unit(s)'} of ${item.name} are reserved for requisitions: release them first`);
  const change = q3(target.minus(D(bal.quantity)));
  if (change === 0) return null;
  const cost = D(bal.quantity).gt(0) || unitCost == null ? Number(bal.avgCost || 0) : Number(unitCost);
  const avg = change > 0 ? averageCost(bal.quantity, bal.avgCost, change, cost) : Number(bal.avgCost || 0);
  await tx.stockBalance.update({ where: { id: bal.id }, data: { quantity: q3(target), avgCost: avg } });
  const movement = await record(tx, { item, companyId, kind, warehouseId, qty: change, unitCost: cost, actor, reason, reference, countId });
  await syncItemTotal(tx, item.id);
  return movement;
}

/** Reserve up to `wanted` of an item in a store; returns how much was reserved. */
export async function reserveStock(tx, { companyId, warehouseId, itemId, wanted, actor = null }) {
  if (!(Number(wanted) > 0)) return 0;
  const item = await storeItem(tx, companyId, itemId);
  await ensureOpening(tx, item, companyId, actor);
  const bal = await lockBalance(tx, { companyId, warehouseId, itemId });
  const take = q3(Decimal.max(0, Decimal.min(D(wanted), D(available(bal)))));
  if (take > 0) await tx.stockBalance.update({ where: { id: bal.id }, data: { reserved: q3(D(bal.reserved).plus(take)) } });
  return take;
}

/** Give reserved stock back to the free stock. */
export async function releaseReservation(tx, { companyId, warehouseId, itemId, quantity }) {
  if (!(Number(quantity) > 0)) return 0;
  const bal = await lockBalance(tx, { companyId, warehouseId, itemId });
  const give = q3(Decimal.min(D(quantity), D(bal.reserved)));
  if (give > 0) await tx.stockBalance.update({ where: { id: bal.id }, data: { reserved: q3(D(bal.reserved).minus(give)) } });
  return give;
}

/** Next receipt / requisition / count number for a company: PREFIX-YYYY-00001. */
export async function nextStoresNumber(tx, delegate, companyId, prefix, field = 'number', date = new Date()) {
  const stem = `${prefix}-${new Date(date).getUTCFullYear()}-`;
  const last = await tx[delegate].findFirst({ where: { companyId, [field]: { startsWith: stem } }, orderBy: { [field]: 'desc' }, select: { [field]: true } });
  const seq = last ? Number(String(last[field]).slice(stem.length)) + 1 : 1;
  return `${stem}${String(Number.isFinite(seq) ? seq : 1).padStart(5, '0')}`;
}

export default {
  STORE_CATEGORIES, ISSUE_ACCOUNTS, issueAccountFor, averageCost, available, defaultWarehouse, lockBalance, ensureOpening,
  receiveStock, issueStock, returnStock, transferStock, adjustStock, reserveStock, releaseReservation, syncItemTotal, nextStoresNumber,
};
