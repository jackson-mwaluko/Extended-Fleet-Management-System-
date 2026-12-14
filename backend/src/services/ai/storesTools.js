/*
 * Stores & Procurement tools for the AI assistant: the stores at a glance,
 * stock items, item usage (stock movements), requisitions and purchasing.
 * Each passes the Stores module and access checks (Stores roles, or whoever
 * keeps a store), then runs the page's controller as the asking user.
 * Nothing writes. Staff names are not sent; suppliers, items, trucks and job
 * numbers are.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import * as stores from '../../controllers/workshop/storesController.js';
import * as procurement from '../../controllers/workshop/procurementController.js';
import * as sourcing from '../../controllers/workshop/sourcingController.js';
import { NONE_SCHEMA, callHandler, day, num, pick, top } from './toolKit.js';

/** Stores roles, or whoever keeps a store (the same rule as the Stores pages). */
const storesAccess = async (req, _res, next) => {
  try {
    if (stores.STORES_VIEW_ROLES.includes(req.user?.role)) return next();
    const kept = await prisma.storeWarehouse.count({ where: { keeperId: req.user.id, isActive: true } }).catch(() => 0);
    return kept > 0 ? next() : next(ApiError.forbidden('Stores is not available to you'));
  } catch (e) { return next(e); }
};
const GUARDS = [requireSubscribedModule('stores'), storesAccess];
const dateOrUndefined = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : undefined);

