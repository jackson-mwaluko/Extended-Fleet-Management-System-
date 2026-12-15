import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Stores on an in-memory database: stock received at a cost and re-averaged,
 * a job card's requisition approved (reserving what the store has, the rest
 * short), topped up when stock arrives, issued onto the job card at the
 * average cost and returned; transfers, adjustments, a stocktake; then the
 * books (each movement once, the supplier's bill against goods received) and
 * the stock picture (value, low and slow-moving stock).
 */
const db = vi.hoisted(() => ({ seq: 0 }));
vi.mock('../src/config/prisma.js', () => ({ default: {} }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => null) }));

const TABLES = {
  inventoryItem: 'items', storeWarehouse: 'warehouses', stockBalance: 'balances', stockMovement: 'movements',
  materialRequisition: 'reqs', materialRequisitionLine: 'reqLines', workshopJob: 'jobs', workshopPart: 'parts',
  stockCount: 'counts', stockCountLine: 'countLines', employee: 'employees', driverProfile: 'drivers', ppeIssue: 'ppeIssues',
};
const CHILDREN = { reqs: ['lines', 'reqLines', 'requisitionId'], counts: ['lines', 'countLines', 'countId'] };
const num = (v) => (v && typeof v === 'object' && 'toNumber' in v ? v.toNumber() : v);
function match(row, w = {}) {
  return Object.entries(w).every(([k, v]) => {
    if (v === undefined) return true;
    if (k === 'OR') return v.some((x) => match(row, x));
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
function makeTx() {
  const tx = { setting: { findUnique: async ({ where }) => db.settings.get(where.key) || null } };
  for (const [delegate, name] of Object.entries(TABLES)) {
    const withKids = (r, include) => {
      if (!r) return null;
      const kid = CHILDREN[name];
      return include?.lines && kid ? { ...r, lines: db[kid[1]].filter((l) => l[kid[2]] === r.id) } : { ...r };
    };
    tx[delegate] = {
      findUnique: async ({ where, include }) => withKids(db[name].find((r) => r.id === where.id), include),
      findFirst: async ({ where = {}, orderBy, include } = {}) => {
        const rows = db[name].filter((r) => match(r, where));
        const [[field, dir] = []] = Object.entries(orderBy || {});
        if (field) rows.sort((a, b) => (String(a[field]) < String(b[field]) ? -1 : 1) * (dir === 'desc' ? -1 : 1));
        return withKids(rows[0], include);
      },
      findMany: async ({ where = {}, include } = {}) => db[name].filter((r) => match(r, where)).map((r) => withKids(r, include)),
      create: async ({ data, include }) => {
        const kid = CHILDREN[name];
        const { lines, ...rest } = data;
        const row = { id: `${name}${(db.seq += 1)}`, createdAt: new Date(Date.now() + db.seq), ...rest };
        if (name === 'balances') Object.assign(row, { quantity: 0, reserved: 0, avgCost: 0, minLevel: null, ...rest });
        if (name === 'warehouses') Object.assign(row, { isActive: true, ...rest });
        if (name === 'balances' && db.balances.some((b) => b.warehouseId === row.warehouseId && b.itemId === row.itemId)) { const e = new Error('dup'); e.code = 'P2002'; throw e; }
        db[name].push(row);
        if (lines?.create && kid) lines.create.forEach((l) => db[kid[1]].push({ id: `${kid[1]}${(db.seq += 1)}`, reservedQty: 0, issuedQty: 0, returnedQty: 0, countedQty: null, ...l, [kid[2]]: row.id }));
        return withKids(row, include);
      },
      update: async ({ where, data }) => { const row = db[name].find((r) => r.id === where.id); Object.entries(data).forEach(([k, v]) => { row[k] = num(v); }); return { ...row }; },
      updateMany: async ({ where, data }) => { const rows = db[name].filter((r) => match(r, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
    };
  }
  return tx;
}

const { receiveStock, issueStock, transferStock, adjustStock, averageCost, available, ensureOpening, nextStoresNumber } = await import('../src/services/stores/stock.service.js');
const req = await import('../src/services/stores/requisitions.service.js');
const { openCount, saveCount, postCount, stockPicture, reorderDue, reorderFingerprint } = await import('../src/services/stores/stores.service.js');
const { stockLegs, receiptBillLegs } = await import('../src/services/stores/accounting.js');
const { buildJournal } = await import('../src/services/finance/journal.service.js');

const keeper = { id: 'u-keeper', role: 'WORKSHOP_MANAGER' };
const mechanic = { id: 'u-mech', role: 'DEPARTMENT_MANAGER' };
const manager = { id: 'u-mgr', role: 'WORKSHOP_MANAGER' };
let tx;
const bal = (itemId, warehouseId = 'wh-main') => db.balances.find((b) => b.itemId === itemId && b.warehouseId === warehouseId);

beforeEach(() => {
  db.seq = 0;
  db.settings = new Map();
  for (const name of Object.values(TABLES)) db[name] = [];
  db.warehouses.push({ id: 'wh-main', companyId: 'c1', code: 'MAIN', name: 'Main store', isActive: true, createdAt: new Date(0) });
  db.warehouses.push({ id: 'wh-site', companyId: 'c1', code: 'SITE', name: 'Site store', isActive: true, createdAt: new Date(1) });
  db.items.push({ id: 'pad', companyId: 'c1', sku: 'BP-1', name: 'Brake pad', category: 'SPARE_PART', unit: 'pcs', quantity: 0, reorderLevel: 4, unitCost: null });
  db.items.push({ id: 'oil', companyId: 'c1', sku: 'OIL-15', name: 'Engine oil 15W40', category: 'LUBRICANT', unit: 'L', quantity: 0, reorderLevel: 20, unitCost: null });
  db.items.push({ id: 'old', companyId: 'c1', sku: 'FLT', name: 'Fuel filter', category: 'SPARE_PART', unit: 'pcs', quantity: 6, reorderLevel: 2, unitCost: 12000 });
  db.jobs.push({ id: 'job1', companyId: 'c1', jobNumber: 'WJ-00001', vehicleId: 'v1', sourceTripId: 't1', status: 'UNDER_REPAIR', labourCost: 50000, partsCost: 0, totalCost: 50000 });
  db.employees.push({ id: 'e1', companyId: 'c1', firstName: 'Asha', lastName: 'M' });
  db.items.push({ id: 'boots', companyId: 'c1', sku: 'PPE-B', name: 'Safety boots size 42', category: 'PPE', unit: 'pair', quantity: 0, reorderLevel: 2, unitCost: null });
  tx = makeTx();
});

describe('stock and average cost', () => {
  it('re-averages the cost as stock arrives and keeps the item total in step', async () => {
    expect(averageCost(10, 100, 10, 200)).toBe(150);
    expect(averageCost(0, 999, 5, 80)).toBe(80);
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'pad', quantity: 10, unitCost: 100 }], actor: keeper, supplierName: 'Parts Ltd', receiptNo: 'SR-2026-00001' });
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'pad', quantity: 10, unitCost: 200 }], actor: keeper, supplierName: 'Parts Ltd', receiptNo: 'SR-2026-00002' });
    expect(bal('pad')).toMatchObject({ quantity: 20, avgCost: 150 });
    expect(db.items.find((i) => i.id === 'pad')).toMatchObject({ quantity: 20, unitCost: 150 });
    expect(db.movements.map((m) => [m.kind, m.qty, m.totalCost, m.receiptNo])).toEqual([['RECEIPT', 10, 1000, 'SR-2026-00001'], ['RECEIPT', 10, 2000, 'SR-2026-00002']]);
    // Litres are not whole units.
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'oil', quantity: 12.5, unitCost: 9000 }], actor: keeper, supplierName: 'Lubes', receiptNo: 'SR-2026-00003' });
    expect(bal('oil').quantity).toBe(12.5);
    expect(db.items.find((i) => i.id === 'oil').quantity).toBe(12);
  });

  it('a receipt needs a supplier, and nothing can go out that is not there', async () => {
    await expect(receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'pad', quantity: 1, unitCost: 1 }], actor: keeper })).rejects.toThrow(/supplier/);
    await expect(issueStock(tx, { companyId: 'c1', warehouseId: 'wh-main', itemId: 'pad', quantity: 1, actor: keeper })).rejects.toThrow(/Not enough Brake pad/);
  });

  it('stock held before Stores becomes an opening balance the first time it is touched', async () => {
    await ensureOpening(tx, db.items.find((i) => i.id === 'old'), 'c1', keeper);
    expect(bal('old')).toMatchObject({ quantity: 6, avgCost: 12000 });
    expect(db.movements[0]).toMatchObject({ kind: 'OPENING', qty: 6, totalCost: 72000 });
    await ensureOpening(tx, db.items.find((i) => i.id === 'old'), 'c1', keeper);
    expect(db.movements).toHaveLength(1);
  });

  it('transfers at the sending store\'s cost and adjusts with a reason, never below what is reserved', async () => {
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'pad', quantity: 10, unitCost: 100 }], actor: keeper, supplierName: 'Parts Ltd', receiptNo: 'SR-1' });
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-site', lines: [{ itemId: 'pad', quantity: 2, unitCost: 160 }], actor: keeper, supplierName: 'Parts Ltd', receiptNo: 'SR-2' });
    await transferStock(tx, { companyId: 'c1', fromWarehouseId: 'wh-main', toWarehouseId: 'wh-site', itemId: 'pad', quantity: 2, actor: keeper });
    expect(bal('pad', 'wh-main').quantity).toBe(8);
    expect(bal('pad', 'wh-site')).toMatchObject({ quantity: 4, avgCost: 130 });
    expect(db.items.find((i) => i.id === 'pad').quantity).toBe(12);
    await expect(adjustStock(tx, { companyId: 'c1', warehouseId: 'wh-main', itemId: 'pad', newQuantity: 7, actor: keeper })).rejects.toThrow(/reason/);
    const m = await adjustStock(tx, { companyId: 'c1', warehouseId: 'wh-main', itemId: 'pad', newQuantity: 7, actor: keeper, reason: 'Damaged in store' });
    expect(m).toMatchObject({ kind: 'ADJUSTMENT', qty: -1, totalCost: -100 });
    bal('pad', 'wh-main').reserved = 5;
    await expect(adjustStock(tx, { companyId: 'c1', warehouseId: 'wh-main', itemId: 'pad', newQuantity: 4, actor: keeper, reason: 'Count' })).rejects.toThrow(/reserved/);
  });
});

