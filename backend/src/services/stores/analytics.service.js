/*
 * Stores & Procurement phase C: usage and control, from stock movements.
 *
 *  - Usage: what the stores issued (less what came back) in a period, by item,
 *    truck, job card, department (the requisition's department, else its
 *    purpose: job, truck, PPE…) and month, at cost.
 *  - Slow-moving and dead stock: in stock and not issued for 90 / 180 days
 *    (or never), with the money tied up.
 *  - Stock-outs: when each item's total stock was zero or less, rebuilt by
 *    rolling today's balances back through the movements.
 *  - ABC: items ranked by the value they consumed; A is the first 80% of the
 *    value, B the next 15%, C the rest.
 *  - Reorder suggestions: from the average daily usage, the reorder level
 *    that covers the lead time plus safety days, and the order quantity for a
 *    month's use, against the level set today.
 */
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import { stockPicture } from './stores.service.js';

export const DEAD_DAYS = 180;
export const SLOW_DAYS = 90;
export const LEAD_DAYS = 7;
export const SAFETY_DAYS = 7;
export const COVER_DAYS = 30;
const DAY = 864e5;
const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();
const q3 = (d) => D(d).toDecimalPlaces(3).toNumber();
const PURPOSE_LABEL = { JOB: 'Workshop jobs', VEHICLE: 'Trucks (no job card)', DEPARTMENT: 'Departments', PPE: 'PPE' };
const monthOf = (d) => new Date(d).toISOString().slice(0, 7);

/** Months from..to as YYYY-MM (pure). */
export function monthsBetween(from, to) {
  const out = [];
  const d = new Date(Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), 1));
  const end = new Date(to);
  while (d <= end && out.length < 36) { out.push(d.toISOString().slice(0, 7)); d.setUTCMonth(d.getUTCMonth() + 1); }
  return out;
}

/**
 * Usage in the period (pure): issues less returns, at cost, grouped.
 * movements: { kind, qty (signed), totalCost, itemId, vehicleId, jobId, requisitionId, createdAt }
 */
export function usage(movements, { items, vehicles, jobs, requisitions, from, to }) {
  const itemBy = new Map(items.map((i) => [i.id, i]));
  const vBy = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const jBy = new Map(jobs.map((j) => [j.id, j.jobNumber]));
  const rBy = new Map(requisitions.map((r) => [r.id, r]));
  const groups = { item: new Map(), truck: new Map(), job: new Map(), department: new Map(), month: new Map(), category: new Map() };
  const add = (map, key, label, value, qty = 0, extra = {}) => {
    const g = map.get(key) || { key, label, value: D(0), qty: D(0), issues: 0, ...extra };
    g.value = g.value.plus(value); g.qty = g.qty.plus(qty);
    map.set(key, g);
    return g;
  };
  let total = D(0);
  const f = new Date(from).getTime(); const t = new Date(to).getTime();
  for (const m of movements) {
    if (!['ISSUE', 'RETURN'].includes(m.kind)) continue;
    const at = new Date(m.createdAt).getTime();
    if (at < f || at > t) continue;
    // An issue takes stock out (qty < 0); a return brings it back: net use is -qty.
    const qty = D(m.qty).neg();
    const value = D(m.totalCost).abs().mul(m.kind === 'RETURN' ? -1 : 1);
    total = total.plus(value);
    const item = itemBy.get(m.itemId);
    const g = add(groups.item, m.itemId, item?.name || 'Item', value, qty, { sku: item?.sku || null, unit: item?.unit || null, category: item?.category || null });
    if (m.kind === 'ISSUE') g.issues += 1;
    add(groups.category, item?.category || 'OTHER', item?.category || 'OTHER', value);
    if (m.vehicleId) add(groups.truck, m.vehicleId, vBy.get(m.vehicleId) || 'Truck', value);
    if (m.jobId) add(groups.job, m.jobId, jBy.get(m.jobId) || 'Job card', value);
    const r = m.requisitionId ? rBy.get(m.requisitionId) : null;
    const dept = r?.department ? r.department : r ? PURPOSE_LABEL[r.purpose] || r.purpose : 'Issued without a requisition';
    add(groups.department, dept, dept, value);
    add(groups.month, monthOf(m.createdAt), monthOf(m.createdAt), value);
  }
  const list = (map, n = 50) => [...map.values()].map((g) => ({ ...g, value: m2(g.value), qty: q3(g.qty) })).filter((g) => g.value !== 0 || g.qty !== 0).sort((a, b) => b.value - a.value).slice(0, n);
  const months = monthsBetween(from, to).map((k) => ({ month: k, value: m2(groups.month.get(k)?.value || 0) }));
  return {
    total: m2(total),
    byItem: list(groups.item, 500), byTruck: list(groups.truck, 25), byJob: list(groups.job, 25),
    byDepartment: list(groups.department, 25), byCategory: list(groups.category, 25), byMonth: months,
  };
}

