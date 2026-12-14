import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Procurement on an in-memory database: a purchase requisition approved on
 * the shared purchase chain (each level by someone different, never the
 * requester; an emergency completed by an emergency approver), returned and
 * resubmitted; ordered within the approved amount; goods received into
 * Stores at the order price (topping up a waiting Stores requisition), a
 * service line posted against goods received; an order closed part-received;
 * the overdue-approval sweep; and the books.
 */
const P = vi.hoisted(() => ({}));
const db = vi.hoisted(() => ({ seq: 0, chain: null }));
vi.mock('../src/config/prisma.js', () => ({ default: P }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => null) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => null) }));
vi.mock('../src/utils/assetCode.js', () => ({ generateAssetCode: vi.fn(async ({ category }) => `GEN-${category?.abbr || 'AST'}-${String((db.assetSeq = (db.assetSeq || 0) + 1)).padStart(4, '0')}`) }));
vi.mock('../src/services/approvals/chain.service.js', async (importOriginal) => {
  const real = await importOriginal();
  const byRoles = (roles) => db.users.filter((u) => roles.includes(u.role));
  return {
    ...real,
    getChain: vi.fn(async () => db.chain),
    levelsFor: vi.fn(async (chain, companyId, amount) => {
      const band = chain.bands.find((b) => b.upTo === null || Number(amount) <= b.upTo) || chain.bands[chain.bands.length - 1];
      return { levels: band.levels, band, converted: Number(amount) };
    }),
    companyUsers: vi.fn(async (companyId, roles) => byRoles(roles || [])),
    levelPeople: vi.fn(async (level) => (level.userIds?.length ? db.users.filter((u) => level.userIds.includes(u.id)) : byRoles(level.roles || []))),
    emergencyPeople: vi.fn(async (chain) => byRoles(chain.emergency.roles)),
  };
});

const TABLES = {
  inventoryItem: 'items', storeWarehouse: 'warehouses', stockBalance: 'balances', stockMovement: 'movements',
  materialRequisition: 'reqs', materialRequisitionLine: 'reqLines', workshopJob: 'jobs', workshopPart: 'parts',
  purchaseRequisition: 'prs', purchaseRequisitionLine: 'prLines', purchaseOrder: 'pos', purchaseOrderLine: 'poLines',
  goodsReceipt: 'grns', goodsReceiptLine: 'grnLines', purchaseEvent: 'events', setting: 'settings', user: 'users', vendor: 'vendors',
  asset: 'assets', assetCategory: 'assetCategories', company: 'companies',
};
const CHILDREN = { reqs: ['lines', 'reqLines', 'requisitionId'], prs: ['lines', 'prLines', 'requisitionId'], pos: ['lines', 'poLines', 'orderId'], grns: ['lines', 'grnLines', 'receiptId'] };
const num = (v) => (v && typeof v === 'object' && 'toNumber' in v ? v.toNumber() : v);
function match(row, w = {}) {
  return Object.entries(w).every(([k, v]) => {
    if (v === undefined) return true;
    const val = row[k];
    if (v === null) return val == null;
    if (typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v && !v.in.includes(val)) return false;
      if ('notIn' in v && v.notIn.includes(val)) return false;
      if ('not' in v && (v.not === null ? val == null : val === v.not)) return false;
      if ('startsWith' in v && !String(val || '').startsWith(v.startsWith)) return false;
      return true;
    }
    return val === v;
  });
}
function install() {
  for (const [delegate, name] of Object.entries(TABLES)) {
    const kid = CHILDREN[name];
    const withKids = (r, include) => (!r ? null : include?.lines && kid ? { ...r, lines: db[kid[1]].filter((l) => l[kid[2]] === r.id).map((l) => ({ ...l })) } : { ...r });
    const key = (r) => (name === 'settings' ? r.key : r.id);
    P[delegate] = {
      findUnique: async ({ where, include }) => withKids(db[name].find((r) => key(r) === (where.id ?? where.key)), include),
      findFirst: async ({ where = {}, orderBy, include } = {}) => {
        const rows = db[name].filter((r) => match(r, where));
        const [[field, dir] = []] = Object.entries(orderBy || {});
        if (field) rows.sort((a, b) => (String(a[field]) < String(b[field]) ? -1 : 1) * (dir === 'desc' ? -1 : 1));
        return withKids(rows[0], include);
      },
      findMany: async ({ where = {}, include } = {}) => db[name].filter((r) => match(r, where)).map((r) => withKids(r, include)),
      count: async ({ where = {} } = {}) => db[name].filter((r) => match(r, where)).length,
      create: async ({ data, include }) => {
        const { lines, ...rest } = data;
        const row = { id: `${name}${(db.seq += 1)}`, createdAt: new Date(Date.now() + db.seq), ...rest };
        if (name === 'balances') Object.assign(row, { quantity: 0, reserved: 0, avgCost: 0, minLevel: null, ...rest });
        if (name === 'prs') Object.assign(row, { updatedAt: new Date(db.seq) });
        db[name].push(row);
        if (lines?.create && kid) lines.create.forEach((l) => db[kid[1]].push({ id: `${kid[1]}${(db.seq += 1)}`, reservedQty: 0, issuedQty: 0, returnedQty: 0, orderedQty: 0, receivedQty: 0, ...l, [kid[2]]: row.id }));
        return withKids(row, include);
      },
      update: async ({ where, data, include }) => {
        const row = db[name].find((r) => key(r) === (where.id ?? where.key));
        Object.entries(data).forEach(([k, v]) => { row[k] = num(v); });
        if (name === 'prs') row.updatedAt = new Date(db.seq += 1);
        return withKids(row, include);
      },
      updateMany: async ({ where, data }) => {
        const rows = db[name].filter((r) => match(r, where));
        rows.forEach((r) => { Object.assign(r, data); if (name === 'prs') r.updatedAt = new Date(db.seq += 1); });
        return { count: rows.length };
      },
      deleteMany: async ({ where }) => { db[name] = db[name].filter((r) => !match(r, where)); return { count: 0 }; },
      upsert: async ({ where, create, update }) => {
        const row = db[name].find((r) => key(r) === (where.id ?? where.key));
        if (row) { Object.assign(row, update); return row; }
        db[name].push({ ...create }); return create;
      },
    };
  }
  P.$transaction = async (fn) => fn(P);
}