describe('PPE requisitions (phase 4)', () => {
  it('needs a recipient, lets the SHEQ Manager approve, and records the issue in the PPE register', async () => {
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'boots', quantity: 5, unitCost: 30000 }], actor: keeper, supplierName: 'Safety Ltd', receiptNo: 'SR-9' });
    const sheq = { id: 'u-sheq', role: 'SHEQ_OFFICER' };
    await expect(req.createRequisition(tx, { companyId: 'c1', purpose: 'PPE', lines: [{ itemId: 'boots', quantity: 1 }] }, sheq)).rejects.toThrow(/who receives/);
    await expect(req.createRequisition(tx, { companyId: 'c1', purpose: 'PPE', recipientEmployeeId: 'nobody', lines: [{ itemId: 'boots', quantity: 1 }] }, sheq)).rejects.toThrow(/Employee not found/);
    const r = await req.createRequisition(tx, { companyId: 'c1', purpose: 'PPE', recipientEmployeeId: 'e1', lines: [{ itemId: 'boots', quantity: 1 }] }, sheq);
    expect(r).toMatchObject({ purpose: 'PPE', department: 'SHEQ', recipientEmployeeId: 'e1' });
    await req.approveRequisition(tx, r.id, { id: 'u-sm', role: 'SHEQ_MANAGER' });
    const out = await req.issueRequisition(tx, r.id, keeper);
    expect(out.issued[0]).toMatchObject({ name: 'Safety boots size 42', quantity: 1, totalCost: 30000 });
    expect(db.movements.find((m) => m.kind === 'ISSUE').postingKey).toBe('PPE_EXPENSE');
    expect(db.ppeIssues).toEqual([expect.objectContaining({ companyId: 'c1', employeeId: 'e1', ppeType: 'SAFETY_BOOTS', quantity: 1, issuedById: 'u-keeper', issuedFor: `${r.number} · Safety boots size 42` })]);
  });

  it('a SHEQ Manager cannot approve an ordinary job requisition', async () => {
    const r = await req.createRequisition(tx, { companyId: 'c1', purpose: 'JOB', jobId: 'job1', lines: [{ itemId: 'pad', quantity: 1 }] }, mechanic);
    await expect(req.approveRequisition(tx, r.id, { id: 'u-sm', role: 'SHEQ_MANAGER' })).rejects.toThrow(/Workshop or Department Manager/);
    expect(req.ppeTypeOf('Hi-vis reflective vest')).toBe('REFLECTIVE_VEST');
    expect(req.ppeTypeOf('Nitrile gloves')).toBe('GLOVES');
    expect(req.ppeTypeOf('First aid kit')).toBe('OTHER');
  });
});

