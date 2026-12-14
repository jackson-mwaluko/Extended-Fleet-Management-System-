import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Insurance policies end to end on an in-memory store: draft, quotations,
 * going live (compliance register), instalment payment requests, endorsements,
 * cancellation and renewal.
 */
const db = vi.hoisted(() => ({ seq: 0, providers: [], policies: [], assets: [], instalments: [], endorsements: [], quotations: [], docs: [], requests: [], notes: [], vehicles: [], trailers: [] }));
const id = (p) => `${p}${(db.seq += 1)}`;
const where = (row, w = {}) => Object.entries(w).every(([k, v]) => {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('in' in v) return v.in.includes(row[k]);
    if ('not' in v) return row[k] !== v.not;
    if ('startsWith' in v) return String(row[k] || '').startsWith(v.startsWith);
    if ('lt' in v) return row[k] != null && new Date(row[k]) < new Date(v.lt);
    if ('lte' in v) return row[k] != null && new Date(row[k]) <= new Date(v.lte);
    return true;
  }
  return row[k] === v;
});
const table = (name) => ({
  findUnique: vi.fn(async ({ where: w }) => db[name].find((r) => r.id === w.id) || null),
  findFirst: vi.fn(async ({ where: w = {}, orderBy }) => {
    const rows = db[name].filter((r) => where(r, w));
    if (orderBy?.reference === 'desc') rows.sort((a, b) => b.reference.localeCompare(a.reference));
    return rows[0] || null;
  }),
  findMany: vi.fn(async ({ where: w = {} }) => db[name].filter((r) => where(r, w))),
  create: vi.fn(async ({ data }) => { const row = { id: id(name.slice(0, 3)), createdAt: new Date(), deletedAt: null, ...data }; db[name].push(row); return row; }),
  createMany: vi.fn(async ({ data }) => { for (const d of data) db[name].push({ id: id(name.slice(0, 3)), createdAt: new Date(), ...d }); return { count: data.length }; }),
  update: vi.fn(async ({ where: w, data }) => { const row = db[name].find((r) => r.id === w.id); Object.assign(row, data); return row; }),
  updateMany: vi.fn(async ({ where: w, data }) => { const rows = db[name].filter((r) => where(r, w)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; }),
  deleteMany: vi.fn(async ({ where: w }) => { const keep = db[name].filter((r) => !where(r, w)); const n = db[name].length - keep.length; db[name] = keep; return { count: n }; }),
  count: vi.fn(async ({ where: w = {} }) => db[name].filter((r) => where(r, w)).length),
});

vi.mock('../src/config/prisma.js', () => {
  const policy = table('policies');
  const join = (p) => p && ({
    ...p,
    provider: db.providers.find((x) => x.id === p.providerId),
    assets: db.assets.filter((a) => a.policyId === p.id),
    instalments: db.instalments.filter((i) => i.policyId === p.id).sort((a, b) => a.sequence - b.sequence),
    endorsements: db.endorsements.filter((e) => e.policyId === p.id),
  });
  policy.findUnique = vi.fn(async ({ where: w }) => join(db.policies.find((r) => r.id === w.id)));
  const list = policy.findMany;
  policy.findMany = vi.fn(async (args) => (await list(args)).map(join));
  const client = {
    insuranceProvider: table('providers'), insurancePolicy: policy, insurancePolicyAsset: table('assets'),
    insuranceInstalment: table('instalments'), insuranceEndorsement: table('endorsements'), insuranceQuotation: table('quotations'),
    complianceDocument: table('docs'),
    vehicle: { findMany: vi.fn(async ({ where: w }) => db.vehicles.filter((v) => w.id.in.includes(v.id))) },
    trailer: { findMany: vi.fn(async ({ where: w }) => db.trailers.filter((v) => w.id.in.includes(v.id))) },
    fleetComplianceRequirement: { findFirst: vi.fn(async () => ({ blocksTrip: true })) },
    paymentRequest: { findUnique: vi.fn(async ({ where: w }) => db.requests.find((r) => r.id === w.id) || null), findMany: vi.fn(async ({ where: w }) => db.requests.filter((r) => where(r, w))) },
    $executeRaw: vi.fn(async () => 1),
  };
  client.$transaction = vi.fn(async (fn) => fn(client));
  return { default: client };
});
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { db.notes.push(n); return n; }) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/approvals/chain.service.js', () => ({ companyUsers: vi.fn(async (_c, roles) => [{ id: `u-${roles[0]}`, role: roles[0] }]) }));
vi.mock('../src/services/fleet/compliance.service.js', () => ({ kindAliases: () => ['INSURANCE'], legacyComplianceKind: () => 'INSURANCE' }));
vi.mock('../src/services/payments/paymentRequest.service.js', () => ({
  createPaymentRequest: vi.fn(async (input) => {
    if (db.requests.some((r) => r.idempotencyKey === input.idempotencyKey)) throw Object.assign(new Error('dup'), { code: 'P2002' });
    const r = { id: id('pr'), number: `PR-${db.seq}`, status: 'SUBMITTED', ...input };
    db.requests.push(r);
    return r;
  }),
  describeRequests: vi.fn(async (rows) => rows.map((r) => ({ id: r.id, number: r.number, status: r.status }))),
}));

