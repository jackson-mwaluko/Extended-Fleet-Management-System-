import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Payment requests end to end on an in-memory store: submit under the payment
 * chain, approve level by level (or as an emergency), return / reject, Finance
 * schedules and pays in parts (cash movements), reverses, and the renewal link.
 */
const db = vi.hoisted(() => ({
  settings: new Map(), requests: new Map(), history: [], approvals: [], executions: new Map(),
  reversals: [], docs: [], comments: [], cash: [], users: [], notes: [], seq: 0,
}));
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 11, 1) + (clock += 60_000));
const id = (p) => `${p}${(db.seq += 1)}`;
const matches = (row, where = {}) => Object.entries(where).every(([k, v]) => {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('in' in v) return v.in.includes(row[k]);
    if ('notIn' in v) return !v.notIn.includes(row[k]);
    if ('startsWith' in v) return String(row[k] || '').startsWith(v.startsWith);
    if ('lt' in v) return row[k] && new Date(row[k]) < new Date(v.lt);
    return true;
  }
  if (v instanceof Date) return +new Date(row[k]) === +v;
  if (k === 'paidAmount') return Number(row[k]) === Number(v);
  return row[k] === v;
});

vi.mock('../src/config/prisma.js', () => {
  const client = {
    setting: {
      findUnique: vi.fn(async ({ where }) => (db.settings.has(where.key) ? { key: where.key, value: db.settings.get(where.key) } : null)),
      upsert: vi.fn(async ({ where, create }) => { db.settings.set(where.key, create.value); return create; }),
      deleteMany: vi.fn(async ({ where }) => { db.settings.delete(where.key); return { count: 1 }; }),
    },
    user: {
      findMany: vi.fn(async ({ where }) => db.users.filter((u) => (!where.id || where.id.in.includes(u.id)) && (!where.role || where.role.in.includes(u.role)))),
    },
    paymentCategory: {
      findFirst: vi.fn(async ({ where }) => ({ id: `cat-${where.code}`, code: where.code })),
      create: vi.fn(async ({ data }) => ({ id: `cat-${data.code}`, ...data })),
    },
    complianceDocument: { findUnique: vi.fn(async () => ({ isCurrent: true })) },
    paymentRequest: {
      findFirst: vi.fn(async ({ where }) => [...db.requests.values()].filter((r) => matches(r, where)).sort((a, b) => b.number.localeCompare(a.number))[0] || null),
      findUnique: vi.fn(async ({ where }) => db.requests.get(where.id) || null),
      findMany: vi.fn(async ({ where }) => [...db.requests.values()].filter((r) => matches(r, where))),
      create: vi.fn(async ({ data }) => { const row = { id: id('pr'), paidAmount: 0, deletedAt: null, ...data, createdAt: tick(), updatedAt: tick() }; db.requests.set(row.id, row); return row; }),
      update: vi.fn(async ({ where, data }) => { const row = { ...db.requests.get(where.id), ...data, updatedAt: tick() }; db.requests.set(where.id, row); return row; }),
      updateMany: vi.fn(async ({ where, data }) => {
        const row = db.requests.get(where.id);
        if (!row || !matches(row, where)) return { count: 0 };
        db.requests.set(where.id, { ...row, ...data, updatedAt: tick() });
        return { count: 1 };
      }),
    },
    paymentStatusHistory: {
      create: vi.fn(async ({ data }) => { const row = { id: id('h'), ...data, createdAt: tick() }; db.history.push(row); return row; }),
      findMany: vi.fn(async ({ where }) => db.history.filter((h) => where.requestId.in.includes(h.requestId))),
    },
    paymentApproval: { create: vi.fn(async ({ data }) => { db.approvals.push(data); return data; }) },
    paymentSupportingDocument: { create: vi.fn(async ({ data }) => { db.docs.push(data); return data; }) },
    paymentComment: { create: vi.fn(async ({ data }) => { db.comments.push(data); return data; }) },
    paymentExecution: {
      create: vi.fn(async ({ data }) => { const row = { id: id('ex'), ...data }; db.executions.set(row.id, row); return row; }),
      findUnique: vi.fn(async ({ where }) => db.executions.get(where.id) || null),
      updateMany: vi.fn(async ({ where, data }) => {
        const row = db.executions.get(where.id);
        if (!row || row.status !== where.status) return { count: 0 };
        db.executions.set(where.id, { ...row, ...data });
        return { count: 1 };
      }),
    },
    paymentReversal: { create: vi.fn(async ({ data }) => { db.reversals.push(data); return data; }) },
    paymentBatchItem: { updateMany: vi.fn(async () => ({ count: 0 })), findMany: vi.fn(async () => []) },
    finCashTransaction: { findMany: vi.fn(async ({ where }) => db.cash.filter((c) => c.sourceId === where.sourceId && where.sourceType.in.includes(c.sourceType))) },
  };
  client.$transaction = vi.fn(async (fn) => fn(client));
  client.$queryRaw = vi.fn(async () => []);
  return { default: client };
});
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { db.notes.push(n); return n; }) }));
vi.mock('../src/utils/companyScope.js', () => ({ accessibleCompanyIds: vi.fn(async () => ['cA']) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/finance/guards.js', async (importOriginal) => ({
  ...await importOriginal(),
  assertPeriodOpen: vi.fn(async () => {}),
}));
vi.mock('../src/controllers/finance/cashController.js', () => ({
  recordCashMovement: vi.fn(async (_tx, m) => { const row = { id: id('cash'), ...m }; db.cash.push(row); return row; }),
}));
vi.mock('../src/services/finance/ledger.service.js', () => ({
  converterFor: vi.fn(async (_c, target) => ({ currency: target || 'TZS', convert: (amount) => amount })),
}));

