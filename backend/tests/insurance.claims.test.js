import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Insurance claims on an in-memory store: drafted from the SHEQ insurance
 * decision, submitted, assessed, approved, settled (Finance, into a bank
 * account), reversed and closed with a write-off; a rejected claim hands the
 * repair back to the company. Then the books: the repairer's bill split into
 * excess and accident repairs, the receivable, settlements and the write-off.
 */
const db = vi.hoisted(() => ({ seq: 0 }));
const TABLES = ['claims', 'settlements', 'events', 'cdocs', 'policies', 'assets', 'reports', 'jobs', 'vehicles', 'trailers', 'bills', 'cash', 'accounts', 'users', 'vendors', 'notes'];
const id = (p) => `${p}${(db.seq += 1)}`;
const cmp = (a, b) => new Date(a).getTime() - new Date(b).getTime();
function match(row, w = {}) {
  return Object.entries(w).every(([k, v]) => {
    if (v === undefined) return true;
    if (k === 'OR') return v.some((x) => match(row, x));
    if (k === 'AND') return v.every((x) => match(row, x));
    if (k === 'policy') return match(db.policies.find((p) => p.id === row.policyId) || {}, v);
    const val = row[k];
    if (v === null) return val == null;
    if (typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v && !v.in.includes(val)) return false;
      if ('notIn' in v && v.notIn.includes(val)) return false;
      if ('not' in v && (v.not === null ? val == null : val === v.not)) return false;
      if ('startsWith' in v && !String(val || '').startsWith(v.startsWith)) return false;
      if ('contains' in v && !String(val || '').toLowerCase().includes(String(v.contains).toLowerCase())) return false;
      for (const op of ['gt', 'gte', 'lt', 'lte']) {
        if (v[op] === undefined) continue;
        if (val == null) return false;
        const d = typeof val === 'number' ? val - Number(v[op]) : cmp(val, v[op]);
        if ((op === 'gt' && !(d > 0)) || (op === 'gte' && !(d >= 0)) || (op === 'lt' && !(d < 0)) || (op === 'lte' && !(d <= 0))) return false;
      }
      return true;
    }
    return val === v;
  });
}
const table = (name, join = (r) => r) => ({
  findUnique: vi.fn(async ({ where: w }) => join(db[name].find((r) => r.id === w.id) || null)),
  findFirst: vi.fn(async ({ where: w = {}, orderBy } = {}) => {
    const rows = db[name].filter((r) => match(r, w));
    if (orderBy?.number === 'desc') rows.sort((a, b) => b.number.localeCompare(a.number));
    return join(rows[0] || null);
  }),
  findMany: vi.fn(async ({ where: w = {}, include } = {}) => db[name].filter((r) => match(r, w)).map((r) => (include?.policy ? { ...r, policy: db.policies.find((p) => p.id === r.policyId) } : join(r)))),
  create: vi.fn(async ({ data }) => { const row = { id: id(name.slice(0, 3)), createdAt: new Date(), updatedAt: new Date(), deletedAt: null, status: name === 'settlements' ? 'RECORDED' : undefined, ...data }; db[name].push(row); return row; }),
  update: vi.fn(async ({ where: w, data }) => { const row = db[name].find((r) => r.id === w.id); Object.assign(row, data); return row; }),
  updateMany: vi.fn(async ({ where: w, data }) => { const rows = db[name].filter((r) => match(r, w)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; }),
});

vi.mock('../src/config/prisma.js', () => {
  const claimJoin = (c) => c && ({
    ...c,
    settlements: db.settlements.filter((s) => s.claimId === c.id),
    events: db.events.filter((e) => e.claimId === c.id),
    documents: db.cdocs.filter((d) => d.claimId === c.id),
  });
  const settlementJoin = (s) => s && ({ ...s, claim: db.claims.find((c) => c.id === s.claimId) });
  const client = {
    insuranceClaim: table('claims', claimJoin),
    insuranceClaimSettlement: table('settlements', settlementJoin),
    insuranceClaimEvent: table('events'),
    insuranceClaimDocument: table('cdocs'),
    insurancePolicy: table('policies', (p) => p && ({ ...p, provider: { name: 'Jubilee' } })),
    insurancePolicyAsset: table('assets'),
    serviceReport: table('reports'),
    workshopJob: table('jobs'),
    vehicle: table('vehicles'),
    trailer: table('trailers'),
    finSupplierBill: table('bills'),
    finCashTransaction: table('cash'),
    finAccount: table('accounts'),
    user: table('users'),
    vendor: table('vendors'),
    setting: { findUnique: vi.fn(async () => null) },
  };
  client.$transaction = vi.fn(async (fn) => fn(client));
  return { default: client };
});
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { db.notes.push(n); return n; }) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/approvals/chain.service.js', () => ({ companyUsers: vi.fn(async (_c, roles) => roles.map((r) => ({ id: `u-${r}`, role: r }))) }));
vi.mock('../src/services/finance/guards.js', () => ({ assertPeriodOpen: vi.fn(async () => {}) }));
vi.mock('../src/controllers/finance/cashController.js', () => ({
  recordCashMovement: vi.fn(async (_tx, m) => { const row = { id: id('cash'), ...m }; db.cash.push(row); return row; }),
}));