const ins = await import('../src/services/insurance/insurance.service.js');
const mgr = { id: 'cm', role: 'COMPLIANCE_MANAGER' };
const officer = { id: 'co', role: 'COMPLIANCE_OFFICER' };

beforeEach(() => {
  for (const k of ['providers', 'policies', 'assets', 'instalments', 'endorsements', 'quotations', 'docs', 'requests', 'notes']) db[k] = [];
  db.vehicles = [{ id: 'v1', companyId: 'cA', registrationNumber: 'T 100 AAA' }, { id: 'v2', companyId: 'cA', registrationNumber: 'T 200 BBB' }, { id: 'vX', companyId: 'cB' }];
  db.trailers = [{ id: 't1', companyId: 'cA', registrationNumber: 'T 300 CCC' }];
  db.docs = [{ id: 'old', companyId: 'cA', ownerType: 'VEHICLE', vehicleId: 'v1', typeCode: 'INSURANCE', isCurrent: true }];
});

const draft = async (over = {}) => {
  const provider = await ins.saveProvider('cA', { name: 'Jubilee' }, mgr);
  return ins.createPolicy('cA', {
    providerId: provider.id, policyType: 'MOTOR_COMPREHENSIVE', startDate: '2027-01-01', endDate: '2028-01-01', premium: 1200, instalmentCount: 4, everyMonths: 3,
    assets: [{ assetType: 'VEHICLE', vehicleId: 'v1' }, { assetType: 'TRAILER', trailerId: 't1' }, { assetType: 'CARGO', description: 'Copper cathodes' }], ...over,
  }, officer);
};