const svc = await import('../src/services/procurement/procurement.service.js');
const { notify } = await import('../src/services/notification.service.js');
const { DEFAULT_PURCHASE_CHAIN } = await import('../src/services/approvals/chain.service.js');
const { receiptBillLegs, serviceLegs } = await import('../src/services/stores/accounting.js');
const { buildJournal } = await import('../src/services/finance/journal.service.js');

const keeper = { id: 'u-keeper', role: 'STORE_KEEPER', firstName: 'Kim' };
const wsm = { id: 'u-wsm', role: 'WORKSHOP_MANAGER', firstName: 'Wes' };
const dept = { id: 'u-dept', role: 'DEPARTMENT_MANAGER', firstName: 'Dee' };
const fin = { id: 'u-fin', role: 'FINANCE_MANAGER', firstName: 'Fay' };
const ceo = { id: 'u-ceo', role: 'GCEO', firstName: 'Cee' };
const raise = (over = {}) => svc.createPurchaseRequisition({
  companyId: 'c1', justification: 'Brake pads for the fleet service', warehouseId: 'wh-main',
  lines: [{ itemId: 'pad', quantity: 10, estUnitCost: 1000 }, { description: 'Brake drum skimming', quantity: 1, estUnitCost: 5000 }],
  ...over,
}, keeper);

beforeEach(() => {
  db.seq = 0;
  for (const name of Object.values(TABLES)) db[name] = [];
  db.chain = JSON.parse(JSON.stringify(DEFAULT_PURCHASE_CHAIN));
  db.users.push(keeper, wsm, dept, fin, ceo);
  db.warehouses.push({ id: 'wh-main', companyId: 'c1', code: 'MAIN', name: 'Main store', isActive: true, createdAt: new Date(0) });
  db.items.push({ id: 'pad', companyId: 'c1', sku: 'BP-1', name: 'Brake pad', category: 'SPARE_PART', unit: 'pcs', quantity: 0, reorderLevel: 4, unitCost: null });
  db.items.push({ id: 'oil', companyId: 'c1', sku: 'OIL', name: 'Engine oil', category: 'LUBRICANT', unit: 'L', quantity: 0, reorderLevel: 20, unitCost: null });
  install();
  notify.mockClear();
});

describe('rules', () => {
  it('maps item categories to purchase categories and checks the approved amount with a tolerance', () => {
    expect(svc.purchaseCategoryOf('TYRE')).toBe('TYRES');
    expect(svc.purchaseCategoryOf('SAFETY_ITEM')).toBe('PPE');
    expect(svc.purchaseCategoryOf('WEIRD')).toBe('OTHER');
    expect(svc.overApproved(1000, 1100, 10)).toBe(false);
    expect(svc.overApproved(1000, 1101, 10)).toBe(true);
    expect(svc.overApproved(1000, 1000.5, 0)).toBe(true);
  });
});