// Treasury on or off for the company (Settings → Modules).
const treasury = vi.hoisted(() => ({ on: false }));
vi.mock('../src/services/treasury/access.js', async (importOriginal) => ({
  ...await importOriginal(),
  treasuryOn: vi.fn(async () => treasury.on),
}));

const svc = await import('../src/services/payments/paymentRequest.service.js');
const chain = await import('../src/services/approvals/chain.service.js');

const u = (uid, role) => ({ id: uid, role, firstName: uid, lastName: '', email: `${uid}@x`, companyId: 'cA', isActive: true });
const people = {
  clerk: u('clerk', 'COMPLIANCE_OFFICER'), fm: u('fm', 'FINANCE_MANAGER'), gcfo: u('gcfo', 'GCFO'), fo: u('fo', 'FINANCE_OFFICER'),
  boss: u('boss', 'GENERAL_MANAGER'), sa: u('sa', 'SUPER_ADMIN'),
};
const notesTo = (uid) => db.notes.filter((n) => n.userId === uid);
const actions = (rid) => db.history.filter((h) => h.requestId === rid).map((h) => h.action);

const raise = (extra = {}) => svc.createPaymentRequest({
  companyId: 'cA', category: 'COMPLIANCE_RENEWAL', source: { type: 'COMPLIANCE_DOCUMENT', id: 'doc1', label: 'T 123 ABC · Road licence' },
  description: 'Road licence renewal', amount: 500000, payee: 'TRA', actor: people.clerk, ...extra,
});

beforeEach(() => {
  db.settings.clear(); db.requests.clear(); db.executions.clear();
  for (const k of ['history', 'approvals', 'reversals', 'docs', 'comments', 'cash', 'notes']) db[k].length = 0;
  db.users = Object.values(people);
});

describe('pure status helpers', () => {
  it('shows the renewal stage once there is one, and who acts next', () => {
    const paid = { status: 'PAID', riskFlags: { sourceType: 'COMPLIANCE_DOCUMENT' } };
    expect(svc.renewalStage(paid, [])).toBeNull();
    expect(svc.renewalStage(paid, [{ action: 'RENEWAL_STARTED' }])).toBe('RENEWAL_IN_PROGRESS');
    expect(svc.renewalStage(paid, [], { verificationStatus: 'PENDING' })).toBe('PENDING_VERIFICATION');
    expect(svc.renewalStage(paid, [], { verificationStatus: 'VERIFIED' })).toBe('RENEWED');
    expect(svc.renewalStage(paid, [], { verificationStatus: 'REJECTED' })).toBe('DOCUMENT_REJECTED');
    expect(svc.displayStatus(paid, 'RENEWED')).toEqual({ code: 'RENEWED', label: 'Renewed' });
    expect(svc.displayStatus({ status: 'PARTIALLY_PAID' })).toEqual({ code: 'PARTIALLY_PAID', label: 'Partially paid' });
    expect(svc.pendingOwner(paid, null, null).who).toBe('Compliance');
    expect(svc.pendingOwner(paid, null, 'PENDING_VERIFICATION').who).toBe('Compliance Manager');
    expect(svc.pendingOwner({ status: 'APPROVED' }, null).who).toBe('Finance');
    expect(svc.pendingOwner({ status: 'RETURNED' }, null).who).toBe('Requester');
    expect(svc.renewedDocumentId([{ action: 'RENEWAL_RECORDED', comment: 'document:d9' }])).toBe('d9');
  });
});

