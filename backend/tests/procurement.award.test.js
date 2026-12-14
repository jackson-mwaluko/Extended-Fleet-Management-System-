import { beforeEach, describe, expect, it, vi } from 'vitest';

// Centralized procurement, phase 2: scoring quotes, the recommendation and the
// second (award) approval, and quotations / proformas on a quote.
const db = vi.hoisted(() => {
  const state = { rfq: null, events: [], orders: [], comments: [] };
  const tx = {
    purchaseQuote: {
      update: vi.fn(async ({ where, data }) => { Object.assign(state.rfq.quotes.find((q) => q.id === where.id), data); }),
      updateMany: vi.fn(async ({ where, data }) => { state.rfq.quotes.filter((q) => q.id !== where.id.not && q.status === where.status).forEach((q) => Object.assign(q, data)); }),
    },
    purchaseRfq: {
      update: vi.fn(async ({ data }) => { Object.assign(state.rfq, data); }),
    },
  };
  return {
    state, ...tx,
    $transaction: vi.fn(async (fn) => fn(tx)),
    purchaseRfq: {
      ...tx.purchaseRfq,
      findUnique: vi.fn(async () => structuredClone(state.rfq)),
      findMany: vi.fn(async () => (state.rfq?.status === 'PENDING_APPROVAL' ? [structuredClone(state.rfq)] : [])),
      updateMany: vi.fn(async ({ where, data }) => { if (state.rfq.status !== where.status) return { count: 0 }; Object.assign(state.rfq, data); return { count: 1 }; }),
    },
    purchaseRequisition: {
      findUnique: vi.fn(async () => ({ id: 'pr1', number: 'PRQ-2026-00001', companyId: 'c1', category: 'PARTS', estimatedTotal: 2000, urgency: 'NORMAL', requestedById: 'req', currency: 'TZS', justification: 'Brakes' })),
      findMany: vi.fn(async () => [{ id: 'pr1', number: 'PRQ-2026-00001', category: 'PARTS', requestedById: 'req', urgency: 'NORMAL', justification: 'Brakes', estimatedTotal: 2000 }]),
    },
    purchaseOrder: { findMany: vi.fn(async () => state.orders) },
    purchaseEvent: {
      create: vi.fn(async ({ data }) => { state.events.push({ id: `e${state.events.length}`, createdAt: new Date(Date.now() + state.events.length * 1000), ...data }); }),
      findMany: vi.fn(async () => state.events),
    },
    operationalComment: { create: vi.fn(async ({ data }) => { state.comments.push(data); }) },
    supplierProfile: { findUnique: vi.fn(async () => null) },
    user: { findMany: vi.fn(async () => [{ id: 'buyer', firstName: 'Ben', lastName: 'K' }]) },
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
const notes = vi.hoisted(() => ({ notify: vi.fn(async () => ({ id: 'n' })) }));
vi.mock('../src/services/notification.service.js', () => notes);
vi.mock('../src/services/storage.service.js', () => ({ storeFile: vi.fn(async ({ originalName }) => ({ url: `/files/${originalName}` })) }));
vi.mock('../src/services/stores/stock.service.js', () => ({ nextStoresNumber: vi.fn(async () => 'RFQ-2026-00001') }));
const po = vi.hoisted(() => ({ createPurchaseOrder: vi.fn(async (input) => ({ id: 'po1', number: 'PO-2026-00001', input })) }));
const settings = vi.hoisted(() => ({ evaluationWeights: { price: 50, quality: 20, delivery: 15, warranty: 10, terms: 5 } }));
vi.mock('../src/services/procurement/procurement.service.js', () => ({
  ORDERABLE_PR: ['APPROVED', 'PARTIALLY_ORDERED'],
  buyerRolesFor: () => ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER'],
  quoteRolesFor: () => [...['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER'], 'PROCUREMENT_TRAINEE'],
  createPurchaseOrder: po.createPurchaseOrder,
  procurementSettings: vi.fn(async () => ({ priceTolerancePct: 10, ...settings })),
}));
// Two levels: Finance Manager, then General Manager.
const LEVELS = [{ roles: ['FINANCE_MANAGER'], userIds: [] }, { roles: ['GENERAL_MANAGER'], userIds: [] }];
const PEOPLE = { FINANCE_MANAGER: [{ id: 'fm', firstName: 'Fatma', lastName: 'F', role: 'FINANCE_MANAGER' }], GENERAL_MANAGER: [{ id: 'gm', firstName: 'Gabriel', lastName: 'G', role: 'GENERAL_MANAGER' }] };
vi.mock('../src/services/approvals/chain.service.js', () => ({
  PURCHASE_CATEGORIES: { PARTS: 'Spare parts', OTHER: 'Other' },
  getChain: vi.fn(async () => ({ currency: null, bands: [{ upTo: null, levels: LEVELS }], emergency: { roles: [], userIds: [] } })),
  levelsFor: vi.fn(async () => ({ levels: LEVELS, band: { upTo: null } })),
  levelPeople: vi.fn(async (level) => PEOPLE[level.roles[0]] || []),
  emergencyPeople: vi.fn(async () => []),
  isEmergency: () => false,
  levelLabel: (l) => ({ FINANCE_MANAGER: 'Finance Manager', GENERAL_MANAGER: 'General Manager' }[l.roles?.[0]] || 'Approver'),
  nameOf: (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : null),
}));

const A = await import('../src/services/procurement/award.service.js');
const { compareQuotes } = await import('../src/services/procurement/sourcing.service.js');

const quote = (id, supplierName, prices, extra = {}) => ({
  id, supplierName, vendorId: null, status: 'RECEIVED', currency: 'TZS', total: 0, deliveryDays: null, validUntil: null, paymentTerms: null, reference: null, notes: null, receivedAt: new Date(),
  warrantyMonths: null, qualityScore: null, qualityNotes: null, documents: [],
  lines: Object.entries(prices).map(([rfqLineId, unitCost]) => ({ rfqLineId, unitCost, available: true })), ...extra,
});
// Brake pads ×8 and disc skimming ×2. Parts Ltd is cheapest (1800); Spares Co dearer (2120) but quicker, with warranty and credit.
const rfqWith = (over = {}) => ({
  id: 'rfq1', companyId: 'c1', number: 'RFQ-2026-00001', requisitionId: 'pr1', status: 'OPEN', currency: 'TZS', approvalChain: null, recommendedById: null,
  lines: [{ id: 'l1', requisitionLineId: 'pl1', description: 'Brake pad', unit: 'pcs', quantity: 8 }, { id: 'l2', requisitionLineId: 'pl2', description: 'Disc skimming', unit: 'job', quantity: 2 }],
  quotes: [
    quote('q1', 'Parts Ltd', { l1: 100, l2: 500 }, { deliveryDays: 10, paymentTerms: 'Full advance', qualityScore: 3 }),
    quote('q2', 'Spares Co', { l1: 90, l2: 700 }, { deliveryDays: 2, paymentTerms: '30 days credit', warrantyMonths: 12, qualityScore: 5 }),
    quote('q3', 'Corner Shop', { l1: 80 }, { deliveryDays: 1 }),
  ],
  ...over,
});
const buyer = { id: 'buyer', role: 'WORKSHOP_MANAGER', firstName: 'Ben' };

beforeEach(() => {
  vi.clearAllMocks();
  db.state.rfq = rfqWith(); db.state.events = []; db.state.orders = []; db.state.comments = [];
  settings.evaluationWeights = { price: 50, quality: 20, delivery: 15, warranty: 10, terms: 5 };
});

describe('scoring quotes', () => {
  it('reads credit days from the supplier’s terms', () => {
    expect(A.creditDaysOf('30 days credit')).toBe(30);
    expect(A.creditDaysOf('Net 60')).toBe(60);
    expect(A.creditDaysOf('90 dys')).toBe(90);
    expect(A.creditDaysOf('50% advance, balance on delivery')).toBe(-1);
    expect(A.creditDaysOf('Cash on delivery')).toBe(0);
    expect(A.creditDaysOf('')).toBeNull();
    expect(A.creditDaysOf('as agreed')).toBeNull();
  });

  it('scores complete quotes on price, quality, delivery, warranty and terms, and ranks them', () => {
    const ev = A.evaluateQuotes(compareQuotes(db.state.rfq));
    expect(ev.rows.map((r) => r.supplierName)).toEqual(['Spares Co', 'Parts Ltd']); // Corner Shop priced only one line
    const [spares, parts] = ev.rows;
    expect(parts.scores).toMatchObject({ price: 100, warranty: 0, quality: 60, terms: 0 });
    expect(spares.scores).toMatchObject({ price: 84.9, delivery: 100, warranty: 100, quality: 100, terms: 100 });
    expect(spares.score).toBeGreaterThan(parts.score);
    expect(ev.bestQuoteId).toBe('q2');
  });

  it('follows the company’s weights: price alone picks the cheapest', () => {
    expect(A.evaluateQuotes(compareQuotes(db.state.rfq), { price: 100, quality: 0, delivery: 0, warranty: 0, terms: 0 }).bestQuoteId).toBe('q1');
    expect(A.cleanWeights({ price: 2, quality: 2, delivery: 0, warranty: 0, terms: 0 })).toEqual({ price: 50, quality: 50, delivery: 0, warranty: 0, terms: 0 });
  });

  it('needs the second approval when the choice is not the best or costs more than approved', () => {
    expect(A.awardApprovalReasons({ chosenId: 'q2', bestQuoteId: 'q2', quoteTotal: 2120, approvedTotal: 2500 })).toEqual([]);
    expect(A.awardApprovalReasons({ chosenId: 'q1', bestQuoteId: 'q2', quoteTotal: 1800, approvedTotal: 2500 })).toEqual(['NOT_BEST']);
    expect(A.awardApprovalReasons({ chosenId: 'q2', bestQuoteId: 'q2', quoteTotal: 2120, alreadyOrdered: 500, approvedTotal: 2500 })).toEqual(['ABOVE_APPROVED']);
    expect(A.awardApprovalReasons({ chosenId: 'q3', bestQuoteId: null, quoteTotal: 640, approvedTotal: 2500 })).toEqual(['NOT_BEST']);
  });
});

describe('the recommendation', () => {
  it('orders at once when the best-scored quote is within the approved amount', async () => {
    db.purchaseRequisition.findUnique.mockResolvedValue({ id: 'pr1', number: 'PRQ-2026-00001', category: 'PARTS', estimatedTotal: 2500, urgency: 'NORMAL', requestedById: 'req', currency: 'TZS' });
    const out = await A.recommendAward('rfq1', { quoteId: 'q2', justification: 'Best overall: quick, warranty and credit' }, buyer);
    expect(out.approvalNeeded).toBe(false);
    expect(out.order.number).toBe('PO-2026-00001');
    expect(po.createPurchaseOrder.mock.calls[0][0]).toMatchObject({ supplierName: 'Spares Co', paymentTerms: '30 days credit' });
    expect(db.state.rfq).toMatchObject({ status: 'AWARDED', recommendedQuoteId: 'q2', recommendation: 'Best overall: quick, warranty and credit' });
    expect(db.state.events.map((e) => e.action)).toEqual(['AWARD_RECOMMENDED']);
    expect(notes.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'req', title: 'PRQ-2026-00001: ordered from Spares Co' }));
  });

  it('needs a justification', async () => {
    await expect(A.recommendAward('rfq1', { quoteId: 'q2', justification: '' }, buyer)).rejects.toMatchObject({ statusCode: 400 });
    expect(po.createPurchaseOrder).not.toHaveBeenCalled();
  });

  it('sends any other choice to the second approval, telling the first level and the requester', async () => {
    db.purchaseRequisition.findUnique.mockResolvedValue({ id: 'pr1', number: 'PRQ-2026-00001', category: 'PARTS', estimatedTotal: 2000, urgency: 'NORMAL', requestedById: 'req', currency: 'TZS' });
    const out = await A.recommendAward('rfq1', { quoteId: 'q2', justification: 'Warranty matters for brakes' }, buyer);
    expect(out).toMatchObject({ approvalNeeded: true, order: null, reasons: ['ABOVE_APPROVED'] });
    expect(po.createPurchaseOrder).not.toHaveBeenCalled();
    expect(db.state.rfq.status).toBe('PENDING_APPROVAL');
    expect(db.state.rfq.approvalChain).toMatchObject({ amount: 2120, approvedTotal: 2000, reasons: ['ABOVE_APPROVED'] });
    expect(db.state.events[0]).toMatchObject({ action: 'AWARD_SUBMIT', rfqId: 'rfq1', requisitionId: 'pr1' });
    expect(notes.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'fm', severity: 'ACTION_REQUIRED', title: 'Your approval: supplier for PRQ-2026-00001 (step 1 of 2)', link: '/approvals' }));
    expect(notes.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'req', title: 'PRQ-2026-00001: supplier chosen, waiting for approval' }));
  });
});