describe('purchase requisition approval', () => {
  it('snapshots the chain, passes each level by someone different, never the requester', async () => {
    const pr = await raise();
    expect(pr.number).toMatch(/^PRQ-\d{4}-00001$/);
    expect(pr.status).toBe('SUBMITTED');
    expect(pr.estimatedTotal).toBe(15000);
    expect(pr.category).toBe('OTHER'); // parts and a service together
    expect(pr.approvalChain.chain).toHaveLength(2);
    expect(notify.mock.calls.map((c) => c[0].userId).sort()).toEqual(['u-dept', 'u-wsm']);

    await expect(svc.approvePurchaseRequisition(pr.id, fin)).rejects.toThrow(/waiting for Workshop Manager or Department Manager/);
    await svc.approvePurchaseRequisition(pr.id, wsm);
    let st = (await svc.purchaseStates([await P.purchaseRequisition.findUnique({ where: { id: pr.id } })], wsm)).get(pr.id);
    expect(st.done).toBe(1);
    expect(st.waitingFor.label).toBe('Finance Manager');
    expect(st.canAct).toBe(false);
    const done = await svc.approvePurchaseRequisition(pr.id, fin, { note: 'Fine' });
    expect(done.status).toBe('APPROVED');
    expect(done.approvedAt).toBeTruthy();
    expect(db.events.map((e) => e.action)).toEqual(['SUBMIT', 'APPROVE_STEP', 'APPROVE_STEP', 'APPROVED']);
    // The requester hears, and so do the buyers (minus the last approver).
    expect(notify.mock.calls.some((c) => c[0].userId === 'u-keeper' && /approved/i.test(c[0].title))).toBe(true);
    await expect(svc.approvePurchaseRequisition(pr.id, fin)).rejects.toThrow(/not waiting/);
  });

  it('a requester at the level cannot approve their own purchase', async () => {
    const pr = await svc.createPurchaseRequisition({ companyId: 'c1', justification: 'New tyres needed', lines: [{ itemId: 'pad', quantity: 1, estUnitCost: 10 }] }, wsm);
    await expect(svc.approvePurchaseRequisition(pr.id, wsm)).rejects.toThrow(/requested yourself/);
    const st = (await svc.purchaseStates([await P.purchaseRequisition.findUnique({ where: { id: pr.id } })], wsm)).get(pr.id);
    expect(st.yourTurn).toBe(false);
  });

  it('an emergency approver completes an EMERGENCY requisition and the skipped levels are told', async () => {
    db.chain.emergency.roles = ['GCEO'];
    const pr = await raise({ urgency: 'EMERGENCY' });
    expect(notify.mock.calls.some((c) => c[0].userId === 'u-ceo' && /Emergency purchase/.test(c[0].title))).toBe(true);
    const done = await svc.approvePurchaseRequisition(pr.id, ceo);
    expect(done.status).toBe('APPROVED');
    expect(db.events.find((e) => e.action === 'APPROVE_EMERGENCY')).toBeTruthy();
    expect(notify.mock.calls.some((c) => c[0].userId === 'u-fin' && /for your review/.test(c[0].title))).toBe(true);
  });

  it('a NORMAL requisition approved by an emergency approver only passes one level', async () => {
    db.chain.emergency.roles = ['GCEO'];
    const pr = await raise();
    const after = await svc.approvePurchaseRequisition(pr.id, ceo);
    expect(after.status).toBe('SUBMITTED');
  });

  it('returned to the requester, fixed and resubmitted, it starts the levels again', async () => {
    const pr = await raise();
    await svc.approvePurchaseRequisition(pr.id, wsm);
    await expect(svc.returnPurchaseRequisition(pr.id, fin, {})).rejects.toThrow(/Say what needs to change/);
    const back = await svc.returnPurchaseRequisition(pr.id, fin, { reason: 'Get a second quote' });
    expect(back.status).toBe('RETURNED');
    await expect(svc.resubmitPurchaseRequisition(pr.id, wsm)).rejects.toThrow(/Only the requester/);
    const again = await svc.resubmitPurchaseRequisition(pr.id, keeper, { justification: 'Brake pads, two quotes attached' });
    expect(again.status).toBe('SUBMITTED');
    const st = (await svc.purchaseStates([again], wsm)).get(pr.id);
    expect(st.done).toBe(0);
    expect(st.yourTurn).toBe(true);
    const rejected = await svc.returnPurchaseRequisition(pr.id, wsm, { reject: true, reason: 'Not in budget' });
    expect(rejected.status).toBe('REJECTED');
  });

  it('the sweep escalates an approval waiting past the limit once', async () => {
    db.chain.emergency.roles = ['GCEO'];
    const pr = await raise();
    db.events[0].createdAt = new Date(Date.now() - 30 * 36e5);
    expect((await svc.runPurchaseSweep()).escalated).toBe(1);
    expect((await svc.runPurchaseSweep()).escalated).toBe(0);
    const row = db.prs.find((r) => r.id === pr.id);
    expect(row.approvalChain.escalatedSteps).toEqual([1]);
    expect(notify.mock.calls.some((c) => c[0].userId === 'u-ceo' && /Overdue approval/.test(c[0].title))).toBe(true);
  });
});