describe('approval under the payment chain', () => {
  it('snapshots the default levels, then Finance Manager and GCFO approve in turn', async () => {
    const r = await raise();
    expect(r.number).toMatch(/^PR-\d{4}-00001$/);
    expect(r.status).toBe('SUBMITTED');
    expect(r.riskFlags.chain).toHaveLength(2);
    expect(r.riskFlags.department).toBe('COMPLIANCE');
    expect(actions(r.id)).toEqual(['CREATE', 'SUBMIT']);
    expect(notesTo('fm').some((n) => n.severity === 'ACTION_REQUIRED')).toBe(true);
    expect(notesTo('clerk')).toHaveLength(0);

    await expect(svc.approvePaymentRequest(r.id, people.gcfo)).rejects.toThrow(/waiting for/);
    const one = await svc.approvePaymentRequest(r.id, people.fm);
    expect(one.status).toBe('SUBMITTED');
    await expect(svc.approvePaymentRequest(r.id, people.fm)).rejects.toThrow(/already approved/);
    const two = await svc.approvePaymentRequest(r.id, people.gcfo);
    expect(two.status).toBe('APPROVED');
    expect(actions(r.id)).toEqual(['CREATE', 'SUBMIT', 'APPROVE_STEP', 'APPROVE_STEP', 'APPROVED']);
    expect(db.approvals.map((a) => a.stage)).toEqual(['FINANCE_MANAGER', 'FINAL_APPROVAL']);
    expect(notesTo('fo').some((n) => n.title.startsWith('To pay'))).toBe(true);
    expect(notesTo('clerk').some((n) => n.title.startsWith('Payment request approved'))).toBe(true);
  });

  it('numbers requests in sequence', async () => {
    await raise();
    const b = await raise({ source: { type: 'COMPLIANCE_DOCUMENT', id: 'doc2' } });
    expect(b.number.endsWith('00002')).toBe(true);
  });

  it('a requester cannot approve their own request', async () => {
    const r = await svc.createPaymentRequest({ companyId: 'cA', category: 'GENERAL', description: 'Courier', amount: 1000, actor: people.fm });
    await expect(svc.approvePaymentRequest(r.id, people.fm)).rejects.toThrow(/requested yourself/);
  });

  it('uses the department chain over the company one', async () => {
    await chain.saveChain('cA', { currency: null, bands: [{ upTo: null, levels: [{ roles: ['GENERAL_MANAGER'], userIds: [] }] }], emergency: { roles: [], userIds: [] } }, people.sa, { kind: 'payment', department: 'COMPLIANCE' });
    const r = await raise();
    expect(r.riskFlags.chain).toHaveLength(1);
    const done = await svc.approvePaymentRequest(r.id, people.boss);
    expect(done.status).toBe('APPROVED');
    const g = await svc.createPaymentRequest({ companyId: 'cA', category: 'GENERAL', description: 'Courier', amount: 1000, actor: people.clerk });
    expect(g.riskFlags.chain).toHaveLength(2);
  });

  it('an emergency approver completes an emergency request and the skipped level hears of it', async () => {
    await chain.saveChain('cA', { currency: null, bands: [{ upTo: null, levels: [{ roles: ['FINANCE_MANAGER'], userIds: [] }, { roles: ['GCFO'], userIds: [] }] }], emergency: { roles: [], userIds: ['boss'] } }, people.sa, { kind: 'payment' });
    const r = await raise({ isEmergency: true });
    expect(r.priority).toBe('CRITICAL');
    expect(notesTo('boss').some((n) => n.title.startsWith('Emergency payment request'))).toBe(true);
    const done = await svc.approvePaymentRequest(r.id, people.boss);
    expect(done.status).toBe('APPROVED');
    expect(actions(r.id)).toContain('APPROVE_EMERGENCY');
    expect(notesTo('fm').some((n) => n.title.startsWith('Emergency payment approved'))).toBe(true);
  });

  it('an additional request is escalated one band', async () => {
    await chain.saveChain('cA', { currency: 'TZS', bands: [
      { upTo: 1_000_000, levels: [{ roles: ['FINANCE_MANAGER'], userIds: [] }] },
      { upTo: null, levels: [{ roles: ['FINANCE_MANAGER'], userIds: [] }, { roles: ['GCFO'], userIds: [] }] },
    ], emergency: { roles: [], userIds: [] } }, people.sa, { kind: 'payment' });
    expect((await raise()).riskFlags.chain).toHaveLength(1);
    await expect(raise()).rejects.toMatchObject({ statusCode: 409 });
    expect((await raise({ additional: true })).riskFlags.chain).toHaveLength(2);
  });

  it('returned requests go back to the requester and can be resubmitted; rejection needs a reason', async () => {
    const r = await raise();
    const back = await svc.returnPaymentRequest(r.id, people.fm, { reason: 'Attach the quotation' });
    expect(back.status).toBe('RETURNED');
    expect(notesTo('clerk').some((n) => n.title.startsWith('Payment request returned'))).toBe(true);
    const again = await svc.resubmitPaymentRequest(r.id, people.clerk, { amount: 450000 });
    expect(again.status).toBe('SUBMITTED');
    expect(Number(again.totalAmount)).toBe(450000);
    // A fresh round: the Finance Manager is asked again.
    expect((await svc.approvePaymentRequest(r.id, people.fm)).status).toBe('SUBMITTED');
    await expect(svc.returnPaymentRequest(r.id, people.gcfo, { reject: true })).rejects.toThrow(/reason/);
    expect((await svc.returnPaymentRequest(r.id, people.gcfo, { reject: true, reason: 'Not needed' })).status).toBe('REJECTED');
  });
});