describe('the second approval', () => {
  const pending = async () => {
    db.purchaseRequisition.findUnique.mockResolvedValue({ id: 'pr1', number: 'PRQ-2026-00001', category: 'PARTS', estimatedTotal: 2000, urgency: 'NORMAL', requestedById: 'req', currency: 'TZS' });
    await A.recommendAward('rfq1', { quoteId: 'q2', justification: 'Warranty matters for brakes' }, buyer);
    vi.clearAllMocks();
  };

  it('goes level by level; the last approval raises the order at the approved total', async () => {
    await pending();
    const inbox = await A.awardInbox({ id: 'fm', role: 'FINANCE_MANAGER' });
    expect(inbox[0]).toMatchObject({ kind: 'PURCHASE_AWARD', actionPath: '/approvals/award/rfq1', amount: 2120, supplierName: 'Spares Co', yourTurn: true, reasonText: ['above the approved amount'] });
    await expect(A.approveAward('rfq1', { id: 'gm', role: 'GENERAL_MANAGER' })).rejects.toMatchObject({ statusCode: 403 }); // not their level yet
    await expect(A.approveAward('rfq1', buyer)).rejects.toMatchObject({ statusCode: 403 }); // their own recommendation
    expect((await A.approveAward('rfq1', { id: 'fm', role: 'FINANCE_MANAGER' })).order).toBeNull();
    expect(db.state.rfq.status).toBe('PENDING_APPROVAL');
    const out = await A.approveAward('rfq1', { id: 'gm', role: 'GENERAL_MANAGER' }, { note: 'OK' });
    expect(out.order.number).toBe('PO-2026-00001');
    expect(po.createPurchaseOrder.mock.calls[0][2]).toEqual({ approvedAmount: 2120 });
    expect(db.state.rfq.status).toBe('AWARDED');
    expect(db.state.events.map((e) => e.action).slice(-3)).toEqual(['AWARD_APPROVE_STEP', 'AWARD_APPROVE_STEP', 'AWARD_APPROVED']);
    expect(notes.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'buyer', title: 'PRQ-2026-00001: supplier approved, ordered from Spares Co' }));
  });

  it('keeps waiting at the last level when the order cannot be raised', async () => {
    await pending();
    await A.approveAward('rfq1', { id: 'fm', role: 'FINANCE_MANAGER' });
    po.createPurchaseOrder.mockRejectedValueOnce(Object.assign(new Error('The requisition is cancelled'), { statusCode: 409 }));
    await expect(A.approveAward('rfq1', { id: 'gm', role: 'GENERAL_MANAGER' })).rejects.toMatchObject({ statusCode: 409 });
    expect(db.state.rfq.status).toBe('PENDING_APPROVAL');
  });

  it('can be sent back to Procurement, or rejected (which cancels the RFQ)', async () => {
    await pending();
    await expect(A.returnAward('rfq1', { id: 'fm', role: 'FINANCE_MANAGER' }, { reason: '' })).rejects.toMatchObject({ statusCode: 400 });
    await A.returnAward('rfq1', { id: 'fm', role: 'FINANCE_MANAGER' }, { reason: 'Get a third quote' });
    expect(db.state.rfq.status).toBe('OPEN');
    expect(notes.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'buyer', title: 'PRQ-2026-00001: supplier choice sent back' }));
    await A.recommendAward('rfq1', { quoteId: 'q2', justification: 'Still the best: third supplier declined' }, buyer);
    await A.returnAward('rfq1', { id: 'fm', role: 'FINANCE_MANAGER' }, { reject: true, reason: 'Too expensive' });
    expect(db.state.rfq).toMatchObject({ status: 'CANCELLED', cancelReason: 'Supplier choice rejected: Too expensive' });
  });
});

describe('quotations and proformas', () => {
  it('attach to a supplier’s quote and show on the request’s timeline', async () => {
    db.purchaseRequisition.findUnique.mockResolvedValue({ id: 'pr1', companyId: 'c1', category: 'PARTS' });
    await A.addQuoteDocument('rfq1', 'q2', { buffer: Buffer.from('x'), originalname: 'proforma.pdf', mimetype: 'application/pdf', size: 1 }, { docType: 'PROFORMA' }, buyer);
    expect(db.state.rfq.quotes[1].documents[0]).toMatchObject({ name: 'proforma.pdf', url: '/files/proforma.pdf', docType: 'PROFORMA' });
    expect(db.state.comments[0]).toMatchObject({ companyId: 'c1', entityType: 'PurchaseRequisition', entityId: 'pr1', body: 'Proforma invoice from Spares Co (RFQ-2026-00001): proforma.pdf' });
    await expect(A.addQuoteDocument('rfq1', 'q2', { buffer: Buffer.from('x'), originalname: 'a.pdf' }, {}, { id: 'x', role: 'DRIVER' })).rejects.toMatchObject({ statusCode: 403 });
  });
});
