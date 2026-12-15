import { beforeEach, describe, expect, it, vi } from 'vitest';

// Centralized procurement, phase 3: structured supplier payment terms, advances
// as payment requests, advances applied to the bill, and what Finance sees.
const db = vi.hoisted(() => {
  const state = { requests: [], applied: [], payments: [], bills: [], orders: [] };
  const tx = {
    $queryRaw: vi.fn(async () => []),
    paymentRequest: { findMany: vi.fn(async () => state.requests) },
    finSupplierBill: {
      findUnique: vi.fn(async ({ where }) => state.bills.find((b) => b.id === where.id)),
      update: vi.fn(async ({ where, data }) => Object.assign(state.bills.find((b) => b.id === where.id), data)),
    },
    finSupplierPayment: { create: vi.fn(async ({ data }) => { state.payments.push(data); return data; }), findMany: vi.fn(async () => state.applied) },
  };
  return {
    state, ...tx,
    $transaction: vi.fn(async (fn) => fn(tx)),
    finSupplierBill: { ...tx.finSupplierBill, findMany: vi.fn(async () => state.bills) },
    purchaseOrder: { findMany: vi.fn(async () => state.orders) },
    purchaseRequisition: { findMany: vi.fn(async () => []) },
    user: { findMany: vi.fn(async () => [{ id: 'fin' }]) },
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const notes = vi.hoisted(() => ({ notify: vi.fn(async () => ({ id: 'n' })) }));
vi.mock('../src/services/notification.service.js', () => notes);
const pay = vi.hoisted(() => ({ createPaymentRequest: vi.fn(async (input) => ({ id: `r${input.amount}`, number: `PMT-${input.amount}`, input })) }));
vi.mock('../src/services/payments/paymentRequest.service.js', () => pay);

const T = await import('../src/services/procurement/paymentTerms.service.js');

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(db.state, { requests: [], applied: [], payments: [], bills: [], orders: [] });
});

describe('payment plans', () => {
  it('accepts each kind of terms and refuses what does not add up', () => {
    expect(T.normalisePlan({ type: 'FULL_ADVANCE' })).toEqual({ type: 'FULL_ADVANCE', notes: null });
    expect(T.normalisePlan({ type: 'credit', creditDays: '60' })).toEqual({ type: 'CREDIT', creditDays: 60, notes: null });
    expect(T.normalisePlan({ type: 'PART_ADVANCE', advancePct: 30, creditDays: 30 })).toMatchObject({ advancePct: 30, creditDays: 30 });
    expect(T.normalisePlan(null)).toBeNull();
    expect(() => T.normalisePlan({ type: 'CREDIT' })).toThrow(/days of credit/);
    expect(() => T.normalisePlan({ type: 'PART_ADVANCE', advancePct: 100 })).toThrow(/between 1% and 99%/);
    expect(() => T.normalisePlan({ type: 'INSTALMENTS', milestones: [{ pct: 50, trigger: 'ON_ORDER' }, { pct: 40, trigger: 'ON_DELIVERY' }] })).toThrow(/add up to 90%/);
    expect(() => T.normalisePlan({ type: 'CUSTOM', milestones: [{ pct: 100, trigger: 'AFTER_DELIVERY' }] })).toThrow(/days after delivery/);
  });

  it('turns a plan into parts that make 100%, and describes it in words', () => {
    const part = T.normalisePlan({ type: 'PART_ADVANCE', advancePct: 30, creditDays: 30 });
    expect(T.scheduleOf(part)).toEqual([
      { label: '30% advance', pct: 30, trigger: 'ON_ORDER' },
      { label: 'Balance 30 days after delivery', pct: 70, trigger: 'AFTER_DELIVERY', days: 30 },
    ]);
    expect(T.describePlan(part)).toBe('30% advance, balance 30 days after delivery');
    const inst = T.normalisePlan({ type: 'INSTALMENTS', milestones: [
      { label: 'Deposit', pct: 20, trigger: 'ON_ORDER' }, { pct: 40, trigger: 'ON_DELIVERY' }, { pct: 40, trigger: 'AFTER_DELIVERY', days: 60 },
    ] });
    expect(T.describePlan(inst)).toBe('Instalments: 20% in advance, 40% on delivery, 40% 60 days after delivery');
    expect(T.describePlan(T.normalisePlan({ type: 'CREDIT', creditDays: 90 }))).toBe('90 days credit after delivery');
  });

  it('gives credit days for scoring: advances count against, credit for', () => {
    expect(T.planCreditDays({ type: 'CREDIT', creditDays: 60 })).toBe(60);
    expect(T.planCreditDays({ type: 'FULL_ADVANCE' })).toBe(-30);
    expect(T.planCreditDays({ type: 'PART_ADVANCE', advancePct: 30, creditDays: 30 })).toBe(12); // -9 + 21
  });

  it('splits an order across its parts (the last takes the rounding) and dates each part', () => {
    expect(T.partAmounts(1000, [{ pct: 33.33 }, { pct: 33.33 }, { pct: 33.34 }])).toEqual([333.3, 333.3, 333.4]);
    const issuedAt = '2026-12-01'; const expectedAt = '2026-12-10';
    expect(T.dueDateOf({ trigger: 'ON_ORDER' }, { issuedAt, expectedAt }).toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(T.dueDateOf({ trigger: 'AFTER_DELIVERY', days: 30 }, { issuedAt, expectedAt }).toISOString().slice(0, 10)).toBe('2027-01-09');
    expect(T.dueDateOf({ trigger: 'AFTER_DELIVERY', days: 30 }, { issuedAt, expectedAt, receivedAt: '2026-12-15' }).toISOString().slice(0, 10)).toBe('2027-01-14');
    expect(T.billDueDate({ type: 'PART_ADVANCE', advancePct: 30, creditDays: 30 }, { issuedAt, receivedAt: '2026-12-15' }).toISOString().slice(0, 10)).toBe('2027-01-14');
    expect(T.billDueDate({ type: 'FULL_ADVANCE' }, { issuedAt })).toBeNull();
  });
});

describe('advances', () => {
  const order = { id: 'po1', companyId: 'c1', number: 'PO-1', supplierName: 'Parts Ltd', total: 1000, currency: 'TZS', issuedAt: new Date('2026-12-01'), expectedAt: null,
    paymentPlan: { type: 'INSTALMENTS', milestones: [{ label: 'Deposit', pct: 30, trigger: 'ON_ORDER' }, { label: 'Second', pct: 20, trigger: 'ON_DATE', date: '2026-12-20' }, { label: 'Balance', pct: 50, trigger: 'ON_DELIVERY' }] } };

  it('raises a payment request for each part due before delivery or on a date, with the order on it', async () => {
    const out = await T.raiseAdvanceRequests(order, { id: 'buyer' });
    expect(out.raised.map((r) => r.amount)).toEqual([300, 200]);
    expect(pay.createPaymentRequest).toHaveBeenCalledTimes(2);
    expect(pay.createPaymentRequest.mock.calls[0][0]).toMatchObject({
      companyId: 'c1', category: 'SUPPLIER_ADVANCE', amount: 300, currency: 'TZS', dueDate: '2026-12-01', payee: 'Parts Ltd',
      purchaseOrderNumber: 'PO-1', idempotencyKey: 'po-advance:po1:0', source: { type: 'PURCHASE_ORDER', id: 'po1', label: 'PO-1 · Deposit' },
    });
    expect(pay.createPaymentRequest.mock.calls[1][0]).toMatchObject({ amount: 200, dueDate: '2026-12-20' });
  });

  it('never undoes the order when a request cannot be raised, and tells Finance', async () => {
    pay.createPaymentRequest.mockRejectedValueOnce(new Error('No payment chain'));
    const out = await T.raiseAdvanceRequests(order, { id: 'buyer' });
    expect(out.errors).toEqual(['Deposit: No payment chain']);
    await T.tellFinanceOfTerms({ ...order, paymentTerms: null }, out);
    expect(notes.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'fin', severity: 'ACTION_REQUIRED', title: 'New purchase order PO-1: payment terms', link: '/finance/supplier-obligations' }));
    expect(notes.notify.mock.calls[0][0].message).toMatch(/Could not raise: Deposit: No payment chain/);
  });

  it('applies advances already paid to the order’s bill, once, as a payment from Supplier advances', async () => {
    db.state.requests = [{ id: 'r1', number: 'PMT-1', status: 'PAID', totalAmount: 300, paidAmount: 300, purchaseOrderNumber: 'PO-1', riskFlags: { category: 'SUPPLIER_ADVANCE' } }];
    db.state.bills = [{ id: 'b1', companyId: 'c1', purchaseOrderRef: 'PO-1', amount: 1000, amountPaid: 0, currency: 'TZS', status: 'APPROVED' }];
    const nextNumber = vi.fn(async () => 'PAY-9');
    const settledStatus = (amount, paid) => (paid >= amount ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'APPROVED');
    expect(await T.applyAdvancesToBill(db, db.state.bills[0], { id: 'fm' }, { nextNumber, settledStatus })).toBe(300);
    expect(db.state.payments[0]).toMatchObject({ billId: 'b1', amount: 300, method: 'ADVANCE', accountId: null, reference: 'Advance on PO-1' });
    expect(db.state.bills[0]).toMatchObject({ amountPaid: 300, status: 'PARTIALLY_PAID' });
    db.state.applied = [{ amount: 300, bill: { purchaseOrderRef: 'PO-1' } }];
    expect(await T.applyAdvancesToBill(db, db.state.bills[0], { id: 'fm' }, { nextNumber, settledStatus })).toBe(0); // nothing left to apply
    db.state.requests[0].riskFlags = { category: 'GENERAL' };
    db.state.applied = [];
    expect(await T.applyAdvancesToBill(db, { ...db.state.bills[0], amountPaid: 0 }, { id: 'fm' }, { nextNumber, settledStatus })).toBe(0); // not an advance
  });
});