/** ABC classes by consumption value (pure): A to 80% of the value, B to 95%, C the rest. */
export function abc(byItem) {
  const used = byItem.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const total = used.reduce((s, i) => s + i.value, 0);
  let run = 0;
  const classOf = new Map();
  for (const i of used) {
    const before = total > 0 ? run / total : 0;
    run += i.value;
    const upTo = total > 0 ? run / total : 0; // the share of value up to and including this item
    classOf.set(i.key, upTo <= 0.8 || before === 0 ? 'A' : upTo <= 0.95 ? 'B' : 'C');
  }
  const summary = ['A', 'B', 'C'].map((c) => {
    const rows = used.filter((i) => classOf.get(i.key) === c);
    const value = rows.reduce((s, i) => s + i.value, 0);
    return { class: c, items: rows.length, value: m2(value), sharePct: total > 0 ? Math.round((value / total) * 1000) / 10 : 0 };
  });
  return { classOf, summary };
}

/**
 * When each item was out of stock (pure). Rolls today's company-wide quantity
 * back through the movements (transfers move stock between stores and change
 * nothing in total) and records the periods at zero or below within from..to.
 * Before an item's first stock it is not out of stock: stockedBefore lists the
 * items that had movements before the window.
 */
export function stockOuts(movements, currentQty, { from, to, now = new Date(), stockedBefore = new Set() }) {
  const byItem = new Map();
  for (const m of movements) {
    if (m.kind === 'TRANSFER') continue;
    const list = byItem.get(m.itemId) || [];
    list.push(m);
    byItem.set(m.itemId, list);
  }
  const f = new Date(from).getTime(); const t = Math.min(new Date(to).getTime(), new Date(now).getTime());
  const out = [];
  for (const itemId of new Set([...byItem.keys(), ...currentQty.keys()])) {
    const moves = (byItem.get(itemId) || []).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    // The quantity at the start of the window: today's, less every movement since.
    let qty = Number(currentQty.get(itemId) || 0) - moves.reduce((s, m) => s + Number(m.qty || 0), 0);
    // Empty at the start counts as out only if the item was stocked before; otherwise it simply did not exist yet.
    let outSince = qty <= 1e-9 && stockedBefore.has(itemId) ? f : null;
    const periods = [];
    for (const m of moves) {
      const at = new Date(m.createdAt).getTime();
      const before = qty;
      qty += Number(m.qty || 0);
      if (before > 1e-9 && qty <= 1e-9) outSince = Math.max(at, f);
      else if (before <= 1e-9 && qty > 1e-9 && outSince != null) { if (at >= f) periods.push([outSince, Math.min(at, t)]); outSince = null; }
    }
    const nowOut = qty <= 1e-9;
    if (nowOut && outSince != null) periods.push([outSince, t]);
    const inWindow = periods.filter(([a, b]) => b >= f && a <= t && b > a);
    // An item never stocked in the window (no movements, nothing on hand) is not a stock-out.
    if (!inWindow.length || !moves.length) continue;
    const days = inWindow.reduce((s, [a, b]) => s + (b - a) / DAY, 0);
    out.push({ itemId, times: inWindow.length, daysOut: Math.round(days * 10) / 10, outNow: nowOut, lastOutAt: new Date(inWindow[inWindow.length - 1][0]).toISOString() });
  }
  return out.sort((a, b) => b.daysOut - a.daysOut);
}

/**
 * Reorder suggestions from usage (pure): average daily use over the period,
 * a reorder level covering the lead time plus safety days, an order quantity
 * for COVER_DAYS of use, and how many days the free stock lasts.
 */
export function reorderSuggestions(pictureItems, byItem, { days, leadDays = LEAD_DAYS, safetyDays = SAFETY_DAYS, coverDays = COVER_DAYS }) {
  const useBy = new Map(byItem.map((i) => [i.key, i]));
  return pictureItems.map((it) => {
    const used = Math.max(0, Number(useBy.get(it.itemId)?.qty || 0));
    const daily = days > 0 ? used / days : 0;
    const suggested = daily > 0 ? Math.ceil(daily * (leadDays + safetyDays)) : 0;
    const orderQty = daily > 0 ? Math.ceil(daily * coverDays) : 0;
    const cover = daily > 0 ? Math.round((Number(it.free) / daily) * 10) / 10 : null;
    const current = Number(it.reorderLevel || 0);
    const verdict = daily <= 0 ? (current > 0 ? 'NOT_USED' : 'OK')
      : current < suggested ? 'RAISE' : current > suggested * 2 && current - suggested >= 2 ? 'LOWER' : 'OK';
    return {
      itemId: it.itemId, sku: it.sku, name: it.name, unit: it.unit, free: it.free, reorderLevel: current, levelFromStores: !!it.levelFromStores,
      dailyUse: Math.round(daily * 100) / 100, daysOfCover: cover, suggestedLevel: suggested, suggestedOrderQty: orderQty, verdict,
    };
  }).filter((r) => r.verdict !== 'OK' || (r.daysOfCover != null && r.daysOfCover < leadDays))
    .sort((a, b) => (a.daysOfCover ?? 9999) - (b.daysOfCover ?? 9999));
}