describe('with Treasury on for the company', () => {
  afterEach(() => { treasury.on = false; });

  it('Finance verifies and schedules; only Treasury pays, through the same payment', async () => {
    treasury.on = true;
    db.users.push(u('tres', 'TREASURY'));
    const r = await raise();
    await svc.approvePaymentRequest(r.id, people.fm);
    await svc.approvePaymentRequest(r.id, people.gcfo);
    await svc.schedulePaymentRequest(r.id, people.fo, { payOn: '2026-12-20', paymentMethod: 'BANK_TRANSFER' });
    expect(notesTo('clerk').some((n) => /Verified by Finance; Treasury will pay/.test(n.message))).toBe(true);
    expect(notesTo('tres').some((n) => n.title.startsWith('To pay:') && n.link === '/treasury/queue')).toBe(true);
    await expect(svc.recordPayment(r.id, people.fo, { amount: 1000, accountId: 'bank1' })).rejects.toThrow(/Treasury pays this company/);
    await expect(svc.recordPayment(r.id, people.fo, { amount: 1000, accountId: 'bank1', viaTreasury: true })).rejects.toThrow(/Only Treasury executes/);
    const out = await svc.recordPayment(r.id, { id: 'tres', role: 'TREASURY' }, { amount: 1000, accountId: 'bank1', viaTreasury: true });
    expect(out.request.status).toBe('PARTIALLY_PAID');
  });
});