const claims = await import('../src/services/insurance/claims.service.js');
const acc = await import('../src/services/insurance/accounting.js');
const { buildJournal, unbalanced } = await import('../src/services/finance/journal.service.js');
const mgr = { id: 'cm', role: 'COMPLIANCE_MANAGER' };
const fin = { id: 'fo', role: 'FINANCE_OFFICER' };

beforeEach(() => {
  for (const k of TABLES) db[k] = [];
  db.vehicles = [{ id: 'v1', companyId: 'cA', registrationNumber: 'T 100 AAA' }];
  db.policies = [{ id: 'p1', companyId: 'cA', reference: 'INS-2027-00001', policyNumber: 'JUB-9', policyType: 'MOTOR_COMPREHENSIVE', status: 'ACTIVE', startDate: new Date('2027-01-01'), endDate: new Date('2028-01-01'), deductible: 500, currency: 'TZS', deletedAt: null }];
  db.assets = [{ id: 'a1', policyId: 'p1', assetType: 'VEHICLE', vehicleId: 'v1', removedAt: null }];
  db.reports = [{ id: 'r1', companyId: 'cA', reportNumber: 'SR-1', relatedVehicleId: 'v1', relatedTripId: 'trip1', description: 'Rolled into a ditch', location: 'Morogoro', createdAt: new Date('2027-03-10T08:00:00Z'), insurancePolicyRef: null, insuranceClaimRef: null }];
  db.jobs = [{ id: 'j1', companyId: 'cA', jobNumber: 'WJ-1', vehicleId: 'v1', sourceReportId: 'r1', totalCost: 5000, currency: 'TZS', costResponsibility: 'INSURANCE', insuranceClaimRef: null, vendorId: 'vd1' }];
  db.accounts = [{ id: 'bank1', name: 'CRDB TZS' }];
});

const approvedClaim = async () => {
  const c = await claims.claimFromSheqDecision(db.reports[0], db.jobs[0], mgr, { claimRef: 'JUB/77' });
  await claims.submitClaim(c.id, mgr);
  await claims.recordAssessment(c.id, { assessorName: 'Loss Adjusters Ltd', assessedAmount: 4800 }, mgr);
  return claims.approveClaim(c.id, { approvedAmount: 4500 }, mgr);
};