describe('what Finance sees', () => {
  const order = { id: 'po1', number: 'PO-1', supplierName: 'Parts Ltd', status: 'RECEIVED', total: 1000, currency: 'TZS', issuedAt: '2026-12-01', expectedAt: '2026-12-05', paymentPlan: { type: 'PART_ADVANCE', advancePct: 30, creditDays: 30 } };

  it('shows each part of an order with what is paid, outstanding and overdue', () => {
    const ob = T.orderObligations(order, {
      requests: [{ id: 'r1', number: 'PMT-1', status: 'PAID', paidAmount: 300 }],
      bills: [{ status: 'APPROVED', amount: 1000, cashPaid: 100 }], receivedAt: '2026-12-05', now: new Date('2027-01-20'),
    });
    expect(ob.terms).toBe('30% advance, balance 30 days after delivery');
    expect(ob.rows).toMatchObject([
      { kind: 'ADVANCE', amount: 300, paid: 300, status: 'PAID', request: { number: 'PMT-1' }, dueDate: '2026-12-01' },
      { kind: 'BILL', amount: 700, paid: 100, outstanding: 600, status: 'PART_PAID', dueDate: '2027-01-04' },
    ]);
    expect(ob).toMatchObject({ paid: 400, outstanding: 600, advancePaid: 300, overdue: 600, toRecover: 0 });
  });

  it('keeps an advance to recover on a cancelled order', () => {
    const ob = T.orderObligations({ ...order, status: 'CANCELLED' }, { requests: [{ id: 'r1', number: 'PMT-1', status: 'PAID', paidAmount: 300 }] });
    expect(ob.toRecover).toBe(300);
  });

  it('lists orders still owing, counting advances applied to bills once', async () => {
    db.state.orders = [
      { ...order, companyId: 'c1', receipts: [{ receivedAt: '2026-12-05' }] },
      { ...order, id: 'po2', number: 'PO-2', companyId: 'c1', total: 500, paymentPlan: { type: 'ON_DELIVERY' }, receipts: [] },
    ];
    db.state.requests = [{ id: 'r1', number: 'PMT-1', status: 'PAID', totalAmount: 300, paidAmount: 300, purchaseOrderNumber: 'PO-1', riskFlags: { category: 'SUPPLIER_ADVANCE' } }];
    db.state.applied = [{ amount: 300, bill: { purchaseOrderRef: 'PO-1' } }];
    db.state.bills = [
      { id: 'b1', companyId: 'c1', number: 'BILL-1', status: 'PARTIALLY_PAID', amount: 1000, amountPaid: 400, purchaseOrderRef: 'PO-1' }, // 300 advance + 100 cash
      { id: 'b2', companyId: 'c1', number: 'BILL-2', status: 'PAID', amount: 500, amountPaid: 500, purchaseOrderRef: 'PO-2' },
    ];
    const rows = await T.supplierObligations({ companyId: 'c1' }, { now: new Date('2026-12-20') });
    expect(rows.map((r) => r.number)).toEqual(['PO-1']); // PO-2 is settled
    expect(rows[0]).toMatchObject({ paid: 400, outstanding: 600, advanceApplied: 300, bills: [{ number: 'BILL-1' }] });
  });
});