describe('Finance: schedule, pay in parts, reverse', () => {
  const approved = async (extra) => {
    const r = await raise(extra);
    await svc.approvePaymentRequest(r.id, people.fm);
    return svc.approvePaymentRequest(r.id, people.gcfo);
  };

  it('refuses to pay before approval', async () => {
    const r = await raise();
    await expect(svc.recordPayment(r.id, people.fo, { amount: 1, accountId: 'bank1' })).rejects.toThrow(/waiting for approval/);
  });

  it('schedules, pays part then the rest, with a cash movement per payment', async () => {
    const r = await approved();
    await expect(svc.schedulePaymentRequest(r.id, people.clerk, { paymentMethod: 'BANK_TRANSFER' })).rejects.toThrow(/Only Finance/);
    const s = await svc.schedulePaymentRequest(r.id, people.fo, { payOn: '2026-12-20', paymentMethod: 'BANK_TRANSFER' });
    expect(s.status).toBe('READY_FOR_PAYMENT');

    await expect(svc.recordPayment(r.id, people.fo, { amount: 600000, accountId: 'bank1' })).rejects.toThrow(/outstanding/);
    await expect(svc.recordPayment(r.id, people.fo, { amount: 100 })).rejects.toThrow(/account/);
    const part = await svc.recordPayment(r.id, people.fo, { amount: 200000, accountId: 'bank1', reference: 'TT1', bankCharges: 5000, receiptKey: 'k/proof.pdf' });
    expect(part.request.status).toBe('PARTIALLY_PAID');
    expect(Number(part.request.outstandingAmount)).toBe(300000);
    expect(db.cash.map((c) => [c.sourceType, c.direction, c.amount, c.sourceId])).toEqual([
      ['PAYMENT_REQUEST', 'OUT', 200000, part.execution.id],
      ['PAYMENT_REQUEST_CHARGES', 'OUT', 5000, part.execution.id],
    ]);
    expect(db.docs.some((d) => d.docType === 'PROOF_OF_PAYMENT')).toBe(true);
    expect(notesTo('clerk').some((n) => n.title.startsWith('Part paid'))).toBe(true);

    const rest = await svc.recordPayment(r.id, people.fo, { amount: 300000, accountId: 'bank1' });
    expect(rest.request.status).toBe('PAID');
    expect(Number(rest.request.outstandingAmount)).toBe(0);
    await expect(svc.recordPayment(r.id, people.fo, { amount: 1, accountId: 'bank1' })).rejects.toThrow(/not awaiting payment/);

    // Reverse the first payment: money comes back in, and it is part paid again.
    await expect(svc.reversePayment(part.execution.id, people.fo, { reason: 'Bounced' })).rejects.toThrow(/Finance management/);
    const rev = await svc.reversePayment(part.execution.id, people.fm, { reason: 'Bounced transfer' });
    expect(rev.status).toBe('PARTIALLY_PAID');
    expect(Number(rev.outstandingAmount)).toBe(200000);
    expect(db.cash.filter((c) => c.sourceType === 'REVERSAL').map((c) => [c.direction, c.amount])).toEqual([['IN', 200000], ['IN', 5000]]);
    expect(db.reversals).toHaveLength(1);
    await expect(svc.reversePayment(part.execution.id, people.fm, { reason: 'Again' })).rejects.toThrow(/already reversed/);
  });

  it('cancels only unpaid requests, with a reason', async () => {
    const r = await approved();
    await expect(svc.cancelPaymentRequest(r.id, people.clerk, {})).rejects.toThrow(/reason/);
    await svc.recordPayment(r.id, people.fo, { amount: 1000, accountId: 'bank1' });
    await expect(svc.cancelPaymentRequest(r.id, people.clerk, { reason: 'No longer needed' })).rejects.toThrow(/reverse the payments/);
    const other = await approved({ source: { type: 'COMPLIANCE_DOCUMENT', id: 'doc2' } });
    const c = await svc.cancelPaymentRequest(other.id, people.clerk, { reason: 'Vehicle sold' });
    expect(c.status).toBe('CANCELLED');
    const cancel = db.history.find((h) => h.requestId === other.id && h.action === 'CANCEL');
    expect(cancel.previousStatus).toBe('APPROVED');
  });
});

describe('renewal link and sweep', () => {
  it('records the renewed document and closes the loop when it is verified', async () => {
    const r = await raise();
    await svc.approvePaymentRequest(r.id, people.fm);
    await svc.approvePaymentRequest(r.id, people.gcfo);
    await svc.recordPayment(r.id, people.fo, { amount: 500000, accountId: 'bank1' });
    await svc.recordRenewal('COMPLIANCE_DOCUMENT', 'doc1', 'doc2', people.clerk);
    expect(db.requests.get(r.id).sourceRecordId).toBe('doc2');
    // Verifying some other document does nothing.
    expect(await svc.onRenewalVerified('doc1', 'VERIFIED', people.boss)).toBe(0);
    expect(await svc.onRenewalVerified('doc2', 'VERIFIED', people.boss)).toBe(1);
    expect(actions(r.id)).toContain('RENEWAL_VERIFIED');
    expect(notesTo('clerk').some((n) => n.title.startsWith('Renewal completed'))).toBe(true);
  });

  it('escalates an approval once after the chain hours, and chases overdue payments', async () => {
    const r = await raise({ dueDate: '2026-12-02' });
    const later = new Date(Date.UTC(2026, 11, 3));
    const first = await svc.runPaymentRequestSweep({ now: later });
    expect(first.escalated).toBe(1);
    expect(actions(r.id)).toContain('ESCALATED');
    expect((await svc.runPaymentRequestSweep({ now: later })).escalated).toBe(0);

    await svc.approvePaymentRequest(r.id, people.fm);
    await svc.approvePaymentRequest(r.id, people.gcfo);
    const late = await svc.runPaymentRequestSweep({ now: later });
    expect(late.overdue).toBe(1);
    expect(notesTo('fo').some((n) => n.title.startsWith('Payment delayed'))).toBe(true);
  });
});