async function approved(over) {
  const pr = await raise(over);
  await svc.approvePurchaseRequisition(pr.id, wsm);
  return svc.approvePurchaseRequisition(pr.id, fin);
}

describe('purchase orders and goods received', () => {
  it('orders only approved lines, within the approved amount', async () => {
    const pending = await raise();
    await expect(svc.createPurchaseOrder({ requisitionId: pending.id, supplierName: 'Parts Ltd', lines: [] }, wsm)).rejects.toThrow(/waiting for approval/);
    const pr = await approved();
    const [pads, skim] = pr.lines;
    await expect(svc.createPurchaseOrder({ requisitionId: pr.id, supplierName: 'Parts Ltd', lines: [{ requisitionLineId: pads.id, quantity: 11 }] }, wsm)).rejects.toThrow(/Only 10 more/);
    // 10 pads at 1,300 + skimming at 5,000 = 18,000 > 15,000 + 10%.
    await expect(svc.createPurchaseOrder({ requisitionId: pr.id, supplierName: 'Parts Ltd', lines: [{ requisitionLineId: pads.id, quantity: 10, unitCost: 1300 }, { requisitionLineId: skim.id, quantity: 1 }] }, wsm)).rejects.toThrow(/more than 10% over/);
    const po = await svc.createPurchaseOrder({ requisitionId: pr.id, supplierName: 'Parts Ltd', lines: [{ requisitionLineId: pads.id, quantity: 6, unitCost: 1100 }] }, wsm);
    expect(po.number).toMatch(/^PO-\d{4}-00001$/);
    expect(po.total).toBe(6600);
    expect(po.warehouseId).toBe('wh-main');
    expect(db.prs.find((r) => r.id === pr.id).status).toBe('PARTIALLY_ORDERED');
    const po2 = await svc.createPurchaseOrder({ requisitionId: pr.id, supplierName: 'Drum Works', lines: [{ requisitionLineId: pads.id, quantity: 4, unitCost: 1000 }, { requisitionLineId: skim.id, quantity: 1, unitCost: 5500 }] }, wsm);
    expect(po2.lines.find((l) => !l.itemId).postingKey).toBe('COST:OTHER');
    expect(db.prs.find((r) => r.id === pr.id).status).toBe('ORDERED');
  });

  it('receives stock into Stores at the order price, tops up a waiting Stores requisition, and posts services against goods received', async () => {
    // A job card's Stores requisition waiting for 3 brake pads.
    db.reqs.push({ id: 'mr1', companyId: 'c1', number: 'MR-2026-00001', warehouseId: 'wh-main', status: 'APPROVED', approvedAt: new Date(0), requestedById: 'u-dept', purpose: 'JOB', jobId: null });
    db.reqLines.push({ id: 'mrl1', requisitionId: 'mr1', itemId: 'pad', quantity: 3, reservedQty: 0, issuedQty: 0, returnedQty: 0 });
    const pr = await approved();
    const po = await svc.createPurchaseOrder({ requisitionId: pr.id, supplierName: 'Parts Ltd', lines: pr.lines.map((l) => ({ requisitionLineId: l.id, quantity: l.quantity, ...(l.itemId ? {} : { postingKey: 'COST:WORKSHOP' }) })) }, wsm);
    const [padLine, skimLine] = [po.lines.find((l) => l.itemId), po.lines.find((l) => !l.itemId)];
    await expect(svc.receiveGoods(po.id, { lines: [{ orderLineId: padLine.id, quantity: 11 }] }, keeper)).rejects.toThrow(/Only 10 more/);
    const grn = await svc.receiveGoods(po.id, { supplierRef: 'DN-77', lines: [{ orderLineId: padLine.id, quantity: 4 }, { orderLineId: skimLine.id, quantity: 1 }] }, keeper);
    expect(grn.number).toMatch(/^GRN-\d{4}-00001$/);
    expect(grn.value).toBe(9000);
    const mv = db.movements.find((m) => m.kind === 'RECEIPT');
    expect(mv).toMatchObject({ receiptNo: grn.number, warehouseId: 'wh-main', qty: 4, unitCost: 1000, totalCost: 4000 });
    expect(db.balances.find((b) => b.itemId === 'pad')).toMatchObject({ quantity: 4, avgCost: 1000 });
    expect(grn.lines.find((l) => !l.itemId).postingKey).toBe('COST:WORKSHOP');
    expect(db.pos.find((o) => o.id === po.id).status).toBe('PARTIALLY_RECEIVED');
    expect(db.reqLines[0].reservedQty).toBe(3); // the waiting job got its pads
    expect(notify.mock.calls.some((c) => c[0].userId === 'u-fin' && /Supplier bill to record/.test(c[0].title))).toBe(true);

    // The rest never comes: closing the order gives the 6 back to the requisition.
    const closed = await svc.cancelPurchaseOrder(po.id, wsm, { reason: 'Supplier out of stock' });
    expect(closed.status).toBe('CLOSED');
    expect(db.prLines.find((l) => l.itemId === 'pad').orderedQty).toBe(4);
    expect(db.prs.find((r) => r.id === pr.id).status).toBe('PARTIALLY_ORDERED');
    await expect(svc.receiveGoods(po.id, { lines: [{ orderLineId: padLine.id, quantity: 1 }] }, keeper)).rejects.toThrow(/closed/);
  });

  it('inspects a delivery: only accepted goods go into stock; the rejected stay due and wait to go back', async () => {
    const pr = await approved();
    const po = await svc.createPurchaseOrder({ requisitionId: pr.id, supplierName: 'Parts Ltd', lines: pr.lines.map((l) => ({ requisitionLineId: l.id, quantity: l.quantity, ...(l.itemId ? {} : { postingKey: 'COST:WORKSHOP' }) })) }, wsm);
    const padLine = po.lines.find((l) => l.itemId);
    await expect(svc.receiveGoods(po.id, { lines: [{ orderLineId: padLine.id, quantity: 10, rejectedQty: 2 }] }, keeper)).rejects.toThrow(/say why it was rejected/);
    await expect(svc.receiveGoods(po.id, { lines: [{ orderLineId: padLine.id, quantity: 4, rejectedQty: 5, rejectReason: 'DAMAGED' }] }, keeper)).rejects.toThrow(/between 0 and what was delivered/);
    const grn = await svc.receiveGoods(po.id, { inspectionNotes: 'Two boxes crushed', lines: [{ orderLineId: padLine.id, quantity: 10, rejectedQty: 2, rejectReason: 'DAMAGED', rejectNote: 'crushed boxes' }] }, keeper);
    expect(grn).toMatchObject({ value: 8000, inspectionStatus: 'PARTIAL', inspectedById: 'u-keeper', inspectionNotes: 'Two boxes crushed' });
    expect(grn.lines[0]).toMatchObject({ quantity: 8, deliveredQty: 10, rejectedQty: 2, rejectReason: 'Damaged: crushed boxes', returnStatus: 'TO_RETURN' });
    expect(db.balances.find((b) => b.itemId === 'pad')).toMatchObject({ quantity: 8 });
    expect(db.poLines.find((l) => l.id === padLine.id).receivedQty).toBe(8); // 2 still due: the replacement
    expect(notify.mock.calls.some((c) => /goods rejected on/.test(c[0].title) && /Return to Parts Ltd: 2 .*Brake pad.*Damaged: crushed boxes/i.test(c[0].message))).toBe(true);
    // A delivery rejected in full changes nothing in stock and leaves the order as it was.
    const before = db.pos.find((o) => o.id === po.id).status;
    const all = await svc.receiveGoods(po.id, { lines: [{ orderLineId: padLine.id, quantity: 2, rejectedQty: 2, rejectReason: 'WRONG_ITEM' }] }, keeper);
    expect(all).toMatchObject({ value: 0, inspectionStatus: 'REJECTED' });
    expect(db.balances.find((b) => b.itemId === 'pad').quantity).toBe(8);
    expect(db.pos.find((o) => o.id === po.id).status).toBe(before);
    expect(db.events.some((e) => e.action === 'REJECTED_ON_DELIVERY')).toBe(true);
  });

  it('reserves stock bought for a department and raises its requisition for Stores to issue', async () => {
    const pr = await approved({ sourceModule: 'SHEQ', requestingDepartment: 'SHEQ', department: 'SHEQ' });
    const po = await svc.createPurchaseOrder({ requisitionId: pr.id, supplierName: 'Parts Ltd', lines: [{ requisitionLineId: pr.lines.find((l) => l.itemId).id, quantity: 10 }] }, wsm);
    await svc.receiveGoods(po.id, { lines: [{ orderLineId: po.lines[0].id, quantity: 6 }] }, keeper);
    const mr = db.reqs.find((r) => r.purpose === 'DEPARTMENT');
    expect(mr).toMatchObject({ status: 'APPROVED', department: 'SHEQ', requestedById: 'u-keeper', approvedById: 'u-keeper', warehouseId: 'wh-main' });
    expect(db.reqLines.find((l) => l.requisitionId === mr.id)).toMatchObject({ itemId: 'pad', quantity: 10, reservedQty: 6 });
    expect(db.prs.find((r) => r.id === pr.id).materialRequisitionId).toBe(mr.id);
    // The next delivery tops the same requisition up; no second one.
    await svc.receiveGoods(po.id, { lines: [{ orderLineId: po.lines[0].id, quantity: 4 }] }, keeper);
    expect(db.reqs.filter((r) => r.purpose === 'DEPARTMENT')).toHaveLength(1);
    expect(db.reqLines.find((l) => l.requisitionId === mr.id).reservedQty).toBe(10);
  });

  it('saves the printed order’s LPO validity and conditions, keeping the other settings', async () => {
    const admin = { id: 'u-admin', role: 'SUPER_ADMIN' };
    expect(await svc.procurementSettings('c1')).toMatchObject({ lpoValidDays: 30, poConditions: null, priceTolerancePct: 10 });
    await svc.saveProcurementSettings('c1', { priceTolerancePct: 5 }, admin);
    const saved = await svc.saveProcurementSettings('c1', { lpoValidDays: 14, poConditions: ['  Deliver to the main gate only. ', '', 'Quote this order number on the invoice.'] }, admin);
    expect(saved).toMatchObject({ priceTolerancePct: 5, lpoValidDays: 14, poConditions: ['Deliver to the main gate only.', 'Quote this order number on the invoice.'] });
    expect(await svc.procurementSettings('c1')).toMatchObject({ priceTolerancePct: 5, lpoValidDays: 14 });
    expect((await svc.saveProcurementSettings('c1', { poConditions: null }, admin)).poConditions).toBeNull(); // back to the standard wording
    await expect(svc.saveProcurementSettings('c1', { lpoValidDays: 0 }, admin)).rejects.toThrow(/1 to 365 days/);
    await expect(svc.saveProcurementSettings('c1', { lpoValidDays: 7.5 }, admin)).rejects.toThrow(/1 to 365 days/);
    await expect(svc.saveProcurementSettings('c1', { poConditions: Array.from({ length: 16 }, (_, i) => `Condition ${i}`) }, admin)).rejects.toThrow(/At most 15/);
  });

  it('cancels an order nothing was received on', async () => {
    const pr = await approved();
    const po = await svc.createPurchaseOrder({ requisitionId: pr.id, supplierName: 'Parts Ltd', lines: [{ requisitionLineId: pr.lines[0].id, quantity: 10 }] }, wsm);
    await expect(svc.cancelPurchaseOrder(po.id, wsm, {})).rejects.toThrow(/reason/);
    expect((await svc.cancelPurchaseOrder(po.id, wsm, { reason: 'Wrong supplier' })).status).toBe('CANCELLED');
    expect(db.prs.find((r) => r.id === pr.id).status).toBe('APPROVED');
  });

  it('prefills a requisition from a Stores requisition\'s shortages and refuses a second one for them', async () => {
    db.reqs.push({ id: 'mr1', companyId: 'c1', number: 'MR-2026-00001', warehouseId: 'wh-main', status: 'APPROVED', priority: 'URGENT', requestedById: 'u-dept' });
    db.reqLines.push({ id: 'mrl1', requisitionId: 'mr1', itemId: 'pad', quantity: 5, reservedQty: 2, issuedQty: 0, returnedQty: 0 });
    const pre = await svc.shortagePrefill('mr1');
    expect(pre.urgency).toBe('URGENT');
    expect(pre.lines).toEqual([expect.objectContaining({ itemId: 'pad', quantity: 3, materialLineId: 'mrl1' })]);
    const pr = await svc.createPurchaseRequisition(pre, keeper);
    expect(pr.source).toBe('STORES_SHORTAGE');
    expect(pr.category).toBe('PARTS');
    await expect(svc.createPurchaseRequisition(pre, keeper)).rejects.toThrow(/already on purchase requisition/);
  });
});