/** Everything for the usage and control page, for a company scope and period. */
export async function storesAnalytics(companyWhere, { from, to, now = new Date() } = {}) {
  const toDate = to ? new Date(`${String(to).slice(0, 10)}T23:59:59.999Z`) : now;
  const fromDate = from ? new Date(`${String(from).slice(0, 10)}T00:00:00.000Z`) : new Date(toDate.getTime() - 180 * DAY);
  const [balances, warehouses, movements] = await Promise.all([
    prisma.stockBalance.findMany({ where: companyWhere }),
    prisma.storeWarehouse.findMany({ where: companyWhere }),
    // Movements from the start of the window to today (stock-outs roll back from today's balances).
    prisma.stockMovement.findMany({ where: { ...companyWhere, kind: { not: null }, createdAt: { gte: fromDate } }, select: { kind: true, qty: true, totalCost: true, currency: true, itemId: true, vehicleId: true, jobId: true, requisitionId: true, createdAt: true }, orderBy: { createdAt: 'asc' }, take: 50000 }),
  ]);
  const itemIds = [...new Set([...balances.map((b) => b.itemId), ...movements.map((m) => m.itemId)])];
  const [items, vehicles, jobs, requisitions] = await Promise.all([
    itemIds.length ? prisma.inventoryItem.findMany({ where: { id: { in: itemIds } } }) : [],
    prisma.vehicle.findMany({ where: { id: { in: [...new Set(movements.map((m) => m.vehicleId).filter(Boolean))] } }, select: { id: true, registrationNumber: true } }),
    prisma.workshopJob.findMany({ where: { id: { in: [...new Set(movements.map((m) => m.jobId).filter(Boolean))] } }, select: { id: true, jobNumber: true } }).catch(() => []),
    prisma.materialRequisition.findMany({ where: { id: { in: [...new Set(movements.map((m) => m.requisitionId).filter(Boolean))] } }, select: { id: true, purpose: true, department: true } }),
  ]);
  const picture = stockPicture(balances, items, warehouses, now);
  const use = usage(movements, { items, vehicles, jobs, requisitions, from: fromDate, to: toDate });
  const { classOf, summary } = abc(use.byItem);
  const currentQty = new Map(picture.items.map((i) => [i.itemId, i.quantity]));
  const itemBy = new Map(items.map((i) => [i.id, i]));
  const earlier = itemIds.length ? await prisma.stockMovement.groupBy({ by: ['itemId'], where: { ...companyWhere, itemId: { in: itemIds }, createdAt: { lt: fromDate } }, _count: { _all: true } }).catch(() => []) : [];
  const stockedBefore = new Set(earlier.map((e) => e.itemId));
  const outs = stockOuts(movements, currentQty, { from: fromDate, to: toDate, now, stockedBefore }).map((o) => ({ ...o, name: itemBy.get(o.itemId)?.name || 'Item', sku: itemBy.get(o.itemId)?.sku || null, class: classOf.get(o.itemId) || null }));
  const days = Math.max(1, Math.round((Math.min(toDate.getTime(), now.getTime()) - fromDate.getTime()) / DAY));
  const idle = picture.items.filter((i) => i.quantity > 0 && (i.idleDays == null || i.idleDays >= SLOW_DAYS));
  const dead = idle.filter((i) => i.idleDays == null || i.idleDays >= DEAD_DAYS);
  // Stores cost in one currency per company; take the one its movements use.
  const counts = new Map();
  for (const m of movements) counts.set(m.currency || 'TZS', (counts.get(m.currency || 'TZS') || 0) + 1);
  const currency = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'TZS';
  return {
    currency,
    period: { from: fromDate.toISOString().slice(0, 10), to: toDate.toISOString().slice(0, 10), days },
    rules: { slowDays: SLOW_DAYS, deadDays: DEAD_DAYS, leadDays: LEAD_DAYS, safetyDays: SAFETY_DAYS, coverDays: COVER_DAYS },
    stockValue: picture.totalValue,
    usage: { ...use, byItem: use.byItem.slice(0, 100).map((i) => ({ ...i, class: classOf.get(i.key) || null })) },
    abc: summary,
    slowMoving: idle.filter((i) => !dead.includes(i)).map((i) => ({ itemId: i.itemId, sku: i.sku, name: i.name, unit: i.unit, quantity: i.quantity, value: i.value, idleDays: i.idleDays })).sort((a, b) => b.value - a.value),
    deadStock: dead.map((i) => ({ itemId: i.itemId, sku: i.sku, name: i.name, unit: i.unit, quantity: i.quantity, value: i.value, idleDays: i.idleDays })).sort((a, b) => b.value - a.value),
    tiedUp: { slow: m2(idle.filter((i) => !dead.includes(i)).reduce((s, i) => s + i.value, 0)), dead: m2(dead.reduce((s, i) => s + i.value, 0)) },
    stockOuts: outs,
    outNow: outs.filter((o) => o.outNow).length,
    reorder: reorderSuggestions(picture.items, use.byItem, { days }),
    truncated: movements.length >= 50000,
  };
}
