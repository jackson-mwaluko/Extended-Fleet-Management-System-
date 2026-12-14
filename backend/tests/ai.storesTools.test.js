import { describe, expect, it, vi } from 'vitest';

// Stores & Procurement reports for the AI assistant (2026-12-14).
const db = vi.hoisted(() => ({ storeWarehouse: { count: vi.fn(async () => 0) }, activityLog: { count: vi.fn(async () => 0) } }));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/middleware/moduleSubscription.js', () => ({ requireSubscribedModule: (m) => (_req, _res, next) => (m === 'stores' || (Array.isArray(m) && m.includes('stores')) ? next() : next(Object.assign(new Error('off'), { statusCode: 403 }))) }));
const handler = (data) => async (req, res) => { res.json({ success: true, data: typeof data === 'function' ? data(req) : data }); };
const seen = vi.hoisted(() => ({ queries: [] }));
vi.mock('../src/controllers/workshop/storesController.js', () => ({
  STORES_VIEW_ROLES: ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'FINANCE_MANAGER'],
  overview: handler({ totalValue: 600, lowCount: 1, low: [{ name: 'Brake pad', free: 2, reorderLevel: 4 }], slowMoving: [], pendingApproval: 2 }),
  listStock: handler([
    { sku: 'BP-1', name: 'Brake pad', categoryLabel: 'Spare parts', unit: 'pcs', onHand: 6, reserved: 4, free: 2, reorderLevel: 4, low: true, averageCost: 100, value: 600, balances: [{ warehouse: { name: 'Main store' }, quantity: '6', reserved: '4' }] },
    { sku: 'OIL', name: 'Engine oil', categoryLabel: 'Lubricants', unit: 'L', onHand: 0, reserved: 0, free: 0, reorderLevel: 20, low: true, averageCost: 9000, value: 0, balances: [] },
    { sku: 'TY', name: 'Tyre', categoryLabel: 'Tyres', unit: 'pcs', onHand: 10, reserved: 0, free: 10, reorderLevel: 4, low: false, averageCost: 500000, value: 5000000, balances: [] },
  ]),
  listMovements: handler((req) => { seen.queries.push(req.query); return [
    { kind: 'ISSUE', qty: '-4', totalCost: '400', item: { name: 'Brake pad', unit: 'pcs' }, vehicle: { registrationNumber: 'T 100 AAA' }, performedByName: 'Asha M' },
    { kind: 'ISSUE', qty: '-10', totalCost: '90000', item: { name: 'Engine oil', unit: 'L' }, vehicle: { registrationNumber: 'T 200 BBB' } },
    { kind: 'RECEIPT', qty: '20', totalCost: '180000', item: { name: 'Engine oil', unit: 'L' } },
  ]; }),
  analytics: handler((req) => { seen.queries.push(req.query); return { period: { from: '2026-07-01', to: '2026-12-14', days: 166 }, rules: { slowDays: 90 }, stockValue: 5000, truncated: false,
    usage: { total: 900, byItem: [{ key: 'oil', label: 'Engine oil', qty: 15, value: 600, class: 'A', unit: 'L' }], byTruck: [{ key: 'v', label: 'T 1', value: 600 }], byJob: [], byDepartment: [], byMonth: [] },
    abc: [{ class: 'A', items: 1 }], tiedUp: { slow: 0, dead: 300 }, outNow: 1, deadStock: [{ name: 'Old part', quantity: 3, value: 300, idleDays: null, itemId: 'x' }], slowMoving: [],
    stockOuts: [{ name: 'Brake pad', times: 2, daysOut: 20, outNow: true, itemId: 'pad' }], reorder: [{ name: 'Engine oil', suggestedLevel: 14, verdict: 'RAISE', itemId: 'oil' }] }; }),
  listRequisitions: handler([{ number: 'MR-1', purpose: 'JOB', status: 'APPROVED', requestedByName: 'Asha M', warehouse: { name: 'Main store' }, vehicle: { registrationNumber: 'T 100 AAA' }, job: { jobNumber: 'WJ-1' }, createdAt: new Date('2026-12-10T08:00:00Z'), shortLines: 1, lines: [{ item: { name: 'Engine oil', unit: 'L' }, quantity: '10', issuedQty: '0', reserved: '0', short: '10' }] }]),
}));
vi.mock('../src/controllers/workshop/procurementController.js', () => ({
  procurementOverview: handler({ awaitingApproval: 1, openOrders: 1, committedValue: 4000, serviceAccounts: [{ value: 'x' }] }),
  listPurchaseRequisitions: handler([{ number: 'PRQ-1', status: 'APPROVED', urgency: 'URGENT', categoryLabel: 'Spare parts', currency: 'TZS', estimatedTotal: 10000, requestedByName: 'Asha M', createdAt: '2026-12-10', lines: [{ description: 'Engine oil', unit: 'L', remaining: 10 }] }, { number: 'PRQ-2', status: 'CLOSED', lines: [] }]),
  listPurchaseOrders: handler([{ number: 'PO-1', supplierName: 'Parts Ltd', status: 'ISSUED', currency: 'TZS', total: 4000, outstandingValue: 4000, createdAt: '2026-12-11', lines: [{ description: 'Engine oil', quantity: 4, receivedQty: 0, unitCost: 1000 }] }]),
}));