describe('books', () => {
  it('a GRN service line posts once against goods received, cleared by the supplier bill', () => {
    expect(serviceLegs({ totalCost: 5000, postingKey: 'COST:WORKSHOP' })).toEqual([{ key: 'COST:WORKSHOP', side: 'D', amount: 5000 }, { key: 'GOODS_RECEIVED_NOT_BILLED', side: 'C', amount: 5000 }]);
    const journal = buildJournal({
      stockMovements: [{ id: 'm1', kind: 'RECEIPT', qty: 4, totalCost: 4000, createdAt: new Date('2026-12-01'), item: { name: 'Brake pad' }, receiptNo: 'GRN-2026-00001' }],
      grnServiceLines: [{ id: 'g1', totalCost: 5000, postingKey: 'COST:WORKSHOP', receipt: { number: 'GRN-2026-00001', receivedAt: new Date('2026-12-01'), currency: 'TZS' }, orderLine: { description: 'Drum skimming' } }],
      bills: [{ id: 'b1', number: 'BILL-1', supplierName: 'Parts Ltd', billDate: new Date('2026-12-05'), currency: 'TZS', amount: 9000, debitLegs: receiptBillLegs(9000, 9000) }],
    });
    const sum = (key) => journal.filter((l) => l.key === key).reduce((s, l) => s + l.debit - l.credit, 0);
    expect(sum('GOODS_RECEIVED_NOT_BILLED')).toBe(0);
    expect(sum('STORES_INVENTORY')).toBe(4000);
    expect(sum('COST:WORKSHOP')).toBe(5000);
    expect(sum('AP')).toBe(-9000);
    expect(new Set(journal.map((l) => l.doc))).toEqual(new Set(['STOCK:m1', 'GRN_SERVICE:g1', 'BILL:b1']));
  });
});

