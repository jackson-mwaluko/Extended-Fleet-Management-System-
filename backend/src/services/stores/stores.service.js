/*
 * Stores: stocktakes, the stock picture (value, low and slow-moving stock)
 * and the daily reorder alert.
 */
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { companyUsers } from '../approvals/chain.service.js';
import { adjustStock, available, lockCount, lockWarehouse, nextStoresNumber, warehouseOf, CATEGORY_LABELS } from './stock.service.js';
import { REQUISITION_APPROVERS } from './requisitions.service.js';

const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const q3 = (d) => D(d).toDecimalPlaces(3).toNumber();
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();
const DAY = 86400000;
export const SLOW_MOVING_DAYS = 90;
// Who hears about stock running low: Workshop leads, plus each store's keeper.
export const REORDER_AUDIENCE = ['WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER'];

/* ── Stocktake ─────────────────────────────────────────────────────────── */

/** Open a count for a store: one line per item it holds, with today's quantity. */
export async function openCount(tx, { companyId, warehouseId, category = null, notes = null }, actor) {
  await warehouseOf(tx, companyId, warehouseId);
  await lockWarehouse(tx, warehouseId);
  const open = await tx.stockCount.findFirst({ where: { companyId, warehouseId, status: 'OPEN' } });
  if (open) throw ApiError.conflict(`Count ${open.number} is still open for this store: post or cancel it first`);
  const balances = await tx.stockBalance.findMany({ where: { warehouseId } });
  const items = balances.length ? await tx.inventoryItem.findMany({ where: { id: { in: balances.map((b) => b.itemId) } }, select: { id: true, category: true } }) : [];
  const cat = new Map(items.map((i) => [i.id, i.category]));
  const rows = balances.filter((b) => !category || cat.get(b.itemId) === category);
  if (!rows.length) throw ApiError.badRequest('This store holds no stock to count yet');
  const number = await nextStoresNumber(tx, 'stockCount', companyId, 'SC');
  return tx.stockCount.create({ data: {
    companyId, number, warehouseId, notes, createdById: actor.id, status: 'OPEN',
    lines: { create: rows.map((b) => ({ itemId: b.itemId, systemQty: q3(b.quantity), unitCost: Number(b.avgCost || 0) })) },
  }, include: { lines: true } });
}

/** Record counted quantities: [{ lineId, countedQty, notes }]; an empty countedQty clears it. */
export async function saveCount(tx, id, lines, companyIds = null) {
  await lockCount(tx, id);
  const c = await tx.stockCount.findUnique({ where: { id }, include: { lines: true } });
  if (!c || (companyIds && !companyIds.includes(c.companyId))) throw ApiError.notFound('Stocktake not found');
  if (c.status !== 'OPEN') throw ApiError.conflict('This stocktake is closed');
  for (const l of lines || []) {
    const line = c.lines.find((x) => x.id === l.lineId);
    if (!line) throw ApiError.badRequest('Line not found on this stocktake');
    const v = l.countedQty;
    const counted = v === '' || v == null ? null : Number(v);
    if (counted != null && (!Number.isFinite(counted) || counted < 0)) throw ApiError.badRequest('A counted quantity cannot be negative');
    await tx.stockCountLine.update({ where: { id: line.id }, data: { countedQty: counted == null ? null : q3(counted), ...(l.notes !== undefined ? { notes: l.notes || null } : {}) } });
  }
  return tx.stockCount.findUnique({ where: { id }, include: { lines: true } });
}

/** Differences of a count (pure): counted − on hand when opened, valued at the average cost. */
export function countVariances(lines) {
  return lines.filter((l) => l.countedQty != null).map((l) => {
    const diff = q3(D(l.countedQty).minus(D(l.systemQty)));
    return { lineId: l.id, itemId: l.itemId, systemQty: q3(l.systemQty), countedQty: q3(l.countedQty), diff, value: m2(D(diff).mul(D(l.unitCost))) };
  });
}