describe('requisitions', () => {
  it('pins the approval order and only reserves stock after the last level', async () => {
    const key = 'company.c1.approvalChain.workshopParts';
    db.settings.set(key, { value: JSON.stringify([{ roles: [manager.role], userIds: [manager.id] }, { roles: [keeper.role], userIds: [keeper.id] }]) });
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', actor: keeper, supplierName: 'Parts Ltd', lines: [{ itemId: 'pad', quantity: 3, unitCost: 100 }] });
    const requisition = await req.createRequisition(tx, { companyId: 'c1', jobId: 'job1', lines: [{ itemId: 'pad', quantity: 2 }] }, mechanic);
    db.settings.delete(key);
    await expect(req.approveRequisition(tx, requisition.id, keeper)).rejects.toThrow(/current level/);
    await expect(req.issueRequisition(tx, requisition.id, keeper)).rejects.toThrow(/before issuing/);
    const intermediate = await req.approveRequisition(tx, requisition.id, manager);
    expect(intermediate.status).toBe('SUBMITTED');
    expect(bal('pad').reserved).toBe(0);
    await expect(req.approveRequisition(tx, requisition.id, manager)).rejects.toThrow(/current level/);
    expect((await req.approveRequisition(tx, requisition.id, keeper)).status).toBe('APPROVED');
    expect(bal('pad').reserved).toBe(2);
  });
  async function raise() {
    return req.createRequisition(tx, { companyId: 'c1', warehouseId: 'wh-main', jobId: 'job1', lines: [{ itemId: 'pad', quantity: 4 }, { itemId: 'oil', quantity: 10 }] }, mechanic);
  }

  it('takes the truck and trip from the job card and refuses doubles', async () => {
    const r = await raise();
    expect(r).toMatchObject({ purpose: 'JOB', vehicleId: 'v1', tripId: 't1', status: 'SUBMITTED', number: `MR-${new Date().getUTCFullYear()}-00001` });
    await expect(req.createRequisition(tx, { companyId: 'c1', jobId: 'job1', lines: [{ itemId: 'pad', quantity: 1 }, { itemId: 'pad', quantity: 2 }] }, mechanic)).rejects.toThrow(/only once/);
    db.jobs[0].status = 'RELEASED';
    await expect(raise()).rejects.toThrow(/released/);
  });

  it('approval reserves what is free; the rest is short until stock arrives', async () => {
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'pad', quantity: 10, unitCost: 100 }], actor: keeper, supplierName: 'Parts Ltd', receiptNo: 'SR-1' });
    const r = await raise();
    await expect(req.approveRequisition(tx, r.id, mechanic)).rejects.toThrow(/own requisition/);
    await expect(req.approveRequisition(tx, r.id, { id: 'x', role: 'TRANSPORT_MANAGER' })).rejects.toThrow(/Workshop or Department Manager/);
    const ok = await req.approveRequisition(tx, r.id, manager);
    const [pad, oil] = ok.lines;
    expect(req.lineState(pad)).toMatchObject({ reserved: 4, short: 0 });
    expect(req.lineState(oil)).toMatchObject({ reserved: 0, short: 10 });
    expect(available(bal('pad'))).toBe(6);
    // Oil arrives: it is reserved for the waiting requisition.
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'oil', quantity: 25, unitCost: 8000 }], actor: keeper, supplierName: 'Lubes', receiptNo: 'SR-2' });
    const topped = await req.topUpWaiting(tx, { companyId: 'c1', warehouseId: 'wh-main', itemIds: ['oil'] });
    expect(topped.map((x) => x.id)).toEqual([r.id]);
    expect(db.reqLines.find((l) => l.itemId === 'oil').reservedQty).toBe(10);
    expect(bal('oil')).toMatchObject({ quantity: 25, reserved: 10 });
  });

  it('issues onto the job card at average cost, returns at the same cost, and closes', async () => {
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'pad', quantity: 10, unitCost: 100 }, { itemId: 'oil', quantity: 6, unitCost: 8000 }], actor: keeper, supplierName: 'Parts Ltd', receiptNo: 'SR-1' });
    const r = await raise();
    await expect(req.issueRequisition(tx, r.id, keeper)).rejects.toThrow(/Approve/);
    await req.approveRequisition(tx, r.id, manager);
    const pad = r.lines.find((line) => line.itemId === 'pad');
    await expect(req.issueRequisition(tx, r.id, keeper, { lines: [{ lineId: pad.id, quantity: 3 }, { lineId: pad.id, quantity: 2 }] })).rejects.toThrow(/line once/);
    expect(bal('pad')).toMatchObject({ quantity: 10, reserved: 4 });
    const out = await req.issueRequisition(tx, r.id, keeper);
    expect(out.issued.map((i) => [i.name, i.quantity, i.totalCost])).toEqual([['Brake pad', 4, 400], ['Engine oil 15W40', 6, 48000]]);
    expect(out.requisition.status).toBe('PARTIALLY_ISSUED'); // 4 L of oil still short
    expect(db.parts.map((p) => [p.name, p.quantity, p.totalCost, p.issuedFromStock])).toEqual([['Brake pad', 4, 400, true], ['Engine oil 15W40', 6, 48000, true]]);
    expect(db.jobs[0]).toMatchObject({ partsCost: 48400, totalCost: 98400 });
    const issue = db.movements.find((m) => m.kind === 'ISSUE' && m.itemId === 'pad');
    expect(issue).toMatchObject({ qty: -4, unitCost: 100, totalCost: -400, postingKey: 'MAINTENANCE_PARTS_EXPENSE', jobId: 'job1', vehicleId: 'v1', tripId: 't1', requisitionId: r.id });
    expect(db.movements.find((m) => m.kind === 'ISSUE' && m.itemId === 'oil').postingKey).toBe('LUBRICANT_EXPENSE');
    expect(bal('pad')).toMatchObject({ quantity: 6, reserved: 0 });

    const padLine = db.reqLines.find((l) => l.itemId === 'pad');
    await expect(req.returnRequisition(tx, r.id, keeper, { lineId: padLine.id, quantity: 5 })).rejects.toThrow(/Up to 4/);
    await req.returnRequisition(tx, r.id, keeper, { lineId: padLine.id, quantity: 1, reason: 'Not needed' });
    expect(db.movements.at(-1)).toMatchObject({ kind: 'RETURN', qty: 1, unitCost: 100, postingKey: 'MAINTENANCE_PARTS_EXPENSE' });
    expect(db.parts.at(-1)).toMatchObject({ name: 'Returned to stores: Brake pad', quantity: -1, totalCost: -100 });
    expect(db.jobs[0].partsCost).toBe(48300);

    const closed = await req.closeRequisition(tx, r.id, mechanic, { reason: 'Oil bought outside' });
    expect(closed.status).toBe('ISSUED');
  });

  it('a requisition with nothing issued is cancelled on close and its reservation given back', async () => {
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'pad', quantity: 10, unitCost: 100 }], actor: keeper, supplierName: 'Parts Ltd', receiptNo: 'SR-1' });
    const r = await raise();
    await req.approveRequisition(tx, r.id, manager);
    expect(bal('pad').reserved).toBe(4);
    const closed = await req.closeRequisition(tx, r.id, mechanic);
    expect(closed.status).toBe('CANCELLED');
    expect(bal('pad').reserved).toBe(0);
    await expect(req.closeRequisition(tx, r.id, mechanic)).rejects.toThrow(/already closed/);
  });
});