describe('ICT purchasing (ICT ↔ Finance phase 1)', () => {
  const ictAdmin = { id: 'u-ict', role: 'ICT_ADMIN', firstName: 'Ida' };
  const ictTech = { id: 'u-tech', role: 'ICT_TECHNICIAN', firstName: 'Tom' };
  const gcfo = { id: 'u-gcfo', role: 'GCFO', firstName: 'Gia' };
  const raiseIct = (over = {}) => svc.createPurchaseRequisition({
    companyId: 'c1', category: 'ICT', justification: 'Laptops for the two new accountants',
    lines: [{ description: 'Laptop 14" i5 16GB', quantity: 2, estUnitCost: 1800000 }, { description: 'Microsoft 365 Business (1 year)', quantity: 2, estUnitCost: 300000 }],
    ...over,
  }, ictTech);
  beforeEach(async () => {
    db.users.push(ictAdmin, ictTech, gcfo);
    db.assetCategories.push({ id: 'cat-lap', name: 'Laptop', abbr: 'LAP' });
    db.companies.push({ id: 'c1', name: 'Test Co', shortName: 'TC' });
    db.vendors.push({ id: 'v-ict', name: 'Tech Supplies Ltd', companyId: 'c1' });
    const real = await vi.importActual('../src/services/approvals/chain.service.js');
    db.chain = JSON.parse(JSON.stringify(real.DEFAULT_ICT_PURCHASE_CHAIN));
  });
  const approvedIct = async () => {
    const pr = await raiseIct();
    await svc.approvePurchaseRequisition(pr.id, ictAdmin);
    return svc.approvePurchaseRequisition(pr.id, fin);
  };

  it('has its own default chain: ICT Admin then Finance, and the Group CFO above 5,000,000', async () => {
    const real = await vi.importActual('../src/services/approvals/chain.service.js');
    const { chain, source } = await real.chainWithSource('c1', { kind: 'purchase', department: 'ICT' });
    expect(source).toBe('default');
    expect(chain.bands.map((b) => [b.upTo, b.levels.map((l) => l.roles.join('/'))])).toEqual([
      [5000000, ['ICT_ADMIN', 'FINANCE_MANAGER']], [null, ['ICT_ADMIN', 'FINANCE_MANAGER', 'GCFO']],
    ]);
    expect(real.PURCHASE_CATEGORIES.ICT).toBe('ICT equipment & software');
    expect(real.LEVEL_ROLES.ICT_ADMIN).toBe('ICT Admin');
  });

  it('an ICT request is described line by line, not taken from the Workshop store list', async () => {
    await expect(raiseIct({ lines: [{ itemId: 'pad', quantity: 1, estUnitCost: 1 }] })).rejects.toThrow(/line by line/);
    const pr = await raiseIct();
    expect(pr).toMatchObject({ category: 'ICT', status: 'SUBMITTED', estimatedTotal: 4200000 });
  });

  it('ICT Admin then Finance approve; ICT Admins are asked to order, on the ICT purchasing page', async () => {
    const pr = await raiseIct();
    await expect(svc.approvePurchaseRequisition(pr.id, fin)).rejects.toThrow(/waiting for ICT Admin/);
    await svc.approvePurchaseRequisition(pr.id, ictAdmin);
    notify.mockClear();
    const done = await svc.approvePurchaseRequisition(pr.id, fin);
    expect(done.status).toBe('APPROVED');
    const orderNotice = notify.mock.calls.map((c) => c[0]).find((n) => /Raise a purchase order/.test(n.title));
    expect(orderNotice).toMatchObject({ userId: 'u-ict', link: '/ict/purchasing' });
    expect(notify.mock.calls.some((c) => /Raise a purchase order/.test(c[0].title) && c[0].userId === 'u-wsm')).toBe(false);
  });

  it('an order line goes to an ICT account; anything else falls back to IT equipment', async () => {
    const pr = await approvedIct();
    const [laptop, licence] = pr.lines;
    const po = await svc.createPurchaseOrder({ requisitionId: pr.id, vendorId: 'v-ict', lines: [
      { requisitionLineId: laptop.id, quantity: 2, unitCost: 1750000, postingKey: 'COST:WORKSHOP' },
      { requisitionLineId: licence.id, quantity: 2, unitCost: 300000, postingKey: 'IT_SOFTWARE_EXPENSE' },
    ] }, ictAdmin);
    expect(po.lines.map((l) => l.postingKey)).toEqual(['IT_EQUIPMENT', 'IT_SOFTWARE_EXPENSE']);
    expect(po.warehouseId).toBeNull();
  });

  it('receiving the laptops registers them as ICT assets; the licences post to software expense', async () => {
    const pr = await approvedIct();
    const [laptop, licence] = pr.lines;
    const po = await svc.createPurchaseOrder({ requisitionId: pr.id, vendorId: 'v-ict', lines: [
      { requisitionLineId: laptop.id, quantity: 2, unitCost: 1750000, postingKey: 'IT_EQUIPMENT' },
      { requisitionLineId: licence.id, quantity: 2, unitCost: 300000, postingKey: 'IT_SOFTWARE_EXPENSE' },
    ] }, ictAdmin);
    const [lapLine, licLine] = po.lines;
    await expect(svc.receiveGoods(po.id, { lines: [{ orderLineId: lapLine.id, quantity: 2, serialNumbers: ['SN-1', 'SN-1'] }] }, ictAdmin)).rejects.toThrow(/repeated/);
    await expect(svc.receiveGoods(po.id, { lines: [{ orderLineId: lapLine.id, quantity: 1, serialNumbers: ['SN-1', 'SN-2'] }] }, ictAdmin)).rejects.toThrow(/2 serial numbers for 1/);
    const grn = await svc.receiveGoods(po.id, { lines: [
      { orderLineId: lapLine.id, quantity: 2, serialNumbers: ['SN-1', 'SN-2'], assetCategoryId: 'cat-lap', assetType: 'LAPTOP' },
      { orderLineId: licLine.id, quantity: 2 },
    ] }, ictAdmin);
    expect(db.assets.map((a) => [a.assetCode, a.serialNumber, a.type, a.status, a.purchaseCost, a.vendorId, a.purchaseOrderId, a.categoryId])).toEqual([
      ['GEN-LAP-0001', 'SN-1', 'LAPTOP', 'IN_STOCK', 1750000, 'v-ict', po.id, 'cat-lap'],
      ['GEN-LAP-0002', 'SN-2', 'LAPTOP', 'IN_STOCK', 1750000, 'v-ict', po.id, 'cat-lap'],
    ]);
    expect(db.assets[0].goodsReceiptLineId).toBe(db.grnLines.find((l) => l.orderLineId === lapLine.id).id);
    expect(db.assets[0].history.create.details).toMatch(new RegExp(`Received on ${grn.number}`));
    // The books: hardware capitalised, licences expensed, both owed to the supplier until billed.
    const legs = db.grnLines.flatMap((l) => serviceLegs(l));
    expect(legs.filter((l) => l.side === 'D').map((l) => [l.key, l.amount])).toEqual([['IT_EQUIPMENT', 3500000], ['IT_SOFTWARE_EXPENSE', 600000]]);
    expect(notify.mock.calls.some((c) => /2 assets registered/.test(c[0].title) && c[0].link === '/assets')).toBe(true);
    // A serial already on the register is refused.
    const pr2 = await approvedIct();
    const po2 = await svc.createPurchaseOrder({ requisitionId: pr2.id, vendorId: 'v-ict', lines: [{ requisitionLineId: pr2.lines[0].id, quantity: 1, unitCost: 1750000, postingKey: 'IT_EQUIPMENT' }] }, ictAdmin);
    await expect(svc.receiveGoods(po2.id, { lines: [{ orderLineId: po2.lines[0].id, quantity: 1, serialNumbers: ['SN-2'] }] }, ictAdmin)).rejects.toThrow(/SN-2 is already registered/);
  });

  it('equipment comes in whole units', () => {
    expect(() => svc.hardwareAssets({ description: 'Laptop' }, 1.5, {})).toThrow(/whole units/);
    expect(svc.hardwareAssets({ description: 'Laptop' }, 2, { serialNumbers: ['A'] }).map((a) => a.serialNumber)).toEqual(['A', null]);
  });
});
