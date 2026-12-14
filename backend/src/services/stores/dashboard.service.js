/*
 * Stores & Procurement dashboard: purchase orders this month against last,
 * inventory value now against 30 days ago, items in stock, low and out of
 * stock, purchases waiting, the purchase spend trend and its split by
 * category, and the latest purchase orders. Spend is in the company's
 * reporting currency (Finance's exchange rates); orders without a rate are
 * counted apart.
 */
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import { PURCHASE_CATEGORIES } from '../approvals/chain.service.js';
import { converterFor } from '../finance/ledger.service.js';
import { stockPicture } from './stores.service.js';

const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();
const DAY = 864e5;
const monthKey = (d) => new Date(d).toISOString().slice(0, 7);
const pct = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null);

/** The last n months as YYYY-MM, oldest first (pure). */
export function lastMonths(n, now = new Date()) {
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return out;
}

/** Spend by month and by category from converted orders (pure). Top 5 categories, the rest as Others. */
export function spendBreakdown(orders, months) {
  const byMonth = new Map(months.map((m) => [m, D(0)]));
  const byCat = new Map();
  for (const o of orders) {
    const k = monthKey(o.issuedAt);
    if (!byMonth.has(k)) continue;
    byMonth.set(k, byMonth.get(k).plus(o.value));
    byCat.set(o.category, D(byCat.get(o.category) || 0).plus(o.value));
  }
  const total = [...byCat.values()].reduce((s, v) => s.plus(v), D(0));
  const cats = [...byCat.entries()].map(([key, v]) => ({ key, label: PURCHASE_CATEGORIES[key] || (key === 'OTHER' ? 'Other' : key), value: m2(v) })).sort((a, b) => b.value - a.value);
  const top = cats.slice(0, 5);
  const rest = cats.slice(5).reduce((s, c) => s + c.value, 0);
  if (rest > 0) top.push({ key: 'OTHERS', label: 'Others', value: m2(rest) });
  return {
    trend: months.map((m) => ({ month: m, value: m2(byMonth.get(m)) })),
    total: m2(total),
    byCategory: top.map((c) => ({ ...c, sharePct: total.gt(0) ? Math.round((c.value / total.toNumber()) * 1000) / 10 : 0 })),
  };
}

export async function storesDashboard(companyWhere, { companyId, months = 6, now = new Date() } = {}) {
  const span = [6, 12].includes(Number(months)) ? Number(months) : 6;
  const keys = lastMonths(span, now);
  const since = new Date(`${keys[0]}-01T00:00:00.000Z`);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const lastMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const back30 = new Date(now.getTime() - 30 * DAY);
  const [{ convert, currency }, orders, balances, warehouses, recentMoves, prs, recent] = await Promise.all([
    converterFor(companyId, null),
    prisma.purchaseOrder.findMany({ where: { ...companyWhere, status: { not: 'CANCELLED' }, issuedAt: { gte: since < lastMonthStart ? since : lastMonthStart } }, select: { id: true, total: true, currency: true, issuedAt: true, requisition: { select: { category: true } } }, take: 10000 }),
    prisma.stockBalance.findMany({ where: companyWhere }),
    prisma.storeWarehouse.findMany({ where: companyWhere }),
    prisma.stockMovement.findMany({ where: { ...companyWhere, kind: { notIn: ['TRANSFER'] }, createdAt: { gte: back30 } }, select: { totalCost: true } }),
    prisma.purchaseRequisition.findMany({ where: { ...companyWhere, category: { not: 'ICT' }, status: { in: ['SUBMITTED', 'RETURNED', 'APPROVED', 'PARTIALLY_ORDERED'] } }, select: { status: true } }),
    prisma.purchaseOrder.findMany({
      where: { ...companyWhere, OR: [{ requisitionId: null }, { requisition: { category: { not: 'ICT' } } }] },
      select: { id: true, number: true, supplierName: true, status: true, total: true, currency: true, issuedAt: true, expectedAt: true, lines: { select: { description: true }, take: 1 }, _count: { select: { lines: true } } },
      orderBy: { issuedAt: 'desc' }, take: 6,
    }),
  ]);
  const items = balances.length ? await prisma.inventoryItem.findMany({ where: { id: { in: [...new Set(balances.map((b) => b.itemId))] } } }) : [];
  const pic = stockPicture(balances, items, warehouses, now);

  let unconverted = 0;
  const converted = orders.map((o) => {
    const v = convert(Number(o.total), o.currency, o.issuedAt);
    if (v == null) { unconverted += 1; return null; }
    return { issuedAt: o.issuedAt, value: v, category: o.requisition?.category || 'OTHER' };
  }).filter(Boolean);
  const spend = spendBreakdown(converted, keys);
  const thisMonth = orders.filter((o) => new Date(o.issuedAt) >= monthStart).length;
  const lastMonth = orders.filter((o) => new Date(o.issuedAt) >= lastMonthStart && new Date(o.issuedAt) < monthStart).length;
  // Value 30 days ago: today's value less what the last 30 days' movements added (transfers move value between stores only).
  const moved = recentMoves.reduce((s, m) => s.plus(D(m.totalCost)), D(0));
  const valueThen = m2(D(pic.totalValue).minus(moved));
  const held = pic.items.filter((i) => i.quantity > 0);

  return {
    currency, months: span,
    purchaseOrders: { thisMonth, lastMonth, changePct: pct(thisMonth, lastMonth) },
    inventory: { value: pic.totalValue, valueThen, changePct: pct(pic.totalValue, valueThen), itemsInStock: held.length, items: pic.items.length },
    status: { inStock: held.filter((i) => !i.low).length, atReorder: pic.items.filter((i) => i.low && i.quantity > 0).length, outOfStock: pic.items.filter((i) => i.quantity <= 0).length },
    pending: { total: prs.length, awaitingApproval: prs.filter((p) => ['SUBMITTED', 'RETURNED'].includes(p.status)).length, toOrder: prs.filter((p) => ['APPROVED', 'PARTIALLY_ORDERED'].includes(p.status)).length },
    spend: { ...spend, unconvertedOrders: unconverted },
    recentOrders: recent.map((o) => ({
      id: o.id, number: o.number, supplier: o.supplierName, status: o.status, total: Number(o.total), currency: o.currency, issuedAt: o.issuedAt, expectedAt: o.expectedAt,
      late: ['ISSUED', 'PARTIALLY_RECEIVED'].includes(o.status) && o.expectedAt && new Date(o.expectedAt) < new Date(now.toDateString()),
      description: o.lines.length ? `${o.lines[0].description}${o._count?.lines > 1 ? ` +${o._count.lines - 1} more` : ''}` : '—',
    })),
  };
}