/** Post a count: each difference becomes a STOCKTAKE adjustment. Uncounted lines are left as they are. */
export async function postCount(tx, id, actor, companyIds = null) {
  await lockCount(tx, id);
  const c = await tx.stockCount.findUnique({ where: { id }, include: { lines: true } });
  if (!c || (companyIds && !companyIds.includes(c.companyId))) throw ApiError.notFound('Stocktake not found');
  if (c.status !== 'OPEN') throw ApiError.conflict('This stocktake is already closed');
  if (![...REQUISITION_APPROVERS, 'FINANCE_MANAGER', 'GCFO'].includes(actor.role)) throw ApiError.forbidden('A Workshop, Department or Finance Manager posts a stocktake');
  if (c.createdById === actor.id && actor.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Someone other than the person who opened the count must post it');
  const variances = countVariances(c.lines);
  if (!variances.length) throw ApiError.badRequest('Enter at least one counted quantity');
  for (const v of variances.filter((x) => x.diff !== 0)) {
    await adjustStock(tx, { companyId: c.companyId, warehouseId: c.warehouseId, itemId: v.itemId, delta: v.diff, actor, reason: `Stocktake ${c.number}`, kind: 'STOCKTAKE', countId: c.id, reference: c.number });
  }
  await tx.stockCount.update({ where: { id }, data: { status: 'POSTED', postedById: actor.id, postedAt: new Date() } });
  return { count: await tx.stockCount.findUnique({ where: { id }, include: { lines: true } }), variances };
}

/* ── Stock picture ─────────────────────────────────────────────────────── */

/**
 * Value, low and slow-moving stock from balances and items (pure).
 * An item is low when what is free across the company's stores is at or
 * below its reorder level (the stores' own minimum levels added up, else the
 * item's). Slow-moving: in stock and not issued for SLOW_MOVING_DAYS.
 */
export function stockPicture(balances, items, warehouses, now = new Date()) {
  const itemById = new Map(items.map((i) => [i.id, i]));
  const whById = new Map(warehouses.map((w) => [w.id, w]));
  const byItem = new Map();
  const byWarehouse = new Map();
  const byCategory = new Map();
  let total = D(0);
  for (const b of balances) {
    const item = itemById.get(b.itemId);
    if (!item) continue;
    const value = D(b.quantity).mul(D(b.avgCost));
    total = total.plus(value);
    const w = whById.get(b.warehouseId);
    const wk = byWarehouse.get(b.warehouseId) || { warehouseId: b.warehouseId, name: w?.name || 'Store', value: D(0), lines: 0 };
    wk.value = wk.value.plus(value); wk.lines += D(b.quantity).gt(0) ? 1 : 0;
    byWarehouse.set(b.warehouseId, wk);
    const ck = byCategory.get(item.category) || { category: item.category, label: CATEGORY_LABELS[item.category] || item.category, value: D(0) };
    ck.value = ck.value.plus(value);
    byCategory.set(item.category, ck);
    const it = byItem.get(item.id) || { itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, category: item.category, quantity: D(0), reserved: D(0), free: D(0), value: D(0), minLevel: D(0), hasMin: false, lastIssuedAt: null };
    it.quantity = it.quantity.plus(D(b.quantity));
    it.reserved = it.reserved.plus(D(b.reserved));
    it.free = it.free.plus(D(available(b)));
    it.value = it.value.plus(value);
    if (b.minLevel != null) { it.minLevel = it.minLevel.plus(D(b.minLevel)); it.hasMin = true; }
    if (b.lastIssuedAt && (!it.lastIssuedAt || new Date(b.lastIssuedAt) > new Date(it.lastIssuedAt))) it.lastIssuedAt = b.lastIssuedAt;
    byItem.set(item.id, it);
  }
  const rows = [...byItem.values()].map((it) => {
    const reorderLevel = it.hasMin ? q3(it.minLevel) : Number(itemById.get(it.itemId)?.reorderLevel ?? 0);
    const idleDays = it.lastIssuedAt ? Math.floor((now - new Date(it.lastIssuedAt)) / DAY) : null;
    return {
      itemId: it.itemId, sku: it.sku, name: it.name, unit: it.unit, category: it.category,
      quantity: q3(it.quantity), reserved: q3(it.reserved), free: q3(it.free), value: m2(it.value),
      averageCost: it.quantity.gt(0) ? m2(it.value.div(it.quantity)) : 0, reorderLevel, levelFromStores: it.hasMin,
      low: q3(it.free) <= reorderLevel, idleDays,
      slowMoving: it.quantity.gt(0) && (idleDays == null || idleDays >= SLOW_MOVING_DAYS),
    };
  });
  return {
    totalValue: m2(total),
    byWarehouse: [...byWarehouse.values()].map((w) => ({ ...w, value: m2(w.value) })).sort((a, b) => b.value - a.value),
    byCategory: [...byCategory.values()].map((c) => ({ ...c, value: m2(c.value) })).sort((a, b) => b.value - a.value),
    items: rows.sort((a, b) => a.name.localeCompare(b.name)),
    low: rows.filter((r) => r.low),
    slowMoving: rows.filter((r) => r.slowMoving),
  };
}

export async function loadStockPicture(companyWhere, now = new Date()) {
  const [balances, warehouses] = await Promise.all([
    prisma.stockBalance.findMany({ where: companyWhere }),
    prisma.storeWarehouse.findMany({ where: companyWhere }),
  ]);
  const items = balances.length ? await prisma.inventoryItem.findMany({ where: { id: { in: [...new Set(balances.map((b) => b.itemId))] } } }) : [];
  return stockPicture(balances, items, warehouses, now);
}

/* ── Reorder alert ─────────────────────────────────────────────────────── */

const sentKey = (companyId) => `stores.reorderAlerts.sent.${companyId}`;
export const reorderFingerprint = (low) => low.map((r) => `${r.itemId}:${r.free}`).sort().join('|');
/** Send again when the low list changed, or a week after the last alert (pure). */
export function reorderDue(state, fp, now = new Date(), repeatDays = 7) {
  if (!fp) return false;
  if (!state || state.fp !== fp) return true;
  return now - new Date(state.sentAt) >= repeatDays * DAY;
}

export async function runStoresReorderAlerts({ now = new Date(), companyIds = null } = {}) {
  const companies = companyIds || [...new Set((await prisma.stockBalance.findMany({ select: { companyId: true } })).map((b) => b.companyId))];
  let sent = 0;
  for (const companyId of companies) {
    try {
      const pic = await loadStockPicture({ companyId }, now);
      const fp = reorderFingerprint(pic.low);
      const row = await prisma.setting.findUnique({ where: { key: sentKey(companyId) } }).catch(() => null);
      let state = null;
      try { state = row?.value ? JSON.parse(row.value) : null; } catch { state = null; }
      if (!reorderDue(state, fp, now)) continue;
      const keepers = (await prisma.storeWarehouse.findMany({ where: { companyId, isActive: true, keeperId: { not: null } }, select: { keeperId: true } })).map((w) => w.keeperId);
      const people = new Set([...(await companyUsers(companyId, REORDER_AUDIENCE).catch(() => [])).map((u) => u.id), ...keepers]);
      const top = pic.low.slice(0, 5).map((r) => `${r.name} (${r.free} ${r.unit || ''} free, reorder at ${r.reorderLevel})`.replace(/ {2}/g, ' ')).join('; ');
      for (const userId of people) {
        await notify({ userId, type: 'FLEET', severity: 'ACTION_REQUIRED', title: `Stores: ${pic.low.length} item${pic.low.length === 1 ? '' : 's'} to reorder`, message: `${top}${pic.low.length > 5 ? '; …' : ''}`, link: '/stores/stock' }).then(() => { sent += 1; }).catch(() => null);
      }
      const value = JSON.stringify({ fp, sentAt: now.toISOString() });
      await prisma.setting.upsert({ where: { key: sentKey(companyId) }, create: { key: sentKey(companyId), value }, update: { value } }).catch(() => null);
    } catch (e) {
      logger.warn?.(`Stores reorder alert failed for ${companyId}: ${e.message}`);
    }
  }
  return { companies: companies.length, sent };
}

export default { openCount, saveCount, postCount, countVariances, stockPicture, loadStockPicture, runStoresReorderAlerts, reorderDue, reorderFingerprint };
