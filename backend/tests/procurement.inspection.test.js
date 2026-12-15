import { beforeEach, describe, expect, it, vi } from 'vitest';

// Centralized procurement, phase 4: inspection rules, returns to the supplier,
// and the three-way match of a supplier's bill.
const db = vi.hoisted(() => {
  const state = { grn: null, events: [], order: null, grnValue: 0, otherBills: [], moves: [] };
  const tx = {
    goodsReceiptLine: { updateMany: vi.fn(async ({ where, data }) => {
      const rows = state.grn.lines.filter((l) => where.id.in.includes(l.id) && l.returnStatus === where.returnStatus);
      rows.forEach((line) => Object.assign(line, data));
      return { count: rows.length };
    }) },
    purchaseEvent: { create: vi.fn(async ({ data }) => { state.events.push(data); }) },
  };
  return {
    state, ...tx,
    $transaction: vi.fn(async (fn) => fn(tx)),
    goodsReceipt: {
      findUnique: vi.fn(async () => (state.grn ? structuredClone(state.grn) : null)),
      findFirst: vi.fn(async () => (state.grnRecord ?? null)),
      aggregate: vi.fn(async () => ({ _sum: { value: state.grnValue } })),
    },
    purchaseOrder: { findFirst: vi.fn(async () => state.order), findUnique: vi.fn(async () => state.order) },
    finSupplierBill: { findMany: vi.fn(async () => state.otherBills) },
    stockMovement: { findMany: vi.fn(async () => state.moves) },
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => null) }));

const I = await import('../src/services/procurement/inspection.service.js');

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(db.state, { grn: null, events: [], order: null, grnValue: 0, otherBills: [], moves: [], grnRecord: null });
});

describe('inspecting a delivery', () => {
  const lines = [{ id: 'ol1', description: 'Brake pad', unit: 'pcs', quantity: 10, receivedQty: 6 }];

  it('accepts what passed, up to what is still due, and records why the rest was rejected', () => {
    const [l] = I.inspectLines(lines, [{ orderLineId: 'ol1', quantity: 5, rejectedQty: 1, rejectReason: 'expired', rejectNote: 'March batch' }]);
    expect(l).toMatchObject({ qty: 4, delivered: 5, rejected: 1, rejectReason: 'Expired or near expiry: March batch' });
    // Delivered more than due is fine when the extra is rejected; accepted more than due is not.
    expect(I.inspectLines(lines, [{ orderLineId: 'ol1', quantity: 6, rejectedQty: 2, rejectReason: 'DAMAGED' }])[0].qty).toBe(4);
    expect(() => I.inspectLines(lines, [{ orderLineId: 'ol1', quantity: 5 }])).toThrow(/Only 4 more of Brake pad/);
    expect(() => I.inspectLines(lines, [{ orderLineId: 'ol1', quantity: 2, rejectedQty: 1 }])).toThrow(/say why it was rejected/);
    expect(() => I.inspectLines(lines, [])).toThrow(/Enter what was delivered/);
    expect(() => I.inspectLines(lines, [{ orderLineId: 'nope', quantity: 1 }])).toThrow(/not found/);
  });

  it('calls a delivery accepted, partly accepted or rejected', () => {
    expect(I.inspectionStatusOf([{ qty: 2, rejected: 0 }])).toBe('ACCEPTED');
    expect(I.inspectionStatusOf([{ qty: 2, rejected: 1 }])).toBe('PARTIAL');
    expect(I.inspectionStatusOf([{ qty: 0, rejected: 3 }, { qty: 0, rejected: 1 }])).toBe('REJECTED');
  });

  it('rejects a repeated order line before receiving any stock', () => {
    expect(() => I.inspectLines(lines, [{ orderLineId: 'ol1', quantity: 3 }, { orderLineId: 'ol1', quantity: 3 }])).toThrow(/line once/);
  });
});