export const STORES_TOOLS = {
  stores_overview: {
    description: 'Stores and purchasing at a glance: stock value by store and category, items at or below reorder level, slow-moving items, requisitions waiting for approval, ready to issue or waiting for stock, receipts not yet billed, and purchasing (requisitions to approve, approved but not ordered, open orders and their value, goods received but not billed).',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Stores dashboard', link: '/stores',
    async run(req) {
      const [o, p] = await Promise.all([callHandler(stores.overview, req), callHandler(procurement.procurementOverview, req).catch(() => null)]);
      const d = o.data || {};
      const pc = p?.data || {};
      return {
        period: 'current',
        data: {
          ...pick(d, ['totalValue', 'byWarehouse', 'byCategory', 'lowCount', 'slowCount', 'pendingApproval', 'toIssue', 'waitingStock', 'unbilledReceipts', 'unbilledValue']),
          low: (d.low || []).slice(0, 25), slowMoving: (d.slowMoving || []).slice(0, 25),
          purchasing: pick(pc, ['awaitingApproval', 'returned', 'toOrder', 'emergencies', 'openOrders', 'committedValue', 'receivedNotBilled', 'receivedNotBilledValue', 'priceTolerancePct']),
        },
        caveats: [],
      };
    },
  },

  stock_items: {
    description: 'Stock items: SKU, name, category, unit, on hand, reserved, free, reorder level, whether low, average cost, stock value, and quantity in each store. Filter to low, empty or all items, optionally a search word.',
    guards: GUARDS,
    schema: { type: 'object', additionalProperties: false, required: ['filter', 'search'], properties: { filter: { type: 'string', enum: ['all', 'low', 'empty'] }, search: { type: 'string', description: 'Part of an item name or SKU, or ""' } } },
    page: 'Stores · Stock', link: '/stores/stock',
    async run(req, input) {
      const rows = (await callHandler(stores.listStock, req, { query: input?.search ? { search: String(input.search).slice(0, 80) } : {} })).data || [];
      const filtered = rows.filter((i) => input?.filter === 'low' ? i.low : input?.filter === 'empty' ? Number(i.onHand) <= 0 : true);
      const items = top(filtered, 60, 'value').map((i) => ({
        ...pick(i, ['sku', 'name', 'categoryLabel', 'unit', 'onHand', 'reserved', 'free', 'reorderLevel', 'low', 'averageCost', 'value']),
        stores: (i.balances || []).map((b) => ({ store: b.warehouse?.name, quantity: num(b.quantity), reserved: num(b.reserved) })),
      }));
      return { period: 'current', data: { items, itemCount: filtered.length, totalItems: rows.length }, caveats: filtered.length > 60 ? [`Showing the 60 most valuable of ${filtered.length} items`] : [] };
    },
  },

  item_usage: {
    description: 'What left and entered the stores in a period, from stock movements: per item the quantity and value issued, returned, received, transferred and adjusted, and the trucks and job cards it was issued to. Use for "what did the workshop use", "which trucks consume most parts", "how much oil did we use".',
    guards: GUARDS, schema: { type: 'object', additionalProperties: false, required: ['from', 'to'], properties: { from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' } } },
    page: 'Stores · Stock movements', link: '/stores/movements',
    async run(req, input) {
      const from = dateOrUndefined(input?.from); const to = dateOrUndefined(input?.to);
      const rows = (await callHandler(stores.listMovements, req, { query: { ...(from ? { from } : {}), ...(to ? { to } : {}) } })).data || [];
      const byItem = new Map(); const byTruck = new Map();
      for (const m of rows) {
        const key = m.item?.name || m.itemId;
        const it = byItem.get(key) || { item: key, unit: m.item?.unit || null, byKind: {} };
        const k = it.byKind[m.kind] || { quantity: 0, value: 0 };
        k.quantity = num(k.quantity + Math.abs(Number(m.qty ?? m.quantity ?? 0)));
        k.value = num(k.value + Math.abs(Number(m.totalCost ?? 0)));
        it.byKind[m.kind] = k;
        byItem.set(key, it);
        if (m.vehicle?.registrationNumber && /ISSUE/.test(String(m.kind))) {
          const t = byTruck.get(m.vehicle.registrationNumber) || { truck: m.vehicle.registrationNumber, issues: 0, value: 0 };
          t.issues += 1; t.value = num(t.value + Math.abs(Number(m.totalCost ?? 0)));
          byTruck.set(t.truck, t);
        }
      }
      const items = [...byItem.values()].sort((a, b) => Object.values(b.byKind).reduce((s, k) => s + k.value, 0) - Object.values(a.byKind).reduce((s, k) => s + k.value, 0)).slice(0, 40);
      return {
        period: `${from || 'start'} to ${to || day(new Date())}`,
        data: { movements: rows.length, items, trucks: [...byTruck.values()].sort((a, b) => b.value - a.value).slice(0, 20) },
        caveats: rows.length >= 500 ? ['Only the latest movements are included: narrow the period for a complete picture'] : [],
      };
    },
  },

  stock_control: {
    description: 'Usage and control for a period: consumption at cost by item (with ABC class), truck, job card, department and month; slow-moving and dead stock and the money tied up; stock-outs (how often and how many days each item was out, and what is out now); and reorder suggestions from actual daily use (suggested reorder level and order quantity, days of cover, levels to raise or lower).',
    guards: GUARDS, schema: { type: 'object', additionalProperties: false, required: ['from', 'to'], properties: { from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' } } },
    page: 'Stores · Usage & control', link: '/stores/analytics',
    async run(req, input) {
      const d = (await callHandler(stores.analytics, req, { query: { from: dateOrUndefined(input?.from), to: dateOrUndefined(input?.to) } })).data;
      const lean = (rows, n, keys) => (rows || []).slice(0, n).map((r) => pick(r, keys));
      return {
        period: `${d.period.from} to ${d.period.to}`, link: `/stores/analytics?from=${d.period.from}&to=${d.period.to}`,
        data: {
          currency: d.currency, rules: d.rules, stockValue: d.stockValue, consumption: d.usage.total, abc: d.abc, tiedUp: d.tiedUp, outNow: d.outNow,
          topItems: lean(d.usage.byItem, 25, ['label', 'sku', 'unit', 'qty', 'value', 'issues', 'class']),
          byTruck: lean(d.usage.byTruck, 15, ['label', 'value']), byJob: lean(d.usage.byJob, 10, ['label', 'value']),
          byDepartment: lean(d.usage.byDepartment, 10, ['label', 'value']), byMonth: d.usage.byMonth,
          deadStock: lean(d.deadStock, 15, ['name', 'quantity', 'unit', 'value', 'idleDays']), slowMoving: lean(d.slowMoving, 15, ['name', 'quantity', 'unit', 'value', 'idleDays']),
          stockOuts: lean(d.stockOuts, 15, ['name', 'times', 'daysOut', 'outNow', 'class']),
          reorder: lean(d.reorder, 20, ['name', 'unit', 'free', 'reorderLevel', 'dailyUse', 'daysOfCover', 'suggestedLevel', 'suggestedOrderQty', 'verdict']),
        },
        caveats: d.truncated ? ['Very many movements in this period: narrow it for exact figures'] : [],
      };
    },
  },

  stores_requisitions: {
    description: 'Material requisitions (requests to take items from a store): number, purpose (job card, PPE, ...), status, priority, store, truck and job card, date, and each line with quantity, issued, reserved and short. Open ones by default.',
    guards: GUARDS, schema: { type: 'object', additionalProperties: false, required: ['status'], properties: { status: { type: 'string', enum: ['OPEN', 'ALL'] } } },
    page: 'Stores · Requisitions', link: '/stores/requisitions',
    async run(req, input) {
      const rows = (await callHandler(stores.listRequisitions, req, { query: input?.status === 'ALL' ? {} : { status: 'OPEN' } })).data || [];
      return {
        period: input?.status === 'ALL' ? 'latest requisitions' : 'open requisitions',
        data: {
          requisitions: rows.slice(0, 40).map((r) => ({
            number: r.number, purpose: r.purpose, status: r.status, priority: r.priority, store: r.warehouse?.name, truck: r.vehicle?.registrationNumber, job: r.job?.jobNumber, date: day(r.createdAt), shortLines: r.shortLines,
            lines: (r.lines || []).map((l) => ({ item: l.item?.name, unit: l.item?.unit, quantity: num(l.quantity), issued: num(l.issuedQty), reserved: num(l.reserved), short: num(l.short) })),
          })),
          count: rows.length,
        },
        caveats: [],
      };
    },
  },

  suppliers: {
    description: 'The supplier register with performance from real orders: status (active, on hold, blocked and why), categories supplied, payment terms, lead time, orders, open orders, on-time delivery %, fill rate %, average lead time in days, spend by currency, quotes received and won. Also suppliers ordered from but not registered.',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Stores · Suppliers', link: '/stores/suppliers',
    async run(req) {
      const d = (await callHandler(sourcing.suppliers, req)).data || {};
      const rows = (d.suppliers || []).map((x) => ({ name: x.name, status: x.status, statusReason: x.profile?.statusReason || null, supplies: x.profile?.categories || [], paymentTerms: x.profile?.paymentTerms || null, leadTimeDays: x.profile?.leadTimeDays ?? null, performance: x.performance }));
      const used = rows.filter((x) => x.performance?.orders || x.performance?.quotesReceived);
      return { period: 'all orders', data: { suppliers: [...used, ...rows.filter((x) => !used.includes(x))].slice(0, 60), supplierCount: rows.length, unregistered: (d.unregistered || []).map((u) => ({ name: u.name, performance: u.performance })) }, caveats: used.length < rows.length ? [`${rows.length - used.length} registered suppliers have no orders or quotes yet`] : [] };
    },
  },

  quotations: {
    description: 'Requests for quotation: number, requisition, status, and each supplier\'s quote (status, total, complete or not, delivery days, terms), the lowest complete (recommended) quote, and for awarded ones who won, the order and the reason when it was not the lowest.',
    guards: GUARDS, schema: { type: 'object', additionalProperties: false, required: ['status'], properties: { status: { type: 'string', enum: ['OPEN', 'ALL'] } } },
    page: 'Stores · Requests for quotation', link: '/stores/quotations',
    async run(req, input) {
      const rows = (await callHandler(sourcing.listRfqs, req, { query: input?.status === 'ALL' ? {} : { status: 'OPEN' } })).data || [];
      return {
        period: input?.status === 'ALL' ? 'latest requests' : 'open requests',
        data: { requests: rows.slice(0, 30).map((r) => ({
          number: r.number, title: r.title, status: r.status, requisition: r.requisition?.number, approvedEstimate: r.requisition?.estimatedTotal, currency: r.currency, dueAt: day(r.dueAt), order: r.order?.number || null, awardReason: r.awardReason,
          recommended: r.comparison.quotes.find((q) => q.id === r.comparison.recommendedQuoteId)?.supplierName || null,
          awarded: r.comparison.quotes.find((q) => q.id === r.awardedQuoteId)?.supplierName || null,
          quotes: r.comparison.quotes.map((q) => ({ supplier: q.supplierName, status: q.status, total: q.total, complete: q.complete, deliveryDays: q.deliveryDays, paymentTerms: q.paymentTerms })),
        })), count: rows.length },
        caveats: [],
      };
    },
  },

  purchasing: {
    description: 'Purchasing: purchase requisitions (number, status, urgency, category, estimated total, date, what remains to order) and purchase orders (number, supplier, status, total, value still to receive, date, lines received against ordered). Open ones by default.',
    guards: GUARDS, schema: { type: 'object', additionalProperties: false, required: ['status'], properties: { status: { type: 'string', enum: ['OPEN', 'ALL'] } } },
    page: 'Stores · Purchasing', link: '/stores/purchasing',
    async run(req, input) {
      const open = input?.status !== 'ALL';
      const [prs, pos] = await Promise.all([callHandler(procurement.listPurchaseRequisitions, req), callHandler(procurement.listPurchaseOrders, req)]);
      const prRows = (prs.data || []).filter((r) => !open || ['SUBMITTED', 'RETURNED', 'APPROVED', 'PARTIALLY_ORDERED'].includes(r.status));
      const poRows = (pos.data || []).filter((o) => !open || ['ISSUED', 'PARTIALLY_RECEIVED'].includes(o.status));
      return {
        period: open ? 'open' : 'latest',
        data: {
          requisitions: prRows.slice(0, 30).map((r) => ({ number: r.number, status: r.status, urgency: r.urgency, category: r.categoryLabel, currency: r.currency, estimatedTotal: r.estimatedTotal, date: day(r.createdAt), toOrder: (r.lines || []).filter((l) => l.remaining > 0).map((l) => `${l.remaining} ${l.unit || ''} ${l.description}`.trim()) })),
          orders: poRows.slice(0, 30).map((o) => ({ number: o.number, supplier: o.supplierName, status: o.status, currency: o.currency, total: o.total, toReceive: o.outstandingValue, date: day(o.createdAt), lines: (o.lines || []).map((l) => ({ item: l.description, ordered: l.quantity, received: l.receivedQty, unitCost: l.unitCost })) })),
          requisitionCount: prRows.length, orderCount: poRows.length,
        },
        caveats: [],
      };
    },
  },
};
