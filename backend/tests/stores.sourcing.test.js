import { beforeEach, describe, expect, it, vi } from 'vitest';

// Stores & Procurement phase B: supplier performance, quote comparison and
// award, price history and price checks.
const db = vi.hoisted(() => {
  const state = { rfqs: new Map(), quoteLines: [] };
  const rfqView = (id) => {
    const r = state.rfqs.get(id);
    return r ? { ...r, quotes: r.quotes.map((q) => ({ ...q, lines: state.quoteLines.filter((l) => l.quoteId === q.id) })) } : null;
  };
  const tx = {
    purchaseRfq: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async ({ where }) => rfqView(where.id)),
      create: vi.fn(async ({ data }) => {
        const id = `rfq${state.rfqs.size + 1}`;
        const r = { id, ...data, status: 'OPEN', lines: data.lines.create.map((l, i) => ({ id: `${id}-l${i + 1}`, ...l })), quotes: data.quotes.create.map((q, i) => ({ id: `${id}-q${i + 1}`, status: 'INVITED', ...q })) };
        state.rfqs.set(id, r);
        return rfqView(id);
      }),
      update: vi.fn(async ({ where, data }) => Object.assign(state.rfqs.get(where.id), data)),
    },
    purchaseQuote: {
      create: vi.fn(async ({ data }) => { const r = state.rfqs.get(data.rfqId); r.quotes.push({ id: `${r.id}-q${r.quotes.length + 1}`, status: 'INVITED', ...data }); }),
      update: vi.fn(async ({ where, data }) => { for (const r of state.rfqs.values()) { const q = r.quotes.find((x) => x.id === where.id); if (q) Object.assign(q, data); } }),
      updateMany: vi.fn(async ({ where, data }) => { const r = state.rfqs.get(where.rfqId); r.quotes.filter((q) => q.id !== where.id.not && q.status === where.status).forEach((q) => Object.assign(q, data)); }),
    },
    purchaseQuoteLine: {
      deleteMany: vi.fn(async ({ where }) => { state.quoteLines = state.quoteLines.filter((l) => l.quoteId !== where.quoteId); }),
      createMany: vi.fn(async ({ data }) => { state.quoteLines.push(...data); }),
    },
  };
  return {
    state, ...tx,
    $transaction: vi.fn(async (fn) => fn(tx)),
    purchaseRequisition: { findUnique: vi.fn() },
    vendor: { findUnique: vi.fn() },
    supplierProfile: { findUnique: vi.fn(async () => null) },
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/stores/stock.service.js', () => ({ nextStoresNumber: vi.fn(async () => 'RFQ-2026-00001') }));
const po = vi.hoisted(() => ({ createPurchaseOrder: vi.fn(async (input) => ({ id: 'po1', number: 'PO-2026-00001', input })) }));
vi.mock('../src/services/procurement/procurement.service.js', () => ({
  ORDERABLE_PR: ['APPROVED', 'PARTIALLY_ORDERED'],
  buyerRolesFor: () => ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER'],
  quoteRolesFor: () => [...['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER'], 'PROCUREMENT_TRAINEE'],
  createPurchaseOrder: po.createPurchaseOrder,
}));

const S = await import('../src/services/procurement/sourcing.service.js');
const buyer = { id: 'u1', role: 'WORKSHOP_MANAGER' };
const pr = {
  id: 'pr1', companyId: 'c1', number: 'PRQ-2026-00001', status: 'APPROVED', category: 'PARTS', currency: 'TZS', justification: 'Brake service',
  lines: [
    { id: 'pl1', itemId: 'pad', description: 'Brake pad', unit: 'pcs', quantity: '8', orderedQty: '0' },
    { id: 'pl2', itemId: 'oil', description: 'Engine oil', unit: 'L', quantity: '20', orderedQty: '20' }, // already ordered
    { id: 'pl3', itemId: null, description: 'Disc skimming', unit: 'job', quantity: '2', orderedQty: '0' },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  db.state.rfqs.clear(); db.state.quoteLines = [];
  db.purchaseRequisition.findUnique.mockImplementation(async ({ where }) => (where.id === 'pr1' ? pr : null));
  db.vendor.findUnique.mockImplementation(async ({ where }) => ({ v1: { id: 'v1', name: 'Parts Ltd', companyId: 'c1' }, v2: { id: 'v2', name: 'Spares Co', companyId: null }, v9: { id: 'v9', name: 'Other Co', companyId: 'c2' } }[where.id] || null));
  db.supplierProfile.findUnique.mockResolvedValue(null);
});

describe('supplier performance', () => {
  it('works out on-time delivery, lead time, fill rate, spend, open value and win rate from real orders', () => {
    const s = S.supplierScores({
      orders: [
        { id: 'o1', vendorId: 'v1', supplierName: 'Parts Ltd', status: 'RECEIVED', currency: 'TZS', issuedAt: '2026-11-01', expectedAt: '2026-11-05', lines: [{ quantity: 10, receivedQty: 10, unitCost: 100 }] },
        { id: 'o2', vendorId: 'v1', supplierName: 'Parts Ltd', status: 'CLOSED', currency: 'TZS', issuedAt: '2026-11-10', expectedAt: '2026-11-12', lines: [{ quantity: 10, receivedQty: 6, unitCost: 100 }] },
        { id: 'o3', vendorId: 'v1', supplierName: 'Parts Ltd', status: 'ISSUED', currency: 'TZS', issuedAt: '2026-12-01', expectedAt: null, lines: [{ quantity: 5, receivedQty: 0, unitCost: 200 }] },
        { id: 'o4', vendorId: 'v1', supplierName: 'Parts Ltd', status: 'CANCELLED', currency: 'TZS', issuedAt: '2026-12-02', lines: [] },
        { id: 'o5', vendorId: null, supplierName: 'Corner Shop', status: 'RECEIVED', currency: 'TZS', issuedAt: '2026-11-01', lines: [{ quantity: 1, receivedQty: 1, unitCost: 50 }] },
      ],
      receipts: [
        { orderId: 'o1', receivedAt: '2026-11-05T15:00:00Z', value: 1000, currency: 'TZS' }, // on the day: on time
        { orderId: 'o2', receivedAt: '2026-11-14T09:00:00Z', value: 600, currency: 'TZS' }, // 2 days late
        { orderId: 'o5', receivedAt: '2026-11-02', value: 50, currency: 'TZS' },
      ],
      quotes: [{ vendorId: 'v1', status: 'AWARDED' }, { vendorId: 'v1', status: 'LOST' }, { vendorId: 'v1', status: 'INVITED' }],
    });
    expect(s.v1).toMatchObject({ orders: 3, openOrders: 1, openValue: { TZS: 1000 }, spend: { TZS: 1600 }, onTimePct: 50, onTimeBasis: 2, fillRatePct: 80, quotesReceived: 2, quotesWon: 1, winRatePct: 50 });
    expect(s.v1.avgLeadDays).toBe(4.5); // (4.6 + 4.4) days from order to first delivery
    expect(s['name:corner shop']).toMatchObject({ orders: 1, spend: { TZS: 50 }, onTimePct: null });
  });
});

describe('requests for quotation', () => {
  const rfqWithQuotes = async () => {
    await S.createRfq({ requisitionId: 'pr1', suppliers: [{ vendorId: 'v1' }, { vendorId: 'v2' }, { supplierName: 'Corner Shop' }, { vendorId: 'v1' }] }, buyer);
    const rfq = [...db.state.rfqs.values()][0];
    const [l1, l3] = rfq.lines;
    await S.recordQuote(rfq.id, rfq.quotes[0].id, { deliveryDays: 5, lines: [{ rfqLineId: l1.id, unitCost: 100 }, { rfqLineId: l3.id, unitCost: 500 }] }, buyer); // 1,800
    await S.recordQuote(rfq.id, rfq.quotes[1].id, { deliveryDays: 2, lines: [{ rfqLineId: l1.id, unitCost: 90 }, { rfqLineId: l3.id, unitCost: 700 }] }, buyer); // 2,120
    await S.recordQuote(rfq.id, rfq.quotes[2].id, { deliveryDays: 1, lines: [{ rfqLineId: l1.id, unitCost: 80 }, { rfqLineId: l3.id, available: false }] }, buyer); // incomplete: 640
    return rfq;
  };

  it('goes out only for an approved requisition, with what is left to order, once per supplier', async () => {
    const rfq = await S.createRfq({ requisitionId: 'pr1', suppliers: [{ vendorId: 'v1' }, { vendorId: 'v1' }, { supplierName: 'Corner Shop' }] }, buyer);
    expect(rfq.lines.map((l) => [l.description, l.quantity])).toEqual([['Brake pad', 8], ['Disc skimming', 2]]);
    expect(rfq.quotes.map((q) => q.supplierName)).toEqual(['Parts Ltd', 'Corner Shop']);
    await expect(S.createRfq({ requisitionId: 'pr1' }, { id: 'x', role: 'FINANCE_OFFICER' })).rejects.toMatchObject({ statusCode: 403 });
    db.purchaseRequisition.findUnique.mockResolvedValueOnce({ ...pr, status: 'SUBMITTED' });
    await expect(S.createRfq({ requisitionId: 'pr1' }, buyer)).rejects.toMatchObject({ statusCode: 409 });
    await expect(S.createRfq({ requisitionId: 'pr1', suppliers: [{ vendorId: 'v9' }] }, buyer)).rejects.toMatchObject({ statusCode: 400 }); // another company's supplier
    db.supplierProfile.findUnique.mockResolvedValueOnce({ status: 'BLOCKED', statusReason: 'Fake parts' });
    await expect(S.createRfq({ requisitionId: 'pr1', suppliers: [{ vendorId: 'v1' }] }, buyer)).rejects.toThrow('Parts Ltd is blocked: Fake parts');
  });

  it('compares quotes: lowest price per line, totals, and recommends the lowest complete quote', async () => {
    const rfq = await rfqWithQuotes();
    const c = S.compareQuotes(await db.purchaseRfq.findUnique({ where: { id: rfq.id } }));
    expect(c.quotes.map((q) => [q.supplierName, q.total, q.complete])).toEqual([['Parts Ltd', 1800, true], ['Spares Co', 2120, true], ['Corner Shop', 640, false]]);
    expect(Object.values(c.lowest)).toEqual([80, 500]);
    expect(c.recommendedQuoteId).toBe(c.quotes[0].id);
    expect(c.savingVsHighest).toBe(320);
    expect(c.cheapestPossible).toBe(8 * 80 + 2 * 500);
  });

  it('awards the recommended quote into a purchase order at its prices, and marks the rest lost', async () => {
    const rfq = await rfqWithQuotes();
    const out = await S.awardRfq(rfq.id, { quoteId: rfq.quotes[0].id }, buyer);
    const input = po.createPurchaseOrder.mock.calls[0][0];
    expect(input).toMatchObject({ requisitionId: 'pr1', vendorId: 'v1', supplierName: 'Parts Ltd', lines: [{ requisitionLineId: 'pl1', quantity: 8, unitCost: 100 }, { requisitionLineId: 'pl3', quantity: 2, unitCost: 500 }] });
    expect(input.notes).toBe('Awarded from RFQ-2026-00001');
    expect(out.rfq.status).toBe('AWARDED');
    expect(out.rfq.quotes.map((q) => q.status)).toEqual(['AWARDED', 'LOST', 'LOST']);
    expect(out.order.number).toBe('PO-2026-00001');
  });

  it('needs a reason to award anything but the lowest complete quote, and only received quotes', async () => {
    const rfq = await rfqWithQuotes();
    await expect(S.awardRfq(rfq.id, { quoteId: rfq.quotes[1].id }, buyer)).rejects.toThrow(/not the lowest complete quote/);
    await S.awardRfq(rfq.id, { quoteId: rfq.quotes[1].id, reason: 'Delivers in 2 days for an urgent job' }, buyer);
    expect(po.createPurchaseOrder.mock.calls[0][0].notes).toBe('Awarded from RFQ-2026-00001: Delivers in 2 days for an urgent job');
    await expect(S.awardRfq(rfq.id, { quoteId: rfq.quotes[0].id }, buyer)).rejects.toMatchObject({ statusCode: 409 }); // already awarded
  });

  it('lets the Procurement Trainee record quotes, but not send for quotes, award or cancel', async () => {
    const trainee = { id: 'tr', role: 'PROCUREMENT_TRAINEE' };
    await expect(S.createRfq({ requisitionId: 'pr1', suppliers: [{ vendorId: 'v1' }] }, trainee)).rejects.toMatchObject({ statusCode: 403 });
    await S.createRfq({ requisitionId: 'pr1', suppliers: [{ vendorId: 'v1' }, { vendorId: 'v2' }] }, buyer);
    const rfq = [...db.state.rfqs.values()][0];
    await S.recordQuote(rfq.id, rfq.quotes[0].id, { lines: rfq.lines.map((l) => ({ rfqLineId: l.id, unitCost: 100 })) }, trainee);
    expect(db.state.rfqs.get(rfq.id).quotes[0].status).toBe('RECEIVED');
    await S.declineQuote(rfq.id, rfq.quotes[1].id, trainee);
    await expect(S.awardRfq(rfq.id, { quoteId: rfq.quotes[0].id }, trainee)).rejects.toMatchObject({ statusCode: 403 });
    await expect(S.cancelRfq(rfq.id, { reason: 'x' }, trainee)).rejects.toMatchObject({ statusCode: 403 });
    // A Procurement Officer runs the whole request.
    await S.cancelRfq(rfq.id, { reason: 'Bought elsewhere' }, { id: 'po', role: 'PROCUREMENT_OFFICER' });
  });

  it('records a quote only with valid prices and days, and can decline or cancel', async () => {
    await S.createRfq({ requisitionId: 'pr1', suppliers: [{ vendorId: 'v1' }, { vendorId: 'v2' }] }, buyer);
    const rfq = [...db.state.rfqs.values()][0];
    await expect(S.recordQuote(rfq.id, rfq.quotes[0].id, { lines: [] }, buyer)).rejects.toThrow(/Price at least one line/);
    await expect(S.recordQuote(rfq.id, rfq.quotes[0].id, { lines: [{ rfqLineId: rfq.lines[0].id, unitCost: -5 }] }, buyer)).rejects.toMatchObject({ statusCode: 400 });
    await expect(S.recordQuote(rfq.id, rfq.quotes[0].id, { deliveryDays: 2.5, lines: [{ rfqLineId: rfq.lines[0].id, unitCost: 5 }] }, buyer)).rejects.toThrow(/whole days/);
    await S.declineQuote(rfq.id, rfq.quotes[1].id, buyer);
    expect(db.state.rfqs.get(rfq.id).quotes[1].status).toBe('DECLINED');
    await expect(S.awardRfq(rfq.id, { quoteId: rfq.quotes[1].id }, buyer)).rejects.toThrow(/has been received/);
    await expect(S.cancelRfq(rfq.id, {}, buyer)).rejects.toThrow(/why/);
    await S.cancelRfq(rfq.id, { reason: 'Bought from the Dar store' }, buyer);
    expect(db.state.rfqs.get(rfq.id).status).toBe('CANCELLED');
  });
});

describe('price history and checks', () => {
  const rows = [
    { date: '2026-10-01', supplier: 'A', currency: 'TZS', unitCost: 100, quantity: 5 },
    { date: '2026-12-01', supplier: 'B', currency: 'TZS', unitCost: 120, quantity: 5 },
    { date: '2026-11-01', supplier: 'A', currency: 'TZS', unitCost: 110, quantity: 5 },
  ];

  it('summarises an item\'s prices, newest first', () => {
    const p = S.priceSummary(rows);
    expect(p.history.map((r) => r.unitCost)).toEqual([120, 110, 100]);
    expect(p).toMatchObject({ last: 120, previous: 110, changePct: 9.1, average: 110, lowest: 100, highest: 120, currency: 'TZS' });
    expect(S.priceSummary([])).toEqual({ history: [], last: null });
  });

  it('flags a price more than 10% above the last one paid', () => {
    const last = new Map([['pad', { unitCost: 100, currency: 'TZS' }]]);
    const out = S.checkPrices([{ itemId: 'pad', unitCost: 115 }, { itemId: 'pad', unitCost: 105 }, { itemId: 'pad', unitCost: 200, currency: 'USD' }, { itemId: 'new', unitCost: 50 }], last);
    expect(out.map((o) => [o.changePct, o.jump])).toEqual([[15, true], [5, false], [null, false], [null, false]]);
  });
});