describe('insurance claims', () => {
  it('the SHEQ insurance decision drafts one claim, linked to the case, the job card and the policy covering the truck', async () => {
    const c = await claims.claimFromSheqDecision(db.reports[0], db.jobs[0], mgr, { claimRef: 'JUB/77' });
    expect(c.number).toMatch(/^CLM-\d{4}-00001$/);
    expect(c).toMatchObject({ status: 'DRAFT', policyId: 'p1', serviceReportId: 'r1', workshopJobId: 'j1', vehicleId: 'v1', tripId: 'trip1', insurerClaimRef: 'JUB/77', location: 'Morogoro' });
    expect(Number(c.excess)).toBe(500); // the policy's deductible
    expect(c.figures).toMatchObject({ repairCost: 5000, excess: 500, insurerContribution: null, outstanding: 0 });
    expect(db.jobs[0].insuranceClaimRef).toBe('JUB/77');
    const again = await claims.claimFromSheqDecision(db.reports[0], db.jobs[0], mgr, {});
    expect(again.id).toBe(c.id);
    expect(db.claims).toHaveLength(1);
    await expect(claims.createClaim('cA', { serviceReportId: 'r1' }, mgr)).rejects.toThrow(/already open/);
  });

  it('a claim needs a policy before it goes to the insurer', async () => {
    db.assets = [];
    const c = await claims.createClaim('cA', { workshopJobId: 'j1', description: 'Hit by a bus' }, mgr);
    expect(c.policyId).toBeNull();
    await expect(claims.submitClaim(c.id, mgr)).rejects.toThrow(/Choose the policy/);
    await claims.updateClaim(c.id, { policyRef: 'Old paper policy 12' }, mgr);
    expect((await claims.submitClaim(c.id, mgr, { insurerClaimRef: 'X-1' })).status).toBe('SUBMITTED');
  });

  it('approval, settlements into the bank (Finance only), reversal and closing with the unpaid part written off', async () => {
    const c = await approvedClaim();
    expect(c.status).toBe('APPROVED');
    expect(c.figures).toMatchObject({ repairCost: 5000, insurerContribution: 4500, companyContribution: 500, outstanding: 4500 });
    expect(db.notes.some((n) => n.title.startsWith('Insurance claim approved') && n.userId === 'u-FINANCE_OFFICER')).toBe(true);

    await expect(claims.recordSettlement(c.id, { amount: 3000, accountId: 'bank1' }, mgr)).rejects.toThrow(/Finance records/);
    await expect(claims.recordSettlement(c.id, { amount: 3000 }, fin)).rejects.toThrow(/bank or cash account/);
    let after = await claims.recordSettlement(c.id, { amount: 3000, accountId: 'bank1', reference: 'EFT 1' }, fin);
    expect(after.status).toBe('PARTIALLY_SETTLED');
    expect(after.figures.outstanding).toBe(1500);
    expect(db.cash).toEqual([expect.objectContaining({ direction: 'IN', amount: 3000, sourceType: 'INSURANCE_CLAIM', accountId: 'bank1' })]);
    await expect(claims.recordSettlement(c.id, { amount: 2000, accountId: 'bank1' }, fin)).rejects.toThrow(/still to come/);
    await expect(claims.approveClaim(c.id, { approvedAmount: 5000 }, mgr)).rejects.toThrow(/Money has been received/);

    after = await claims.reverseSettlement(after.settlements[0].id, fin, { reason: 'Bounced' });
    expect(after.status).toBe('APPROVED');
    expect(db.cash[1]).toMatchObject({ direction: 'OUT', amount: 3000, sourceType: 'REVERSAL' });

    await claims.recordSettlement(c.id, { amount: 3000, accountId: 'bank1' }, fin);
    await expect(claims.closeClaim(c.id, mgr, { reason: 'Insurer will not pay more' })).rejects.toThrow(/Finance closes/);
    await expect(claims.closeClaim(c.id, fin, {})).rejects.toThrow(/Give the reason/);
    after = await claims.closeClaim(c.id, fin, { reason: 'Insurer deducted betterment' });
    expect(after.status).toBe('CLOSED');
    expect(Number(after.writeOffAmount)).toBe(1500);
    expect(after.figures).toMatchObject({ settled: 3000, outstanding: 0, writtenOff: 1500 });
    expect(after.events.map((e) => e.action)).toEqual(['CREATED', 'SUBMITTED', 'ASSESSED', 'APPROVED', 'SETTLEMENT', 'SETTLEMENT_REVERSED', 'SETTLEMENT', 'CLOSED']);
  });

  it('a fully paid claim closes with nothing written off, by Compliance', async () => {
    const c = await approvedClaim();
    const s = await claims.recordSettlement(c.id, { amount: 4500, accountId: 'bank1' }, fin);
    expect(s.status).toBe('SETTLED');
    const closed = await claims.closeClaim(c.id, mgr, {});
    expect(closed.writeOffAmount).toBeNull();
  });

  it('a rejected claim hands the repair back to the company', async () => {
    const c = await claims.claimFromSheqDecision(db.reports[0], db.jobs[0], mgr, { claimRef: 'JUB/77' });
    await claims.submitClaim(c.id, mgr);
    await expect(claims.rejectClaim(c.id, mgr, {})).rejects.toThrow(/reason/);
    const r = await claims.rejectClaim(c.id, mgr, { reason: 'Driver over the limit' });
    expect(r.status).toBe('REJECTED');
    expect(db.jobs[0].costResponsibility).toBe('COMPANY');
    expect(r.figures).toMatchObject({ insurerContribution: 0, companyContribution: 5000, companyBill: 5000 });
    expect(db.notes.some((n) => n.title.startsWith('Insurance claim rejected'))).toBe(true);
  });

  it('when the insurer pays the repairer, Compliance records it and no money moves', async () => {
    const c = await claims.claimFromSheqDecision(db.reports[0], db.jobs[0], mgr, {});
    await claims.updateClaim(c.id, { settlementMode: 'REPAIRER' }, mgr);
    expect((await claims.claimDetail(c.id)).figures.companyBill).toBeNull(); // nothing to bill until the insurer decides
    await claims.submitClaim(c.id, mgr);
    const a = await claims.approveClaim(c.id, { approvedAmount: 4500 }, mgr);
    expect(a.figures).toMatchObject({ companyBill: 500, outstanding: 0 });
    const s = await claims.recordSettlement(c.id, { amount: 4500 }, mgr);
    expect(s.status).toBe('SETTLED');
    expect(db.cash).toHaveLength(0);
  });
});