describe('stocktake', () => {
  it('posts each counted difference as a stocktake adjustment, by someone else', async () => {
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'wh-main', lines: [{ itemId: 'pad', quantity: 10, unitCost: 100 }, { itemId: 'oil', quantity: 20, unitCost: 8000 }], actor: keeper, supplierName: 'Parts Ltd', receiptNo: 'SR-1' });
    const c = await openCount(tx, { companyId: 'c1', warehouseId: 'wh-main' }, keeper);
    await expect(openCount(tx, { companyId: 'c1', warehouseId: 'wh-main' }, keeper)).rejects.toThrow(/still open/);
    const padLine = c.lines.find((l) => l.itemId === 'pad');
    const oilLine = c.lines.find((l) => l.itemId === 'oil');
    await saveCount(tx, c.id, [{ lineId: padLine.id, countedQty: 8 }, { lineId: oilLine.id, countedQty: 20.5 }]);
    await expect(postCount(tx, c.id, keeper)).rejects.toThrow(/other than/);
    const { variances } = await postCount(tx, c.id, { id: 'u-fin', role: 'FINANCE_MANAGER' });
    expect(variances.map((v) => [v.itemId, v.diff, v.value])).toEqual([['pad', -2, -200], ['oil', 0.5, 4000]]);
    expect(bal('pad').quantity).toBe(8);
    expect(bal('oil').quantity).toBe(20.5);
    expect(db.movements.filter((m) => m.kind === 'STOCKTAKE').map((m) => [m.qty, m.totalCost, m.countId])).toEqual([[-2, -200, c.id], [0.5, 4000, c.id]]);
    await expect(postCount(tx, c.id, { id: 'u-fin', role: 'FINANCE_MANAGER' })).rejects.toThrow(/already closed/);
  });
});