describe('insurance policies', () => {
  it('drafts a policy with its assets and instalment plan; refuses another company’s truck', async () => {
    const p = await draft();
    expect(p.reference).toMatch(/^INS-\d{4}-00001$/);
    expect(p.status).toBe('DRAFT');
    expect(p.assets).toHaveLength(3);
    expect(p.instalments.map((i) => i.amount)).toEqual([300, 300, 300, 300]);
    expect(p.paymentPlan).toBe('INSTALMENTS');
    await expect(draft({ assets: [{ assetType: 'VEHICLE', vehicleId: 'vX' }] })).rejects.toThrow(/not in this company/);
    await expect(draft({ endDate: '2026-06-01' })).rejects.toThrow(/end after it starts/);
  });

  it('accepting a quotation sets the insurer and premium and re-splits the instalments', async () => {
    const p = await draft();
    const other = await ins.saveProvider('cA', { name: 'Britam' }, mgr);
    const q1 = await ins.addQuotation(p.id, { providerId: other.id, premium: 1000, deductible: 50 }, officer);
    await ins.addQuotation(p.id, { providerId: p.providerId, premium: 1300 }, officer);
    const after = await ins.decideQuotation(q1.id, 'ACCEPTED', mgr);
    expect(after.providerId).toBe(other.id);
    expect(Number(after.premium)).toBe(1000);
    expect(after.instalments.map((i) => i.amount)).toEqual([250, 250, 250, 250]);
    expect(db.quotations.map((q) => q.status).sort()).toEqual(['ACCEPTED', 'DECLINED']);
  });

  it('goes live: checks the plan, puts motor cover on the compliance register, tells Finance', async () => {
    const p = await draft();
    db.instalments[0].amount = 100;
    await expect(ins.activatePolicy(p.id, mgr)).rejects.toThrow(/add up to/);
    db.instalments[0].amount = 300;
    const { policy, registered, pendingVerification } = await ins.activatePolicy(p.id, mgr);
    expect(policy.status).toBe('ACTIVE');
    expect(registered).toBe(2); // the truck and the trailer, not the cargo
    expect(pendingVerification).toBe(0); // a Compliance Manager put it live
    expect(db.docs.find((x) => x.id === 'old').isCurrent).toBe(false);
    const fresh = db.docs.filter((x) => x.isCurrent);
    expect(fresh.map((x) => [x.ownerType, x.expiryDate.toISOString().slice(0, 10), x.verificationStatus, x.blocksTrip])).toEqual([['VEHICLE', '2028-01-01', 'VERIFIED', true], ['TRAILER', '2028-01-01', 'VERIFIED', true]]);
    expect(db.notes.some((n) => n.title.startsWith('Insurance premium committed'))).toBe(true);
    await expect(ins.activatePolicy(p.id, mgr)).rejects.toThrow(/Only a draft/);
  });

  it('cover put live by an officer waits for the Compliance Manager to verify', async () => {
    const p = await draft();
    const r = await ins.activatePolicy(p.id, officer);
    expect(r.pendingVerification).toBe(2);
    expect(db.notes.some((n) => n.title.startsWith('Verify insurance'))).toBe(true);
  });

  it('raises one payment request per instalment, to the insurer, under the insurance category', async () => {
    const p = await draft();
    const inst = p.instalments[0];
    await expect(ins.requestInstalmentPayment(inst.id, officer)).rejects.toThrow(/once the policy is live/);
    await ins.activatePolicy(p.id, mgr);
    const r = await ins.requestInstalmentPayment(inst.id, officer, { isEmergency: true });
    expect(r).toMatchObject({ category: 'INSURANCE_POLICY', amount: 300, payee: 'Jubilee', isEmergency: true });
    expect(r.source).toMatchObject({ type: 'INSURANCE_INSTALMENT', id: inst.id, department: 'INSURANCE' });
    await expect(ins.requestInstalmentPayment(inst.id, officer)).rejects.toThrow(/already raised/);
    // Rejected: a fresh request may be raised.
    db.requests[0].status = 'REJECTED';
    const again = await ins.requestInstalmentPayment(inst.id, officer);
    expect(again.id).not.toBe(r.id);
  });

  it('endorses a live policy: adds a truck to the register, and its extra premium is paid by request', async () => {
    const p = await draft();
    await ins.activatePolicy(p.id, mgr);
    await expect(ins.addEndorsement(p.id, { description: 'Add truck', effectiveDate: '2028-02-01', premiumChange: 100 }, officer)).rejects.toThrow(/within the cover/);
    const e = await ins.addEndorsement(p.id, { description: 'Add T 200 BBB', effectiveDate: '2027-07-01', premiumChange: 150, addAssets: [{ assetType: 'VEHICLE', vehicleId: 'v2' }] }, mgr);
    expect(db.docs.some((x) => x.vehicleId === 'v2' && x.isCurrent)).toBe(true);
    const r = await ins.requestEndorsementPayment(e.id, officer);
    expect(r).toMatchObject({ amount: 150, source: { type: 'INSURANCE_ENDORSEMENT', id: e.id } });
    const cut = await ins.addEndorsement(p.id, { description: 'Remove trailer', effectiveDate: '2027-08-01', premiumChange: -50, removeAssetIds: [p.assets[1].id] }, mgr);
    await expect(ins.requestEndorsementPayment(cut.id, officer)).rejects.toThrow(/adds premium/);
    expect(db.assets.find((a) => a.id === p.assets[1].id).removedAt).toBeTruthy();
  });

  it('cancels with a reason, and renews into a draft starting when the cover ends', async () => {
    const p = await draft();
    await ins.activatePolicy(p.id, mgr);
    const renewal = await ins.renewPolicy(p.id, officer);
    expect(renewal).toMatchObject({ status: 'DRAFT', renewedFromId: p.id });
    expect(renewal.startDate.toISOString().slice(0, 10)).toBe('2028-01-01');
    expect(renewal.instalments).toHaveLength(4);
    await expect(ins.renewPolicy(p.id, officer)).rejects.toThrow(/already renews/);
    await expect(ins.cancelPolicy(p.id, mgr, {})).rejects.toThrow(/reason/);
    const { policy } = await ins.cancelPolicy(p.id, mgr, { reason: 'Truck sold', date: new Date() });
    expect(policy.status).toBe('CANCELLED');
  });

  it('the daily sweep expires ended policies and reminds once per threshold', async () => {
    const p = await draft({ startDate: '2026-01-01', endDate: '2027-01-20' });
    await ins.activatePolicy(p.id, mgr);
    const now = new Date('2027-01-08T06:00:00Z');
    const first = await ins.runInsuranceSweep({ now });
    expect(first.reminded).toBe(1);
    expect(db.notes.some((n) => /expires in 12 day/.test(n.title))).toBe(true);
    expect((await ins.runInsuranceSweep({ now })).reminded).toBe(0);
    const later = await ins.runInsuranceSweep({ now: new Date('2027-01-21T06:00:00Z') });
    expect(later.expired).toBe(1);
    expect(db.policies[0].status).toBe('EXPIRED');
  });
});