describe('the cash forecast', () => {
  const order = { number: 'PO-1', total: 1000, issuedAt: '2026-12-01', expectedAt: '2026-12-10', paymentPlan: { type: 'PART_ADVANCE', advancePct: 30, creditDays: 30 } };

  it('counts the advance until it is approved, and the balance until it is billed', () => {
    expect(T.poForecastParts(order, {})).toEqual([
      { label: '30% advance', amount: 300, date: '2026-12-01', kind: 'ADVANCE', note: 'Advance not yet requested' },
      { label: 'Balance 30 days after delivery', amount: 700, date: '2027-01-09', kind: 'BILL', note: 'Not yet billed' },
    ]);
    // An approved advance request is counted on its own line in the forecast.
    expect(T.poForecastParts(order, { requests: [{ number: 'PMT-1', status: 'APPROVED', paidAmount: 0 }] }).map((p) => p.kind)).toEqual(['BILL']);
    expect(T.poForecastParts(order, { requests: [{ number: 'PMT-1', status: 'SUBMITTED', paidAmount: 0 }] })[0].note).toBe('Advance waiting for approval');
    // A bill for the whole order covers the balance part.
    expect(T.poForecastParts(order, { requests: [{ number: 'PMT-1', status: 'PAID', paidAmount: 300 }], billed: 1000 })).toEqual([]);
  });

  it('treats an order without terms as payable 30 days after delivery, less what is billed', () => {
    expect(T.poForecastParts({ number: 'PO-2', total: 800, issuedAt: '2026-12-01', expectedAt: '2026-12-10' }, { billed: 300 }))
      .toEqual([{ label: 'Not yet billed', amount: 500, date: '2027-01-09', kind: 'BILL', note: 'Not yet billed' }]);
  });
});