vi.mock('../src/controllers/workshop/sourcingController.js', () => ({
  suppliers: handler({ suppliers: [
    { name: 'Idle Co', status: 'ACTIVE', profile: null, performance: null },
    { name: 'Parts Ltd', status: 'ON_HOLD', profile: { statusReason: 'Late twice', categories: ['PARTS'], paymentTerms: '30 days', leadTimeDays: 3 }, performance: { orders: 4, onTimePct: 50 } },
  ], unregistered: [{ name: 'Corner Shop', performance: { orders: 1 } }] }),
  listRfqs: handler([{ number: 'RFQ-1', title: 'Brakes', status: 'AWARDED', currency: 'TZS', requisition: { number: 'PRQ-1', estimatedTotal: 2000 }, order: { number: 'PO-1' }, awardReason: 'Faster', awardedQuoteId: 'q2',
    comparison: { recommendedQuoteId: 'q1', quotes: [{ id: 'q1', supplierName: 'Parts Ltd', status: 'LOST', total: 1800, complete: true }, { id: 'q2', supplierName: 'Spares Co', status: 'AWARDED', total: 2120, complete: true, deliveryDays: 2 }] } }]),
}));

const { STORES_TOOLS: T } = await import('../src/services/ai/storesTools.js');
const { passesGuards } = await import('../src/services/ai/toolKit.js');
const req = (role = 'WORKSHOP_MANAGER') => ({ user: { id: 'u1', role }, actingCompanyId: 'c1' });

describe('stores tools', () => {
  it('are open to Stores roles and to store keepers only', async () => {
    expect(await passesGuards(T.stock_items.guards, req())).toBe(true);
    expect(await passesGuards(T.stock_items.guards, req('FUEL_OFFICER'))).toBe(false);
    db.storeWarehouse.count.mockResolvedValueOnce(1);
    expect(await passesGuards(T.stock_items.guards, req('FUEL_OFFICER'))).toBe(true);
  });

  it('lists stock, low or empty, most valuable first', async () => {
    const all = await T.stock_items.run(req(), { filter: 'all', search: '' });
    expect(all.data.items.map((i) => i.sku)).toEqual(['TY', 'BP-1', 'OIL']);
    expect(all.data.items[1].stores).toEqual([{ store: 'Main store', quantity: 6, reserved: 4 }]);
    expect((await T.stock_items.run(req(), { filter: 'low', search: '' })).data.items.map((i) => i.sku)).toEqual(['BP-1', 'OIL']);
    expect((await T.stock_items.run(req(), { filter: 'empty', search: '' })).data.items.map((i) => i.sku)).toEqual(['OIL']);
  });

  it('sums usage by item and by truck for a period', async () => {
    const u = await T.item_usage.run(req(), { from: '2026-12-01', to: '2026-12-14' });
    expect(seen.queries.at(-1)).toEqual({ from: '2026-12-01', to: '2026-12-14' });
    expect(u.data.items[0]).toEqual({ item: 'Engine oil', unit: 'L', byKind: { ISSUE: { quantity: 10, value: 90000 }, RECEIPT: { quantity: 20, value: 180000 } } });
    expect(u.data.trucks).toEqual([{ truck: 'T 200 BBB', issues: 1, value: 90000 }, { truck: 'T 100 AAA', issues: 1, value: 400 }]);
    expect(JSON.stringify(u.data)).not.toMatch(/Asha/);
  });

  it('lists open requisitions and purchasing without staff names', async () => {
    const r = await T.stores_requisitions.run(req(), { status: 'OPEN' });
    expect(r.data.requisitions[0]).toMatchObject({ number: 'MR-1', truck: 'T 100 AAA', job: 'WJ-1', date: '2026-12-10', lines: [{ item: 'Engine oil', quantity: 10, short: 10 }] });
    const p = await T.purchasing.run(req(), { status: 'OPEN' });
    expect(p.data.requisitions.map((x) => x.number)).toEqual(['PRQ-1']);
    expect(p.data.requisitions[0].toOrder).toEqual(['10 L Engine oil']);
    expect(p.data.orders[0]).toMatchObject({ number: 'PO-1', supplier: 'Parts Ltd', toReceive: 4000 });
    expect(JSON.stringify([r.data, p.data])).not.toMatch(/Asha/);
    const o = await T.stores_overview.run(req());
    expect(o.data).toMatchObject({ totalValue: 600, lowCount: 1, purchasing: { awaitingApproval: 1, openOrders: 1, committedValue: 4000 } });
    expect(o.data.purchasing.serviceAccounts).toBeUndefined();
  });

  it('reports supplier performance (used suppliers first) and quotations with the award reason', async () => {
    const sp = await T.suppliers.run(req());
    expect(sp.data.suppliers.map((x) => x.name)).toEqual(['Parts Ltd', 'Idle Co']);
    expect(sp.data.suppliers[0]).toMatchObject({ status: 'ON_HOLD', statusReason: 'Late twice', leadTimeDays: 3, performance: { onTimePct: 50 } });
    expect(sp.caveats).toEqual(['1 registered suppliers have no orders or quotes yet']);
    const q = await T.quotations.run(req(), { status: 'ALL' });
    expect(q.data.requests[0]).toMatchObject({ number: 'RFQ-1', recommended: 'Parts Ltd', awarded: 'Spares Co', awardReason: 'Faster', order: 'PO-1' });
  });

  it('summarises usage and control for a period, with a link to the same period', async () => {
    const out = await T.stock_control.run(req(), { from: '2026-07-01', to: 'bad' });
    expect(seen.queries.at(-1)).toEqual({ from: '2026-07-01', to: undefined });
    expect(out.link).toBe('/stores/analytics?from=2026-07-01&to=2026-12-14');
    expect(out.data).toMatchObject({ consumption: 900, outNow: 1, tiedUp: { dead: 300 }, topItems: [{ label: 'Engine oil', class: 'A' }], stockOuts: [{ name: 'Brake pad', daysOut: 20 }], reorder: [{ name: 'Engine oil', verdict: 'RAISE' }] });
    expect(JSON.stringify(out.data)).not.toMatch(/itemId/);
  });
});