describe('books', () => {
  it('posts each movement once and clears goods received with the supplier bill', () => {
    expect(stockLegs({ kind: 'RECEIPT', qty: 10, totalCost: 1000 })).toEqual([{ key: 'STORES_INVENTORY', side: 'D', amount: 1000 }, { key: 'GOODS_RECEIVED_NOT_BILLED', side: 'C', amount: 1000 }]);
    expect(stockLegs({ kind: 'TRANSFER', qty: -2, totalCost: -200 })).toEqual([]);
    expect(stockLegs({ kind: 'STOCKTAKE', qty: -2, totalCost: -200 })[0]).toEqual({ key: 'STOCK_ADJUSTMENT', side: 'D', amount: 200 });
    const journal = buildJournal({
      stockMovements: [
        { id: 'm1', kind: 'RECEIPT', qty: 10, totalCost: 1000, createdAt: new Date('2026-12-01'), item: { name: 'Brake pad' }, receiptNo: 'SR-1' },
        { id: 'm2', kind: 'ISSUE', qty: -4, totalCost: -400, postingKey: 'MAINTENANCE_PARTS_EXPENSE', createdAt: new Date('2026-12-02'), item: { name: 'Brake pad' }, reference: 'MR-1' },
        { id: 'm3', kind: 'RETURN', qty: 1, totalCost: 100, postingKey: 'MAINTENANCE_PARTS_EXPENSE', createdAt: new Date('2026-12-03'), item: { name: 'Brake pad' } },
      ],
      // The supplier billed 1,050 for goods received at 1,000.
      bills: [{ id: 'b1', number: 'BILL-1', supplierName: 'Parts Ltd', billDate: new Date('2026-12-05'), currency: 'TZS', amount: 1050, debitLegs: receiptBillLegs(1050, 1000) }],
    });
    const sum = (key) => journal.filter((l) => l.key === key).reduce((s, l) => s + l.debit - l.credit, 0);
    expect(sum('STORES_INVENTORY')).toBe(700);
    expect(sum('MAINTENANCE_PARTS_EXPENSE')).toBe(300);
    expect(sum('GOODS_RECEIVED_NOT_BILLED')).toBe(0);
    expect(sum('STOCK_ADJUSTMENT')).toBe(50);
    expect(sum('AP')).toBe(-1050);
    expect(journal.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
    expect(new Set(journal.map((l) => l.doc))).toEqual(new Set(['STOCK:m1', 'STOCK:m2', 'STOCK:m3', 'BILL:b1']));
    // Billed for less than received: the difference is a credit.
    expect(receiptBillLegs(900, 1000)).toEqual([{ key: 'GOODS_RECEIVED_NOT_BILLED', amount: 1000 }, { key: 'STOCK_ADJUSTMENT', amount: -100 }]);
  });
});

describe('stock picture and reorder alert', () => {
  it('values stock, flags low and slow-moving items, and repeats the alert only when it changes or a week passes', () => {
    const now = new Date('2026-12-13T08:00:00Z');
    const items = [{ id: 'pad', sku: 'BP', name: 'Brake pad', unit: 'pcs', category: 'SPARE_PART', reorderLevel: 4 }, { id: 'oil', sku: 'OIL', name: 'Oil', unit: 'L', category: 'LUBRICANT', reorderLevel: 20 }];
    const pic = stockPicture([
      { warehouseId: 'w1', itemId: 'pad', quantity: 6, reserved: 3, avgCost: 100, lastIssuedAt: new Date('2026-12-10') },
      { warehouseId: 'w1', itemId: 'oil', quantity: 50, reserved: 0, avgCost: 8000, minLevel: 10, lastIssuedAt: new Date('2026-08-01') },
    ], items, [{ id: 'w1', name: 'Main store' }], now);
    expect(pic.totalValue).toBe(400600);
    expect(pic.low.map((r) => r.itemId)).toEqual(['pad']); // 3 free ≤ 4
    expect(pic.slowMoving.map((r) => r.itemId)).toEqual(['oil']);
    expect(pic.byCategory[0]).toMatchObject({ category: 'LUBRICANT', value: 400000 });
    const fp = reorderFingerprint(pic.low);
    expect(reorderDue(null, fp, now)).toBe(true);
    expect(reorderDue({ fp, sentAt: '2026-12-12T07:00:00Z' }, fp, now)).toBe(false);
    expect(reorderDue({ fp, sentAt: '2026-12-05T07:00:00Z' }, fp, now)).toBe(true);
    expect(reorderDue({ fp: 'other', sentAt: '2026-12-12T07:00:00Z' }, fp, now)).toBe(true);
    expect(reorderDue(null, '', now)).toBe(false);
  });

  it('numbers receipts per company and year', async () => {
    db.movements.push({ id: 'x', companyId: 'c1', receiptNo: 'SR-2026-00007' });
    expect(await nextStoresNumber(tx, 'stockMovement', 'c1', 'SR', 'receiptNo', new Date('2026-06-01'))).toBe('SR-2026-00008');
    expect(await nextStoresNumber(tx, 'stockMovement', 'c2', 'SR', 'receiptNo', new Date('2026-06-01'))).toBe('SR-2026-00001');
  });
});
