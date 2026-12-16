import { describe, it, expect, vi, beforeEach } from 'vitest';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { memoryPrisma } from './helpers/memoryPrisma.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../src/config/prisma.js', () => ({ get default() { return holder.db; } }));
const files = vi.hoisted(() => new Map());
vi.mock('../src/services/storage.service.js', () => ({
  storePrivateFile: vi.fn(async ({ bucket, buffer }) => { const key = `${bucket}/${files.size + 1}-${Math.random()}`; files.set(key, buffer); return { key }; }),
  readPrivateFile: vi.fn(async (key) => files.get(key) || null),
  deleteFile: vi.fn(async (key) => { files.delete(key); }),
}));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => ({ id: 'n' })) }));
const mail = vi.hoisted(() => ({ sent: [] }));
vi.mock('../src/services/email.service.js', () => ({ sendEmail: vi.fn(async (m) => { mail.sent.push(m); return { ok: true }; }) }));
const identity = vi.hoisted(() => ({ ok: true }));
vi.mock('../src/services/advance/salaryPrivacy.service.js', () => ({
  confirmIdentity: vi.fn(async () => { if (!identity.ok) throw Object.assign(new Error('That is not right.'), { statusCode: 400 }); }),
  hasPin: vi.fn(async () => true),
}));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async (u, companyId) => (u?.companyId || 'co1') === companyId),
  companyScopeWhere: vi.fn(async () => ({ companyId: { in: ['co1'] } })),
  resolveWriteCompanyId: vi.fn(async () => 'co1'),
}));
// The modules' own checks and PDFs.
const mod = vi.hoisted(() => ({ invoice: { id: 'inv1', companyId: 'co1', number: 'INV-7', customerName: 'Acme', status: 'DRAFT' } }));
vi.mock('../src/controllers/workshop/procurementController.js', () => ({ assertView: vi.fn(), inScope: vi.fn(async (_r, row) => row), inPurchaseScope: vi.fn() }));
vi.mock('../src/controllers/sheq/incidentReportController.js', () => ({ openable: vi.fn(), incidentReportFile: vi.fn() }));
vi.mock('../src/services/procurement/purchaseOrderPdf.service.js', () => ({ purchaseOrderPdf: vi.fn() }));
vi.mock('../src/services/finance/guards.js', () => ({ loadOwned: vi.fn(async () => mod.invoice) }));
vi.mock('../src/services/finance/invoicePdf.service.js', () => ({ invoicePdf: vi.fn(async () => ({ buffer: mod.pdf })) }));

const signing = await import('../src/services/docCentre/signing.service.js');
const stamps = await import('../src/services/docCentre/stamps.service.js');
const delegation = await import('../src/services/docCentre/delegation.service.js');
const sources = await import('../src/services/docCentre/sources.service.js');

const U = {
  req: { id: 'u-req', firstName: 'Rita', lastName: 'Requester', role: 'FINANCE_OFFICER', companyId: 'co1', isActive: true, jobTitle: 'Finance Officer' },
  gm: { id: 'u-gm', firstName: 'Gabe', lastName: 'Manager', role: 'GENERAL_MANAGER', companyId: 'co1', isActive: true, jobTitle: 'General Manager' },
  dep: { id: 'u-dep', firstName: 'Dina', lastName: 'Deputy', role: 'OPERATIONS_MANAGER', companyId: 'co1', isActive: true, jobTitle: 'Operations Manager' },
  sa: { id: 'u-sa', firstName: 'Sam', lastName: 'Admin', role: 'SUPER_ADMIN', companyId: 'co1', isActive: true },
};
const reqOf = (u, body = {}) => ({ user: { ...u }, body, headers: {}, get: () => 'vitest', ip: '9.9.9.9' });