describe('claims in the books', () => {
  const accounts = { repair: 'ACCIDENT_REPAIR_EXPENSE', excess: 'INSURANCE_EXCESS_EXPENSE', receivable: 'CLAIMS_RECEIVABLE', recovery: 'INSURANCE_RECOVERIES' };

  it('splits the repairer’s bills: the excess first, then accident repairs; a rejected claim has no excess', () => {
    const bills = [{ id: 'b2', amount: 2000, billDate: '2027-04-02' }, { id: 'b1', amount: 300, billDate: '2027-04-01' }];
    const legs = acc.claimBillLegs(bills, { status: 'APPROVED', excess: 500 }, accounts);
    expect(legs.get('b1')).toEqual([{ key: 'INSURANCE_EXCESS_EXPENSE', amount: 300 }, { key: 'ACCIDENT_REPAIR_EXPENSE', amount: 0 }]);
    expect(legs.get('b2')).toEqual([{ key: 'INSURANCE_EXCESS_EXPENSE', amount: 200 }, { key: 'ACCIDENT_REPAIR_EXPENSE', amount: 1800 }]);
    expect(acc.claimBillLegs(bills, { status: 'REJECTED', excess: 500 }, accounts).get('b1')[0].amount).toBe(0);
  });

  it('posts bill, receivable, settlement and write-off in balance; the company bears the excess and the shortfall', () => {
    const lines = buildJournal({
      bills: [{ id: 'b1', billDate: '2027-04-01', number: 'BILL-1', supplierName: 'Garage', currency: 'TZS', amount: 5000, category: 'WORKSHOP', claimLegs: [{ key: accounts.excess, amount: 500 }, { key: accounts.repair, amount: 4500 }] }],
      claimApprovals: [{ doc: 'CLAIM:c1', date: '2027-04-05', memo: 'Claim', currency: 'TZS', amount: 4500, ...accounts }],
      claimSettlements: [
        { doc: 'CLAIMSETTLE:s1', date: '2027-05-01', memo: 'Paid', currency: 'TZS', amount: 3000, cash: 'CASH:bank1', ...accounts },
        { doc: 'CLAIMSETTLE:s0', date: '2027-04-20', memo: 'Paid', currency: 'TZS', amount: 1000, cash: 'CASH:bank1', ...accounts },
        { doc: 'CLAIMSETTLE_REV:s0', date: '2027-04-25', memo: 'Bounced', currency: 'TZS', amount: 1000, cash: 'CASH:bank1', reversal: true, ...accounts },
      ],
      claimWriteOffs: [{ doc: 'CLAIMCLOSE:c1', date: '2027-06-01', memo: 'Closed', currency: 'TZS', amount: 1500, ...accounts }],
    });
    expect(unbalanced(lines)).toEqual([]);
    const bal = (k) => lines.filter((l) => l.key === k).reduce((s, l) => s + l.debit - l.credit, 0);
    expect(bal('INSURANCE_EXCESS_EXPENSE')).toBe(500);
    expect(bal('ACCIDENT_REPAIR_EXPENSE')).toBe(4500);
    expect(bal('AP')).toBe(-5000);
    expect(bal('CLAIMS_RECEIVABLE')).toBe(0);
    expect(bal('INSURANCE_RECOVERIES')).toBe(-3000);
    expect(bal('CASH:bank1')).toBe(3000);
    expect(lines.some((l) => l.key === 'COST:WORKSHOP')).toBe(false);
    expect(new Set(lines.map((l) => l.doc)).size).toBe(6); // one entry per source document
  });

  it('loads the claim documents and the bill split from the database', async () => {
    db.claims = [{ id: 'c1', companyId: 'cA', number: 'CLM-2027-00001', workshopJobId: 'j1', status: 'CLOSED', settlementMode: 'COMPANY', excess: 500, approvedAmount: 4500, approvedAt: new Date('2027-04-05'), closedAt: new Date('2027-06-01'), writeOffAmount: 1500, currency: 'TZS', deletedAt: null, createdAt: new Date() },
      { id: 'c2', companyId: 'cA', number: 'CLM-2027-00002', status: 'APPROVED', settlementMode: 'REPAIRER', approvedAmount: 900, approvedAt: new Date('2027-04-06'), currency: 'TZS', deletedAt: null, createdAt: new Date() }];
    db.settlements = [{ id: 's1', companyId: 'cA', claimId: 'c1', amount: 3000, receivedAt: new Date('2027-05-01'), mode: 'COMPANY', accountId: 'bank1', status: 'RECORDED' },
      { id: 's2', companyId: 'cA', claimId: 'c2', amount: 900, receivedAt: new Date('2027-05-02'), mode: 'REPAIRER', status: 'RECORDED' }];
    db.bills = [{ id: 'b1', workshopJobId: 'j1', amount: 3000, billDate: new Date('2027-04-01'), status: 'APPROVED' }, { id: 'b2', workshopJobId: 'j1', amount: 2000, billDate: new Date('2027-04-10'), status: 'PAID' }];
    const range = { gte: new Date('2027-04-01'), lte: new Date('2027-06-30') };
    const docs = await acc.loadClaimDocs({ companyId: 'cA' }, range);
    expect(docs.claimApprovals.map((d) => [d.doc, d.amount, d.receivable, d.recovery])).toEqual([['CLAIM:c1', 4500, 'CLAIMS_RECEIVABLE', 'INSURANCE_RECOVERIES']]);
    expect(docs.claimSettlements.map((d) => [d.doc, d.cash])).toEqual([['CLAIMSETTLE:s1', 'CASH:bank1']]); // the repairer-paid one is not money of ours
    expect(docs.claimWriteOffs.map((d) => [d.doc, d.amount])).toEqual([['CLAIMCLOSE:c1', 1500]]);
    const bills = await acc.applyClaimAccounts([{ id: 'b2', workshopJobId: 'j1', amount: 2000 }, { id: 'b9', workshopJobId: null, amount: 10 }]);
    expect(bills[0].claimLegs).toEqual([{ key: 'INSURANCE_EXCESS_EXPENSE', amount: 0 }, { key: 'ACCIDENT_REPAIR_EXPENSE', amount: 2000 }]); // b1 took the excess
    expect(bills[1].claimLegs).toBeUndefined();
  });
});
