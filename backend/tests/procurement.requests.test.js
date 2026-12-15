import { beforeEach, describe, expect, it, vi } from 'vitest';

// Centralized procurement, phase 1: departments, the five statuses of a
// request, assignment, receipt confirmation, documents and late deliveries.
const db = vi.hoisted(() => {
  const state = { pr: null, comments: [], events: [], updates: [] };
  return {
    state,
    purchaseRequisition: {
      findUnique: vi.fn(async () => state.pr),
      findMany: vi.fn(async () => (state.pr ? [state.pr] : [])),
      update: vi.fn(async ({ data }) => { state.updates.push(data); Object.assign(state.pr, data); return state.pr; }),
    },
    purchaseOrder: { findMany: vi.fn(async () => []) },
    purchaseRfq: { findMany: vi.fn(async () => []) },
    materialRequisition: { findMany: vi.fn(async () => []) },
    paymentRequest: { findMany: vi.fn(async () => []) },
    finSupplierBill: { findMany: vi.fn(async () => []) },
    stockBalance: { findMany: vi.fn(async () => []) },
    user: { findMany: vi.fn(async () => [{ id: 'req', firstName: 'Asha', lastName: 'M' }, { id: 'buyer', firstName: 'Ben', lastName: 'K' }]), findUnique: vi.fn(async ({ where }) => ({ id: where.id, firstName: 'Ben', lastName: 'K', role: where.id === 'clerk' ? 'EMPLOYEE' : 'WORKSHOP_MANAGER', isActive: true })) },
    purchaseEvent: { findMany: vi.fn(async () => state.events), create: vi.fn(async ({ data }) => { state.events.push({ id: `e${state.events.length}`, createdAt: new Date(), ...data }); }) },
    operationalComment: { findMany: vi.fn(async () => state.comments), create: vi.fn(async ({ data }) => { state.comments.push({ id: `c${state.comments.length}`, createdAt: new Date(), ...data }); }) },
    department: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
    $transaction: vi.fn(async (ops) => Promise.all(ops)),
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
const notes = vi.hoisted(() => ({ notify: vi.fn(async () => ({ id: 'n' })) }));
vi.mock('../src/services/notification.service.js', () => notes);
vi.mock('../src/services/storage.service.js', () => ({ storeFile: vi.fn(async ({ originalName }) => ({ url: `/files/${originalName}`, key: originalName })) }));
vi.mock('../src/services/procurement/procurement.service.js', () => ({
  buyerRolesFor: (c) => (c === 'ICT' ? ['SUPER_ADMIN', 'ICT_ADMIN'] : ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER']),
  ASSIGN_OTHERS_ROLES: ['SUPER_ADMIN', 'PROCUREMENT_MANAGER', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER'],
  purchaseStates: vi.fn(async (prs) => new Map(prs.map((p) => [p.id, p.status === 'SUBMITTED' ? { waitingFor: { label: 'Finance Manager', people: [{ id: 'fm', name: 'Fatma' }] }, approvals: [] } : { approvals: [] }]))),
}));
vi.mock('../src/utils/companyScope.js', () => ({ canAccessCompany: vi.fn(async (u, c) => u.companyId === c) }));
vi.mock('../src/controllers/workshop/storesController.js', () => ({ STORES_VIEW_ROLES: ['SUPER_ADMIN', 'WORKSHOP_MANAGER'] }));

const R = await import('../src/services/procurement/requests.service.js');
const NOW = new Date('2026-12-14T10:00:00Z');
const base = { id: 'pr1', companyId: 'c1', number: 'PRQ-2026-00001', status: 'APPROVED', category: 'PARTS', source: 'MANUAL', requestedById: 'req', requestingDepartment: 'SHEQ', estimatedTotal: 1000, currency: 'TZS', lines: [{ id: 'l1', itemId: 'boots', description: 'Safety boots', unit: 'pairs', quantity: 10, orderedQty: 0, estUnitCost: 100 }] };
const po = (over = {}) => ({ number: 'PO-1', status: 'ISSUED', expectedAt: '2026-12-20', lines: [{ quantity: 10, receivedQty: 0 }], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  db.state.pr = structuredClone(base); db.state.comments = []; db.state.events = []; db.state.updates = [];
});

describe('departments', () => {
  it('reads the department from the requisition, else its source', () => {
    expect(R.departmentOf({ requestingDepartment: 'FUEL' })).toBe('FUEL');
    expect(R.departmentOf({ category: 'ICT' })).toBe('ICT');
    expect(R.departmentOf({ jobId: 'j1' })).toBe('WORKSHOP');
    expect(R.departmentOf({ source: 'REORDER' })).toBe('STORES');
    expect(R.departmentOf({})).toBe('OTHER');
  });

  it('works out a person\'s department from their role, job title or department name', () => {
    expect(R.departmentForUser({ role: 'SHEQ_OFFICER' })).toBe('SHEQ');
    expect(R.departmentForUser({ role: 'TRANSPORT_MANAGER' })).toBe('FLEET');
    expect(R.departmentForUser({ role: 'FINANCE_OFFICER' })).toBe('FINANCE');
    expect(R.departmentForUser({ role: 'EMPLOYEE', jobTitle: 'Fuel attendant' })).toBe('FUEL');
    expect(R.departmentForUser({ role: 'EMPLOYEE' }, 'Human Resources')).toBe('HR');
    expect(R.departmentForUser({ role: 'EMPLOYEE' })).toBe('OTHER');
  });
});

describe('the five statuses of a request', () => {
  const t = (pr, ctx = {}) => R.requestTracker({ ...base, ...pr }, { now: NOW, ...ctx });

  it('waits for approval, naming who must approve', () => {
    const x = t({ status: 'SUBMITTED' }, { approval: { waitingFor: { label: 'Finance Manager', people: [{ name: 'Fatma' }] } } });
    expect(x.stage).toBe('APPROVAL');
    expect(x.approval).toMatchObject({ status: 'PENDING', label: 'Waiting for Finance Manager' });
    expect(x.next).toEqual({ action: 'Approve the request', who: 'APPROVER', people: ['Fatma'] });
    expect(x.procurement.status).toBe('WAITING');
  });

  it('asks for an officer once approved, then sourcing while quotes are collected', () => {
    expect(t({}).next).toEqual({ action: 'Assign a procurement officer', who: 'PROCUREMENT' });
    const x = t({ officerId: 'buyer' }, { rfqs: [{ number: 'RFQ-1', status: 'OPEN' }] });
    expect(x.procurement).toMatchObject({ status: 'SOURCING', label: 'Collecting quotes (RFQ-1)' });
    expect(x.next).toEqual({ action: 'Collect and compare quotes', who: 'OFFICER' });
    expect(x.stage).toBe('SOURCING');
  });

  it('tracks delivery against the expected date, and flags it late', () => {
    const onTime = t({ status: 'ORDERED' }, { orders: [po()] });
    expect(onTime.delivery).toMatchObject({ status: 'AWAITING', label: 'Expected 2026-12-20', late: false });
    const late = t({ status: 'ORDERED' }, { orders: [po({ expectedAt: '2026-12-10' })] });
    expect(late.delivery).toMatchObject({ status: 'AWAITING', late: true, tone: 'error' });
    expect(late.delayed).toBe(true);
    expect(late.next.action).toBe('Chase the late delivery');
    const part = t({ status: 'ORDERED' }, { orders: [po({ status: 'PARTIALLY_RECEIVED', lines: [{ quantity: 10, receivedQty: 4 }] })] });
    expect(part.delivery).toMatchObject({ status: 'PARTIAL', label: 'Part delivered (40%)' });
  });

  it('asks the department to confirm once delivered, and Finance to pay the bill', () => {
    const done = { status: 'ORDERED' };
    const orders = [po({ status: 'RECEIVED', lines: [{ quantity: 10, receivedQty: 10 }] })];
    const x = t(done, { orders, bills: [{ purchaseOrderRef: 'PO-1', amount: 1000, amountPaid: 0, status: 'APPROVED', dueDate: '2026-12-01' }] });
    expect(x.delivery.status).toBe('RECEIVED');
    expect(x.issuance.status).toBe('TO_CONFIRM');
    expect(x.payment).toMatchObject({ status: 'BILLED', label: 'Payment overdue', overdue: true });
    expect(x.next).toEqual({ action: 'Confirm receipt', who: 'REQUESTER' });
    expect(x.stage).toBe('HANDOVER');
    const closed = t({ ...done, receiptConfirmedAt: NOW }, { orders, bills: [{ purchaseOrderRef: 'PO-1', amount: 1000, amountPaid: 1000, status: 'PAID' }] });
    expect(closed.issuance.status).toBe('CONFIRMED');
    expect(closed.payment.status).toBe('PAID');
    expect(closed.stage).toBe('DONE');
    expect(closed.progressPct).toBe(100);
    expect(closed.next).toBeNull();
  });

  it('follows the store\'s issue for a shortage, and restocking needs no handover', () => {
    const orders = [po({ status: 'RECEIVED', lines: [{ quantity: 10, receivedQty: 10 }] })];
    expect(t({ status: 'ORDERED', materialRequisitionId: 'mr1' }, { orders, materialRequisition: { status: 'APPROVED' } }).next.action).toBe('Issue to the department');
    expect(t({ status: 'ORDERED', materialRequisitionId: 'mr1' }, { orders, materialRequisition: { status: 'ISSUED' } }).issuance.status).toBe('ISSUED');
    for (const replenishment of [{ source: 'REORDER' }, { requestingDepartment: 'STORES' }]) {
      const stock = t({ status: 'ORDERED', ...replenishment }, { orders });
      expect(stock.issuance.status).toBe('TO_STOCK');
      expect(stock.stage).toBe('DONE');
    }
    const service = t({ status: 'ORDERED', requestingDepartment: 'STORES', lines: [{ description: 'Calibration' }] }, { orders });
    expect(service.issuance.status).toBe('TO_CONFIRM');
  });

  it('shows an order as part paid when its first bill was paid in full', () => {
    const orders = [po({ status: 'RECEIVED', total: 1000, lines: [{ quantity: 10, receivedQty: 10 }] })];
    const bills = [{ purchaseOrderRef: 'PO-1', amount: 750, amountPaid: 750, status: 'PAID' }];
    const x = t({ status: 'ORDERED', requestingDepartment: 'STORES' }, { orders, bills });
    expect(x.payment.status).toBe('PART_PAID');
    expect(x.next).toEqual({ action: 'Record the supplier’s bill', who: 'FINANCE' });
  });

  it('shows goods rejected at inspection, with the replacement due', () => {
    const x = t({ status: 'ORDERED' }, { orders: [po({ lines: [{ quantity: 10, receivedQty: 6 }] })], rejected: [{ orderNumber: 'PO-1', rejectedQty: 4, returnStatus: 'TO_RETURN' }] });
    expect(x.delivery).toMatchObject({ status: 'PARTIAL', label: 'Part delivered (60%) · 4 rejected, replacement due' });
    const none = t({ status: 'ORDERED' }, { orders: [po()], rejected: [{ orderNumber: 'PO-1', rejectedQty: 10, returnStatus: 'TO_RETURN' }] });
    expect(none.delivery).toMatchObject({ status: 'AWAITING', label: 'Delivery rejected at inspection: 10 rejected, replacement due', tone: 'error' });
  });

  it('shows a supplier choice waiting for the second approval, and who has it', () => {
    const x = t({ officerId: 'buyer' }, { rfqs: [{ number: 'RFQ-1', status: 'PENDING_APPROVAL', waitingFor: { label: 'General Manager', people: [{ name: 'Gabriel' }] } }] });
    expect(x.approval).toMatchObject({ status: 'AWARD_PENDING', label: 'Supplier choice waiting for General Manager', tone: 'warning' });
    expect(x.procurement).toMatchObject({ status: 'AWARD_APPROVAL', label: 'Supplier chosen (RFQ-1); waiting for approval' });
    expect(x.next).toEqual({ action: 'Approve the supplier choice', who: 'APPROVER', people: ['Gabriel'] });
    expect(x.stage).toBe('SOURCING');
  });

  it('shows a bill still to come after delivery, and stops on rejection', () => {
    const x = t({ status: 'ORDERED' }, { orders: [po({ status: 'RECEIVED', lines: [{ quantity: 10, receivedQty: 10 }] })] });
    expect(x.payment.status).toBe('TO_BILL');
    const no = t({ status: 'REJECTED' });
    expect(no).toMatchObject({ stage: 'REJECTED', progressPct: 0, next: null });
  });
});

describe('acting on a request', () => {
  const buyer = { id: 'buyer', role: 'WORKSHOP_MANAGER' };
  const requester = { id: 'req', role: 'SHEQ_OFFICER' };

  it('keeps bills and advance requests with the company that placed each order', async () => {
    db.purchaseRequisition.findMany.mockResolvedValueOnce([
      { ...base, status: 'ORDERED' },
      { ...base, id: 'pr2', companyId: 'c2', status: 'ORDERED' },
    ]);
    db.purchaseOrder.findMany.mockResolvedValueOnce([
      po({ id: 'o1', requisitionId: 'pr1', total: 1000, lines: [] }),
      po({ id: 'o2', requisitionId: 'pr2', total: 1000, lines: [] }),
    ]);
    db.finSupplierBill.findMany.mockResolvedValueOnce([
      { companyId: 'c2', purchaseOrderRef: 'PO-1', amount: 1000, amountPaid: 1000, status: 'PAID' },
    ]);
    db.paymentRequest.findMany.mockResolvedValueOnce([
      { companyId: 'c1', purchaseOrderNumber: 'PO-1', totalAmount: 250, paidAmount: 0, status: 'SUBMITTED' },
    ]);
    const [first, second] = await R.requestQueue({}, buyer);
    expect(first.tracker.payment.status).toBe('ADVANCE_DUE');
    expect(second.tracker.payment.status).toBe('PAID');
    expect(db.finSupplierBill.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { OR: [
      { companyId: 'c1', purchaseOrderRef: { in: ['PO-1'] } },
      { companyId: 'c2', purchaseOrderRef: { in: ['PO-1'] } },
    ] } }));
    expect(db.paymentRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ OR: [
      { companyId: 'c1', purchaseOrderNumber: { in: ['PO-1'] } },
      { companyId: 'c2', purchaseOrderNumber: { in: ['PO-1'] } },
    ] }) }));
  });

  it('lets a buyer take a request and tells the requester', async () => {
    const out = await R.assignOfficer('pr1', {}, buyer);
    expect(db.state.updates[0]).toMatchObject({ officerId: 'buyer' });
    expect(db.state.events[0]).toMatchObject({ action: 'ASSIGNED', comment: 'Ben K' });
    expect(notes.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'req', title: 'PRQ-2026-00001: Ben K is handling it' }));
    expect(out.officerName).toBe('Ben K');
    await expect(R.assignOfficer('pr1', {}, requester)).rejects.toMatchObject({ statusCode: 403 });
    await expect(R.assignOfficer('pr1', { officerId: 'clerk' }, buyer)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('lets a Procurement Officer take a request but only the Procurement Manager assign it to someone else', async () => {
    const officer = { id: 'off', role: 'PROCUREMENT_OFFICER' };
    await expect(R.assignOfficer('pr1', { officerId: 'buyer' }, officer)).rejects.toMatchObject({ statusCode: 403 });
    db.user.findUnique.mockImplementation(async ({ where }) => ({ id: where.id, firstName: 'Olivia', lastName: 'P', role: where.id === 'off' ? 'PROCUREMENT_OFFICER' : 'PROCUREMENT_TRAINEE', isActive: true }));
    await R.assignOfficer('pr1', {}, officer);
    expect(db.state.updates.at(-1)).toMatchObject({ officerId: 'off' });
    // A trainee is never put in charge, nor takes a request.
    await expect(R.assignOfficer('pr1', { officerId: 'trainee' }, { id: 'pm', role: 'PROCUREMENT_MANAGER' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(R.assignOfficer('pr1', {}, { id: 'trainee', role: 'PROCUREMENT_TRAINEE' })).rejects.toMatchObject({ statusCode: 403 });
  });

  it('lets only the requester confirm receipt, once delivered, and closes the request', async () => {
    await expect(R.confirmReceipt('pr1', {}, requester)).rejects.toMatchObject({ statusCode: 409 }); // not delivered
    db.state.pr.status = 'ORDERED';
    db.purchaseOrder.findMany.mockResolvedValue([{ id: 'o1', requisitionId: 'pr1', number: 'PO-1', status: 'RECEIVED', total: 1000, currency: 'TZS', lines: [{ quantity: 10, receivedQty: 10 }] }]);
    await expect(R.confirmReceipt('pr1', {}, buyer)).rejects.toMatchObject({ statusCode: 409 }); // not the requester
    const out = await R.confirmReceipt('pr1', { note: 'All 10 pairs received' }, requester);
    expect(db.state.updates.at(-1)).toMatchObject({ receiptConfirmedById: 'req', receiptNote: 'All 10 pairs received', status: 'CLOSED' });
    expect(db.state.events.at(-1)).toMatchObject({ action: 'RECEIPT_CONFIRMED', toStatus: 'CLOSED' });
    expect(out.tracker.issuance.status).toBe('CONFIRMED');
  });

  it('keeps comments and documents on one timeline, and hides it from outsiders', async () => {
    await R.addRequestComment('pr1', { body: 'Size 42 please' }, requester);
    const out = await R.addRequestDocument('pr1', { buffer: Buffer.from('x'), originalname: 'proforma.pdf', mimetype: 'application/pdf', size: 1 }, { docType: 'PROFORMA' }, buyer);
    expect(out.timeline.map((x) => [x.kind, x.text])).toEqual([['COMMENT', 'Size 42 please'], ['DOCUMENT', 'Proforma invoice: proforma.pdf']]);
    expect(out.timeline[1].attachments[0]).toMatchObject({ name: 'proforma.pdf', url: '/files/proforma.pdf', docType: 'PROFORMA' });
    await expect(R.requestDetail('pr1', { id: 'stranger', role: 'DRIVER' })).rejects.toMatchObject({ statusCode: 404 });
  });

  it('shows the stock already in the store against each line', async () => {
    db.stockBalance.findMany.mockResolvedValue([{ itemId: 'boots', quantity: 6, reserved: 2 }, { itemId: 'boots', quantity: 3, reserved: 0 }]);
    const out = await R.requestDetail('pr1', requester);
    expect(out.lines[0]).toMatchObject({ description: 'Safety boots', inStock: 7 });
    expect(out.department).toBe('SHEQ');
    expect(out.departmentLabel).toBe('SHEQ');
  });
});

describe('late deliveries', () => {
  it('tells the requester and the officer about open orders past their date, once a week', async () => {
    db.purchaseOrder.findMany.mockResolvedValueOnce([{ id: 'o1', number: 'PO-1', supplierName: 'Parts Ltd', expectedAt: new Date('2026-12-10'), requisitionId: 'pr1' }]);
    db.purchaseRequisition.findMany.mockResolvedValueOnce([{ id: 'pr1', number: 'PRQ-2026-00001', requestedById: 'req', officerId: 'buyer' }]);
    const out = await R.runDeliveryDelaySweep({ now: NOW });
    expect(out).toEqual({ late: 1, told: 2 });
    expect(notes.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'req', title: 'PRQ-2026-00001: delivery is late', groupKey: 'po-late-o1' }));
  });
});

describe('a module’s own purchases', () => {
  it('finds requests by job card, and only those the person may see', async () => {
    db.purchaseRequisition.findMany.mockResolvedValueOnce([db.state.pr, { ...structuredClone(base), id: 'pr2', requestedById: 'other' }]);
    const out = await R.linkedRequests({ id: 'req', role: 'MECHANIC' }, { jobId: 'job1' });
    expect(db.purchaseRequisition.findMany.mock.calls[0][0].where).toEqual({ OR: [{ jobId: 'job1' }] });
    expect(out.map((r) => r.id)).toEqual(['pr1']);
    expect(out[0].tracker.stage).toBe('SOURCING');
    expect(await R.linkedRequests({ id: 'req' }, {})).toEqual([]);
  });

  it('shows a colleague in the company how it is going, without amounts or opening it', async () => {
    db.purchaseRequisition.findMany.mockResolvedValueOnce([{ ...structuredClone(base), id: 'pr2', requestedById: 'other' }]);
    const [row] = await R.linkedRequests({ id: 'sheq', role: 'SHEQ_OFFICER', companyId: 'c1' }, { sourceRecordType: 'SHEQ_REPORT', sourceRecordId: 'sr1' });
    expect(row).toMatchObject({ id: 'pr2', limited: true, estimatedTotal: null, justification: null });
    expect(row.lines[0].estUnitCost).toBeNull();
    expect(row.tracker.stage).toBe('SOURCING');
    db.purchaseRequisition.findMany.mockResolvedValueOnce([{ ...structuredClone(base), id: 'pr3', requestedById: 'other' }]);
    expect(await R.linkedRequests({ id: 'x', role: 'DRIVER', companyId: 'c9' }, { jobId: 'j1' })).toEqual([]);
  });
});