async function inkUrl() {
  const png = await sharp({ create: { width: 300, height: 120, channels: 3, background: '#ffffff' } })
    .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120"><path d="M10 90 C60 10 120 110 290 30" stroke="#123" stroke-width="7" fill="none"/></svg>') }]).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}
async function pdfFile() {
  const d = await PDFDocument.create();
  d.addPage([595, 842]).drawText('Contract', { x: 50, y: 780 });
  return { buffer: Buffer.from(await d.save()), originalname: 'Contract.pdf', mimetype: 'application/pdf' };
}
const box = (step) => ({ step, kind: 'SIGNATURE', page: 1, x: 0.1, y: 0.7 + step * 0.1, width: 0.3, height: 0.08 });
async function sent(steps) {
  const doc = await signing.createDraft(reqOf(U.req), await pdfFile(), { title: 'Supply contract' });
  await signing.updateDraft(reqOf(U.req), doc.id, { steps, placements: steps.map((_s, i) => box(i)) });
  await signing.submit(reqOf(U.req), doc.id);
  return doc;
}

beforeEach(async () => {
  vi.clearAllMocks();
  files.clear();
  mail.sent = [];
  identity.ok = true;
  holder.db = memoryPrisma({
    relations: {
      signDocument: { steps: ['signStep', 'documentId'], placements: ['signPlacement', 'documentId'], events: ['signEvent', 'documentId'] },
      signStep: { document: ['signDocument', 'documentId', 'one'] },
      companyStamp: { permissions: ['stampPermission', 'stampId'] },
    },
    defaults: {
      signDocument: { status: 'DRAFT', mode: 'SEQUENTIAL', priority: 'NORMAL', version: 1, confidential: false, legalHold: false, disposedAt: null },
      signStep: { status: 'WAITING', externalOtpTries: 0, actedById: null, signerId: null },
      userSignature: { isActive: true },
      signDelegation: { revokedAt: null },
    },
  });
  holder.db.tables.user = Object.values(U).map((u) => ({ ...u }));
  holder.db.tables.company = [{ id: 'co1', name: 'Test Co', code: 'TC' }];
  mod.pdf = (await pdfFile()).buffer;
  mod.invoice = { id: 'inv1', companyId: 'co1', number: 'INV-7', customerName: 'Acme', status: 'DRAFT' };
  for (const u of [U.gm, U.dep]) await stamps.saveSignature(u.id, { dataUrl: await inkUrl(), pin: '1357' });
});

describe('signing for someone (delegation)', () => {
  it('lets the deputy sign the manager\'s step, marked "for", while it lasts', async () => {
    await delegation.create(reqOf(U.gm), { delegateId: 'u-dep', endsAt: new Date(Date.now() + 7 * 86400000).toISOString(), reason: 'Leave' });
    const doc = await sent([{ signerId: 'u-gm', action: 'SIGN' }]);

    const mine = await signing.listDocuments(U.dep, { box: 'awaiting' });
    expect(mine.rows.map((r) => [r.id, r.myTurnFor])).toEqual([[doc.id, 'Gabe Manager']]);
    const d = await signing.detail(U.dep, doc.id);
    expect(d.me.step.onBehalfOf).toBe('Gabe Manager');

    const done = await signing.act(reqOf(U.dep), doc.id, { decision: 'COMPLETE', pin: '1' });
    expect(done.status).toBe('COMPLETED');
    const step = holder.db.tables.signStep.find((s) => s.documentId === doc.id);
    expect(step).toMatchObject({ signerId: 'u-gm', actedById: 'u-dep', designation: 'General Manager' });
    const ev = holder.db.tables.signEvent.find((e) => e.documentId === doc.id && e.action === 'SIGNED');
    expect(ev.detail.onBehalfOf.name).toBe('Gabe Manager');
    const pub = await signing.verifyInfo(done.verifyCode);
    expect(pub.signatures[0].name).toBe('Dina Deputy for Gabe Manager');
    // The deputy can still open what they signed.
    expect((await signing.detail(U.dep, doc.id)).status).toBe('COMPLETED');
  });

  it('stops when ended, and checks who may set it up and for how long', async () => {
    const del = await delegation.create(reqOf(U.gm), { delegateId: 'u-dep', endsAt: new Date(Date.now() + 86400000).toISOString() });
    await expect(delegation.create(reqOf(U.gm), { delegateId: 'u-sa', endsAt: new Date(Date.now() + 86400000).toISOString() })).rejects.toThrow(/already signs/);
    await expect(delegation.create(reqOf(U.dep), { userId: 'u-gm', delegateId: 'u-sa', endsAt: new Date(Date.now() + 86400000).toISOString() })).rejects.toThrow(/Only the Super Admin/);
    await expect(delegation.create(reqOf(U.req), { delegateId: 'u-dep', endsAt: new Date(Date.now() + 100 * 86400000).toISOString() })).rejects.toThrow(/At most 90 days/);
    await delegation.revoke(reqOf(U.gm), del.id);
    const doc = await sent([{ signerId: 'u-gm', action: 'SIGN' }]);
    await expect(signing.act(reqOf(U.dep), doc.id, { decision: 'COMPLETE', pin: '1' })).rejects.toThrow(/not found/);
    expect((await delegation.list(U.dep)).received[0].state).toBe('ENDED');
  });
});

describe('signers outside the company', () => {
  const tokenFrom = (m) => /\/sign\/([A-Za-z0-9_-]+)/.exec(m.text)[1];
  const codeFrom = (m) => /is (\d{6})/.exec(m.text)[1];

  it('get a link by email, confirm with a code, and sign; then the next signer is told', async () => {
    const doc = await sent([{ external: { name: 'Juma Supplier', email: 'Juma@Supplier.co.tz' }, action: 'SIGN', designation: 'Director, Supplier Ltd' }, { signerId: 'u-gm', action: 'SIGN' }]);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toBe('juma@supplier.co.tz');
    const token = tokenFrom(mail.sent[0]);
    const info = await signing.externalInfo(token);
    expect(info).toMatchObject({ title: 'Supply contract', signer: 'Juma Supplier', company: 'Test Co', from: 'Rita Requester', email: 'j•••@supplier.co.tz' });
    expect(info.boxes).toHaveLength(1);
    expect((await signing.externalFile(token)).bytes.subarray(0, 5).toString()).toBe('%PDF-');

    await expect(signing.externalAct(reqOf({}), token, { code: '000000', dataUrl: await inkUrl() })).rejects.toThrow(/Ask for a code first/);
    await signing.externalSendCode(token);
    await expect(signing.externalSendCode(token)).rejects.toThrow(/Wait a minute/);
    const code = codeFrom(mail.sent[1]);
    const wrong = code === '111111' ? '222222' : '111111';
    await expect(signing.externalAct(reqOf({}), token, { code: wrong, dataUrl: await inkUrl() })).rejects.toThrow(/4 tries left/);
    const out = await signing.externalAct(reqOf({}), token, { code, dataUrl: await inkUrl() });
    expect(out).toEqual({ status: 'SIGNED', documentStatus: 'PARTIALLY_SIGNED' });
    await expect(signing.externalInfo(token)).rejects.toThrow(/no longer valid/);

    const step = holder.db.tables.signStep.find((s) => s.documentId === doc.id && s.order === 1);
    expect(step).toMatchObject({ status: 'DONE', signerId: null, actedById: null, externalTokenHash: null });
    expect(step.externalSignatureKey).toBeTruthy();
    const ev = holder.db.tables.signEvent.find((e) => e.documentId === doc.id && e.action === 'SIGNED');
    expect(ev.detail).toMatchObject({ external: { name: 'Juma Supplier' }, codeConfirmed: true });
    const d = await signing.detail(U.req, doc.id);
    expect(d.steps[0]).toMatchObject({ signer: 'Juma Supplier', external: { email: 'juma@supplier.co.tz' } });
    expect(d.recordIntact).toBe(true);
  });

  it('can decline with a reason, which returns it to the sender; and cannot stamp', async () => {
    await expect(sent([{ external: { name: 'X', email: 'x@y.com' }, action: 'STAMP' }])).rejects.toThrow(/can only sign/);
    const doc = await sent([{ external: { name: 'Juma', email: 'j@s.co' }, action: 'SIGN' }]);
    const token = tokenFrom(mail.sent[0]);
    await signing.externalSendCode(token);
    const code = codeFrom(mail.sent[1]);
    await expect(signing.externalAct(reqOf({}), token, { code, decline: true })).rejects.toThrow(/Say why/);
    expect(await signing.externalAct(reqOf({}), token, { code, decline: true, comment: 'Wrong price on page 2' })).toMatchObject({ status: 'DECLINED', documentStatus: 'RETURNED' });
    expect((await signing.detail(U.req, doc.id)).status).toBe('RETURNED');
  });
});

describe('bulk signing', () => {
  it('signs every document waiting for me with one PIN, and reports the rest', async () => {
    const a = await sent([{ signerId: 'u-gm', action: 'SIGN' }]);
    const b = await sent([{ signerId: 'u-gm', action: 'SIGN' }, { signerId: 'u-dep', action: 'SIGN' }]);
    const c = await sent([{ signerId: 'u-dep', action: 'SIGN' }]);
    identity.ok = false;
    await expect(signing.bulkSign(reqOf(U.gm), { ids: [a.id, b.id], pin: '0' })).rejects.toThrow(/not right/);
    identity.ok = true;
    const out = await signing.bulkSign(reqOf(U.gm), { ids: [a.id, b.id, c.id], pin: '1357' });
    expect(out.signed).toBe(2);
    expect(out.results.find((r) => r.id === c.id)).toMatchObject({ ok: false });
    expect(out.results.find((r) => r.id === b.id)).toMatchObject({ ok: true, status: 'PARTIALLY_SIGNED' });
  });
});

describe('sending a record from another module', () => {
  it('waits for the record\'s approvals, then starts one signing request', async () => {
    await expect(sources.sendRecord(reqOf(U.req), 'INVOICE', 'inv1')).rejects.toThrow(/Approve the invoice first/);
    await expect(sources.sendRecord(reqOf({ ...U.req, role: 'DRIVER' }), 'INVOICE', 'inv1')).rejects.toThrow(/cannot open invoices/);
    await expect(sources.sendRecord(reqOf(U.req), 'PAYSLIP', 'x')).rejects.toThrow(/cannot be sent/);
    mod.invoice.status = 'APPROVED';
    const first = await sources.sendRecord(reqOf(U.req), 'INVOICE', 'inv1');
    expect(first.existing).toBe(false);
    const doc = holder.db.tables.signDocument.find((d) => d.id === first.id);
    expect(doc).toMatchObject({ sourceModule: 'INVOICE', sourceId: 'inv1', title: 'Invoice INV-7 · Acme', category: 'FINANCE', status: 'DRAFT' });
    expect(await sources.sendRecord(reqOf(U.req), 'INVOICE', 'inv1')).toEqual({ id: first.id, existing: true });
    expect((await sources.forRecord(U.req, 'INVOICE', 'inv1')).map((r) => r.id)).toEqual([first.id]);
    expect(await sources.forRecord(U.dep, 'INVOICE', 'inv1')).toEqual([]);
  });
});