describe('returning rejected goods', () => {
  it('records them as returned with the reference, on the request’s history', async () => {
    db.state.grn = { id: 'g1', companyId: 'c1', number: 'GRN-1', order: { id: 'o1', number: 'PO-1', supplierName: 'Parts Ltd', requisitionId: 'pr1' }, lines: [
      { id: 'l1', returnStatus: 'TO_RETURN' }, { id: 'l2', returnStatus: null },
    ] };
    await expect(I.markReturned('g1', { reference: '' }, { id: 'k', role: 'STORE_KEEPER' })).rejects.toMatchObject({ statusCode: 400 });
    await I.markReturned('g1', { reference: 'RN-55', notes: 'Collected by driver' }, { id: 'k', role: 'STORE_KEEPER' });
    expect(db.state.grn.lines[0]).toMatchObject({ returnStatus: 'RETURNED', returnRef: 'RN-55' });
    expect(db.state.events[0]).toMatchObject({ action: 'RETURNED_TO_SUPPLIER', requisitionId: 'pr1', orderId: 'o1', comment: 'GRN-1: 1 line returned (RN-55) · Collected by driver' });
    await expect(I.markReturned('g1', { reference: 'RN-56' }, { id: 'k' })).rejects.toMatchObject({ statusCode: 409 }); // nothing left
  });

  it('only records one supplier return when two people confirm together', async () => {
    db.state.grn = { id: 'g1', companyId: 'c1', number: 'GRN-1', order: { id: 'o1', requisitionId: 'pr1' }, lines: [{ id: 'l1', returnStatus: 'TO_RETURN' }] };
    const results = await Promise.allSettled(['RN-1', 'RN-2'].map((reference) => I.markReturned('g1', { reference }, { id: 'keeper' })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected').reason.statusCode).toBe(409);
    expect(db.state.events).toHaveLength(1);
  });
});

describe('the three-way match', () => {
  const bill = (over = {}) => ({ id: 'b1', companyId: 'c1', amount: 8000, currency: 'TZS', purchaseOrderRef: 'PO-1', stockReceiptNo: null, ...over });

  it('matches a bill within the order and the goods accepted', () => {
    const m = I.threeWayMatch({ bill: bill(), order: { number: 'PO-1', total: 10000 }, receiptValue: 8000 });
    expect(m.status).toBe('MATCHED');
    expect(m.checks.map((c) => c.key)).toEqual(['ORDER', 'RECEIPT']);
  });

  it('flags billing for goods not accepted, above the order, or with nothing received', () => {
    const notAccepted = I.threeWayMatch({ bill: bill({ amount: 10000 }), order: { number: 'PO-1', total: 10000 }, receiptValue: 8000 });
    expect(notAccepted.status).toBe('VARIANCE');
    expect(notAccepted.checks.find((c) => c.key === 'RECEIPT')).toMatchObject({ ok: false, difference: 2000, text: 'TZS 2,000 more than the goods accepted (TZS 8,000)' });
    const overOrder = I.threeWayMatch({ bill: bill({ amount: 3000 }), order: { number: 'PO-1', total: 10000 }, receiptValue: 12000, billedBefore: 8000 });
    expect(overOrder.checks.find((c) => c.key === 'ORDER')).toMatchObject({ ok: false, difference: 1000 });
    expect(I.threeWayMatch({ bill: bill(), order: { number: 'PO-1', total: 10000 }, receiptValue: 0 }).checks[1]).toMatchObject({ ok: false, text: 'Nothing accepted into stores yet for this bill' });
  });

  it('allows small rounding differences and ignores bills not from a purchase order', () => {
    expect(I.threeWayMatch({ bill: bill({ amount: 8100 }), order: { number: 'PO-1', total: 10000 }, receiptValue: 8000 }).status).toBe('MATCHED'); // within 2%
    expect(I.threeWayMatch({ bill: bill({ purchaseOrderRef: null }) })).toMatchObject({ status: 'NOT_APPLICABLE' });
  });

  it('matches a bill for one goods received note against that note', async () => {
    db.state.grnRecord = { value: 4000, orderId: 'o1' };
    db.state.order = { id: 'o1', number: 'PO-1', total: 10000 };
    db.state.otherBills = [{ amount: 4000 }];
    const m = await I.billMatch(bill({ amount: 4000, stockReceiptNo: 'GRN-2026-00002' }));
    expect(m.status).toBe('MATCHED');
    expect(m.checks.find((c) => c.key === 'ORDER')).toMatchObject({ actual: 8000, expected: 10000 });
  });

  it('matches a plain stores receipt against what was received', async () => {
    db.state.moves = [{ totalCost: 2500 }, { totalCost: 500 }];
    const m = await I.billMatch(bill({ amount: 3500, purchaseOrderRef: null, stockReceiptNo: 'RCV-1' }));
    expect(m.status).toBe('VARIANCE');
    expect(m.checks).toHaveLength(1);
    expect(m.checks[0]).toMatchObject({ key: 'RECEIPT', difference: 500 });
  });
});
