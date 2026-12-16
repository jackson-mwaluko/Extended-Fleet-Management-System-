import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

/* A tiny in-memory database: just what the signing service uses. */
const db = vi.hoisted(() => ({ tables: {} }));
const files = vi.hoisted(() => new Map());

vi.mock('../src/services/storage.service.js', () => ({
  storePrivateFile: vi.fn(async ({ bucket, buffer }) => { const key = `${bucket}/${files.size + 1}.bin`; files.set(key, Buffer.from(buffer)); return { key }; }),
  readPrivateFile: vi.fn(async (key) => files.get(key) || null),
  deleteFile: vi.fn(async (key) => { files.delete(key); }),
}));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => ({ id: 'n' })) }));
const identity = vi.hoisted(() => ({ ok: true }));
vi.mock('../src/services/advance/salaryPrivacy.service.js', () => ({
  confirmIdentity: vi.fn(async () => { if (!identity.ok) throw Object.assign(new Error('That is not right.'), { statusCode: 400 }); }),
  hasPin: vi.fn(async () => true),
}));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async (u, companyId) => (u?.companyId || 'co1') === companyId),
  companyScopeWhere: vi.fn(async () => ({ companyId: { in: ['co1'] } })),
  resolveWriteCompanyId: vi.fn(async () => 'co1'),
  accessibleCompanyIds: vi.fn(async () => 'ALL'),
}));

function matches(row, where = {}) {
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return v.some((w) => matches(row, w));
    if (k === 'AND') return v.every((w) => matches(row, w));
    if (k === 'permissions') return (db.tables.stampPermission || []).filter((p) => p.stampId === row.id).some((p) => matches(p, v.some));
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v) return v.in.includes(row[k]);
      if ('not' in v) return row[k] !== v.not;
      if ('gt' in v) return row[k] > v.gt;
      if ('lt' in v) return row[k] < v.lt;
      if ('startsWith' in v) return String(row[k] || '').startsWith(v.startsWith);
      if ('has' in v) return (row[k] || []).includes(v.has);
      return true;
    }
    return (row[k] ?? null) === v;
  });
}
let seq = 0;
function table(name, { include } = {}) {
  const rows = () => (db.tables[name] ||= []);
  const withIncludes = (r, inc) => {
    if (!r || !inc) return r;
    const out = { ...r };
    if (inc.steps) out.steps = (db.tables.signStep || []).filter((s) => s.documentId === r.id).filter((s) => matches(s, inc.steps.where)).sort((a, b) => a.order - b.order);
    if (inc.placements) out.placements = (db.tables.signPlacement || []).filter((s) => s.documentId === r.id);
    return out;
  };
  const apply = (r, data) => {
    for (const [k, v] of Object.entries(data)) r[k] = v && typeof v === 'object' && 'increment' in v ? (r[k] || 0) + v.increment : v;
    r.updatedAt = new Date();
    return r;
  };
  return {
    findUnique: vi.fn(async ({ where, include: inc }) => withIncludes(rows().find((r) => matches(r, where)), inc || include)),
    findFirst: vi.fn(async ({ where, orderBy } = {}) => {
      let list = rows().filter((r) => matches(r, where));
      if (orderBy) list = [...list].reverse();
      return list[0] || null;
    }),
    findMany: vi.fn(async ({ where, include: inc } = {}) => rows().filter((r) => matches(r, where)).map((r) => withIncludes(r, inc))),
    count: vi.fn(async ({ where } = {}) => rows().filter((r) => matches(r, where)).length),
    create: vi.fn(async ({ data }) => { const r = { id: `${name}-${++seq}`, createdAt: new Date(), at: data.at || new Date(), ...data }; if (name === 'signStep') r.status ||= 'WAITING'; if (['companyStamp', 'userSignature'].includes(name)) { r.isActive ??= true; r.version ??= 1; } if (name === 'signDocument') { r.status ||= 'DRAFT'; r.version ||= 1; r.mode ||= 'SEQUENTIAL'; r.priority ||= 'NORMAL'; } rows().push(r); return r; }),
    createMany: vi.fn(async ({ data }) => { data.forEach((d) => rows().push({ id: `${name}-${++seq}`, ...d })); return { count: data.length }; }),
    update: vi.fn(async ({ where, data }) => apply(rows().find((r) => matches(r, where)), data)),
    updateMany: vi.fn(async ({ where, data }) => { const list = rows().filter((r) => matches(r, where)); list.forEach((r) => apply(r, data)); return { count: list.length }; }),
    deleteMany: vi.fn(async ({ where }) => { const keep = rows().filter((r) => !matches(r, where)); const n = rows().length - keep.length; db.tables[name] = keep; return { count: n }; }),
  };
}
const prismaMock = vi.hoisted(() => ({}));
vi.mock('../src/config/prisma.js', () => ({ default: prismaMock }));

const signing = await import('../src/services/docCentre/signing.service.js');
const stamps = await import('../src/services/docCentre/stamps.service.js');
const { notify } = await import('../src/services/notification.service.js');

const ink = (stroke = '#123') => sharp({ create: { width: 400, height: 160, channels: 3, background: '#ffffff' } })
  .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160"><circle cx="200" cy="80" r="60" stroke="${stroke}" stroke-width="10" fill="none"/></svg>`) }])
  .png().toBuffer();

async function pdfFile() {
  const d = await PDFDocument.create();
  d.addPage([595, 842]).drawText('Agreement', { x: 50, y: 780 });
  return { buffer: Buffer.from(await d.save()), originalname: 'Agreement.pdf', mimetype: 'application/pdf' };
}

const users = {
  req: { id: 'u-req', firstName: 'Rita', lastName: 'Requester', role: 'FINANCE_OFFICER', companyId: 'co1', isActive: true, jobTitle: 'Finance Officer' },
  gm: { id: 'u-gm', firstName: 'Gabe', lastName: 'Manager', role: 'GENERAL_MANAGER', companyId: 'co1', isActive: true, jobTitle: 'General Manager' },
  hr: { id: 'u-hr', firstName: 'Hana', lastName: 'HR', role: 'HR_MANAGER', companyId: 'co1', isActive: true, departmentId: 'd-hr', jobTitle: 'HR Manager' },
  out: { id: 'u-out', firstName: 'Olga', lastName: 'Outsider', role: 'EMPLOYEE', companyId: 'co2', isActive: true },
  ops: { id: 'u-ops', firstName: 'Omari', lastName: 'Ops', role: 'OPERATIONS_MANAGER', companyId: 'co1', isActive: true },
};
const reqOf = (u) => ({ user: { ...u }, headers: {}, get: () => 'vitest', ip: '1.2.3.4' });

beforeEach(() => {
  db.tables = { user: Object.values(users).map((u) => ({ ...u })), company: [{ id: 'co1', name: 'Test Co', code: 'TC' }], department: [{ id: 'd-hr', name: 'HR' }] };
  files.clear();
  seq = 0;
  identity.ok = true;
  for (const t of ['signDocument', 'signStep', 'signPlacement', 'signEvent', 'userSignature', 'companyStamp', 'stampPermission', 'user', 'company', 'department', 'signDelegation']) prismaMock[t] = table(t);
  prismaMock.$executeRaw = vi.fn(async () => 1);
  prismaMock.$transaction = vi.fn(async (fn) => fn(prismaMock));
  vi.mocked(notify).mockClear();
});

async function setUp() {
  await stamps.saveSignature('u-gm', { dataUrl: `data:image/png;base64,${(await ink()).toString('base64')}`, pin: '1357' });
  const hrUser = { ...users.hr, actualRole: 'HR_MANAGER' };
  const stamp = await stamps.createStamp(hrUser, 'co1', { name: 'Official stamp', type: 'OFFICIAL' }, { buffer: await ink('#0033aa'), mimetype: 'image/png' });
  await stamps.grantStamp(hrUser, stamp.id, { subjectType: 'DEPARTMENT', subjectId: 'd-hr' });
  const doc = await signing.createDraft(reqOf(users.req), await pdfFile(), { title: 'Supply agreement' });
  await signing.updateDraft(reqOf(users.req), doc.id, {
    steps: [{ signerId: 'u-gm', action: 'SIGN' }, { signerId: 'u-hr', action: 'STAMP' }],
    placements: [
      { step: 0, kind: 'SIGNATURE', page: 1, x: 0.1, y: 0.8, width: 0.3, height: 0.1 },
      { step: 1, kind: 'STAMP', page: 1, x: 0.6, y: 0.75, width: 0.25, height: 0.15 },
    ],
  });
  return { doc, stamp };
}

describe('pure rules', () => {
  it('works out the status and who is next', () => {
    const s = (order, status, action = 'SIGN') => ({ id: `s${order}`, order, status, action });
    expect(signing.statusFor([s(1, 'WAITING'), s(2, 'WAITING')])).toBe('AWAITING_SIGNATURE');
    expect(signing.statusFor([s(1, 'DONE'), s(2, 'PENDING')])).toBe('PARTIALLY_SIGNED');
    expect(signing.statusFor([s(1, 'DONE'), s(2, 'PENDING', 'STAMP')])).toBe('AWAITING_STAMP');
    expect(signing.statusFor([s(1, 'DONE'), s(2, 'DONE')])).toBe('COMPLETED');
    expect(signing.nextPending({ mode: 'SEQUENTIAL' }, [s(1, 'DONE'), s(2, 'WAITING'), s(3, 'WAITING')]).map((x) => x.id)).toEqual(['s2']);
    expect(signing.nextPending({ mode: 'PARALLEL' }, [s(1, 'DONE'), s(2, 'WAITING'), s(3, 'WAITING')]).map((x) => x.id)).toEqual(['s2', 's3']);
    expect(signing.newVerifyCode()).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
  });
});

describe('stamps', () => {
  it('only Super Admin and HR Manager (by their own role) manage stamps', async () => {
    expect(stamps.canManageStamps({ role: 'HR_MANAGER', actualRole: 'HR_OFFICER' })).toBe(false);
    expect(stamps.canManageStamps({ role: 'SUPER_ADMIN' })).toBe(true);
    await expect(stamps.createStamp({ ...users.gm }, 'co1', { name: 'X' }, null)).rejects.toThrow(/Super Admin or HR Manager/);
  });
});

describe('a sequential signing request', () => {
  it('goes from draft to sealed, verifiable PDF', async () => {
    const { doc, stamp } = await setUp();
    expect(doc.number).toBe(`DOC-TC-${new Date().getUTCFullYear()}-000001`);

    await signing.submit(reqOf(users.req), doc.id);
    let steps = db.tables.signStep;
    expect(steps.map((s) => s.status)).toEqual(['PENDING', 'WAITING']);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-gm', link: `/doc-centre/documents/${doc.id}` }));

    // Not the HR manager's turn yet.
    await expect(signing.act(reqOf(users.hr), doc.id, { decision: 'COMPLETE', pin: '1' })).rejects.toThrow(/not your turn/);

    // A wrong PIN stops the signature.
    identity.ok = false;
    await expect(signing.act(reqOf(users.gm), doc.id, { decision: 'COMPLETE', pin: '0000' })).rejects.toThrow(/not right/);
    identity.ok = true;

    const afterSign = await signing.act(reqOf(users.gm), doc.id, { decision: 'COMPLETE', pin: '1357' });
    expect(afterSign.status).toBe('AWAITING_STAMP');
    steps = db.tables.signStep;
    expect(steps.map((s) => s.status)).toEqual(['DONE', 'PENDING']);

    const done = await signing.act(reqOf(users.hr), doc.id, { decision: 'COMPLETE', pin: '1357', stampId: stamp.id });
    expect(done.status).toBe('COMPLETED');
    expect(done.finalHash).toMatch(/^[a-f0-9]{64}$/);
    expect(done.verifyCode).toBeTruthy();

    // The record is complete and its chain unbroken.
    const d = await signing.detail({ ...users.req }, doc.id);
    expect(d.recordIntact).toBe(true);
    expect(d.events.map((e) => e.action)).toEqual(['CREATED', 'UPDATED', 'SUBMITTED', 'SIGNED', 'STAMPED', 'COMPLETED']);

    // The signed copy: one more page (the certificate), and it checks out publicly.
    const signed = await signing.file(reqOf(users.req), doc.id, 'final');
    expect((await PDFDocument.load(signed.bytes)).getPageCount()).toBe(2);
    expect((await signing.checkCopy(done.verifyCode, signed.bytes)).matches).toBe(true);
    expect((await signing.checkCopy(done.verifyCode, Buffer.concat([signed.bytes, Buffer.from(' ')]))).matches).toBe(false);
    const pub = await signing.verifyInfo(done.verifyCode.toLowerCase());
    expect(pub).toMatchObject({ valid: true, title: 'Supply agreement', company: 'Test Co' });
    expect(pub.signatures.map((s) => s.name)).toEqual(['Gabe Manager', 'Hana HR']);

    // Nothing stored is readable without the key.
    for (const buf of files.values()) expect(buf.subarray(0, 4).toString()).toBe('DCV1');
  });

  it('refuses a stamp signer who may not use any stamp', async () => {
    const { doc } = await setUp();
    await expect(signing.updateDraft(reqOf(users.req), doc.id, { steps: [{ signerId: 'u-gm', action: 'STAMP' }], placements: [] }))
      .rejects.toThrow(/not allowed to use any/);
  });

  it('refuses signers from another company and boxes off the page', async () => {
    const { doc } = await setUp();
    await expect(signing.updateDraft(reqOf(users.req), doc.id, { steps: [{ signerId: 'u-out', action: 'SIGN' }] })).rejects.toThrow(/does not work for/);
    await expect(signing.updateDraft(reqOf(users.req), doc.id, { steps: [{ signerId: 'u-gm', action: 'SIGN' }], placements: [{ step: 0, kind: 'SIGNATURE', page: 1, x: 0.9, y: 0.1, width: 0.3, height: 0.1 }] })).rejects.toThrow(/outside the page/);
    await expect(signing.updateDraft(reqOf(users.req), doc.id, { steps: [{ signerId: 'u-gm', action: 'SIGN' }], placements: [{ step: 0, kind: 'SIGNATURE', page: 2, x: 0.1, y: 0.1, width: 0.3, height: 0.1 }] })).rejects.toThrow(/page the document does not have/);
  });

  it('a return goes back to the requester, who can send it again from a clean copy', async () => {
    const { doc } = await setUp();
    await signing.submit(reqOf(users.req), doc.id);
    await signing.act(reqOf(users.gm), doc.id, { decision: 'COMPLETE', pin: '1357' });
    await expect(signing.act(reqOf(users.hr), doc.id, { decision: 'RETURN' })).rejects.toThrow(/what needs to change/);
    const returned = await signing.act(reqOf(users.hr), doc.id, { decision: 'RETURN', comment: 'Wrong date on page 1' });
    expect(returned.status).toBe('RETURNED');
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-req', title: 'Document returned to you' }));

    const again = await signing.submit(reqOf(users.req), doc.id);
    expect(again.status).toBe('AWAITING_SIGNATURE');
    expect(again.workingKey).toBe(again.originalKey);
    expect(db.tables.signStep.map((s) => s.status)).toEqual(['PENDING', 'WAITING']);
  });

  it('keeps documents away from people not on them, and hides confidential titles publicly', async () => {
    const { doc, stamp } = await setUp();
    await expect(signing.detail({ ...users.out }, doc.id)).rejects.toThrow(/not found/);
    await signing.updateDraft(reqOf(users.req), doc.id, { confidential: true });
    await signing.submit(reqOf(users.req), doc.id);
    // The GM is a signer, so they still see it; another overseer would not.
    await expect(signing.detail({ id: 'u-other-gm', role: 'GENERAL_MANAGER' }, doc.id)).rejects.toThrow(/not found/);
    await signing.act(reqOf(users.gm), doc.id, { decision: 'COMPLETE', pin: '1357' });
    const done = await signing.act(reqOf(users.hr), doc.id, { decision: 'COMPLETE', pin: '1357', stampId: stamp.id });
    const pub = await signing.verifyInfo(done.verifyCode);
    expect(pub.title).toBeNull();
    expect(pub.signatures).toBe(2);
  });
});

describe('choosing signers and people to keep informed with the upload', () => {
  it('saves the signers (form fields arrive as JSON text) and the people kept informed, who can open it and hear how it goes', async () => {
    const doc = await signing.createDraft(reqOf(users.req), await pdfFile(), {
      title: 'Lease', steps: JSON.stringify([{ signerId: 'u-gm', action: 'SIGN' }]), watchers: JSON.stringify(['u-hr', 'u-req']),
    });
    // The sender is never on their own list.
    expect(doc.watcherIds).toEqual(['u-hr']);
    expect(db.tables.signStep.filter((s) => s.documentId === doc.id).map((s) => [s.signerId, s.action, s.order])).toEqual([['u-gm', 'SIGN', 1]]);

    // The one kept informed may open it (even confidential), and sees it in their list.
    await signing.updateDraft(reqOf(users.req), doc.id, { confidential: true, steps: [{ signerId: 'u-gm', action: 'SIGN' }], placements: [{ step: 0, kind: 'SIGNATURE', page: 1, x: 0.1, y: 0.8, width: 0.3, height: 0.1 }] });
    const seen = await signing.detail({ ...users.hr }, doc.id);
    expect(seen.me.isWatcher).toBe(true);
    expect(seen.watchers).toEqual([{ id: 'u-hr', name: 'Hana HR' }]);
    expect(signing.involves('u-hr').OR).toContainEqual({ watcherIds: { has: 'u-hr' } });

    vi.mocked(notify).mockClear();
    await signing.submit(reqOf(users.req), doc.id);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-hr', title: 'Sent for signing' }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-gm', title: expect.stringMatching(/signature is needed/) }));

    await stamps.saveSignature('u-gm', { dataUrl: `data:image/png;base64,${(await ink()).toString('base64')}`, pin: '1357' });
    vi.mocked(notify).mockClear();
    await signing.act(reqOf(users.gm), doc.id, { decision: 'COMPLETE', pin: '1357' });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-hr', title: 'Document fully signed' }));
  });

  it('refuses people to keep informed from another company, and changes the list on a draft', async () => {
    await expect(signing.createDraft(reqOf(users.req), await pdfFile(), { title: 'X', watchers: JSON.stringify(['u-out']) })).rejects.toThrow(/does not work for/);
    await expect(signing.createDraft(reqOf(users.req), await pdfFile(), { title: 'X', steps: 'not json' })).rejects.toThrow(/could not be read/);
    const doc = await signing.createDraft(reqOf(users.req), await pdfFile(), { title: 'Y' });
    expect(doc.watcherIds).toEqual([]);
    const after = await signing.updateDraft(reqOf(users.req), doc.id, { watchers: ['u-gm'] });
    expect(after.watcherIds).toEqual(['u-gm']);
  });
});

describe('finding people to sign or keep informed', () => {
  it('lists people for an account with no company of its own (a group-wide admin), and in the company being worked in', async () => {
    const admin = { id: 'u-sa', role: 'SUPER_ADMIN', companyId: null, isActive: true };
    const all = await signing.people(admin, {});
    expect(all.map((p) => p.name)).toEqual(expect.arrayContaining(['Gabe Manager', 'Hana HR']));
    const inCompany = await signing.people(admin, { q: 'gabe' }, { actingCompanyId: 'co1' });
    expect(inCompany.map((p) => p.id)).toContain('u-gm');
  });
});

describe('everyone on a document hears how it goes', () => {
  const told = (userId) => vi.mocked(notify).mock.calls.map(([n]) => n).filter((n) => n.userId === userId);

  it('a signature: the sender and the people kept informed see the progress, and the signer gets a confirmation', async () => {
    const { doc } = await setUp();
    await signing.updateDraft(reqOf(users.req), doc.id, { watchers: ['u-ops'] });
    await signing.submit(reqOf(users.req), doc.id);
    vi.mocked(notify).mockClear();
    await signing.act(reqOf(users.gm), doc.id, { decision: 'COMPLETE', pin: '1357' });
    expect(told('u-req')).toEqual([expect.objectContaining({ title: 'Document signed', message: expect.stringContaining('(1 of 2 done)') })]);
    expect(told('u-ops')).toEqual([expect.objectContaining({ title: 'Document signed', message: expect.stringContaining('Gabe Manager signed') })]);
    expect(told('u-gm')).toEqual([expect.objectContaining({ title: 'You signed a document' })]);
    expect(told('u-hr')).toEqual([expect.objectContaining({ title: expect.stringMatching(/stamp is needed/) })]);
  });

  it('a rejection: the sender, the other signers and the people kept informed are told, with the reason', async () => {
    const { doc } = await setUp();
    await signing.updateDraft(reqOf(users.req), doc.id, { watchers: ['u-ops'] });
    await signing.submit(reqOf(users.req), doc.id);
    vi.mocked(notify).mockClear();
    await signing.act(reqOf(users.gm), doc.id, { decision: 'REJECT', comment: 'Wrong supplier', pin: '1357' });
    for (const id of ['u-req', 'u-ops', 'u-hr']) {
      expect(told(id)).toEqual([expect.objectContaining({ title: 'Document rejected', message: expect.stringContaining('“Wrong supplier”') })]);
    }
    expect(told('u-gm')).toEqual([expect.objectContaining({ title: 'You rejected a document' })]);
  });

  it('a return: the other signers know it is paused until it comes back', async () => {
    const { doc } = await setUp();
    await signing.submit(reqOf(users.req), doc.id);
    vi.mocked(notify).mockClear();
    await signing.act(reqOf(users.gm), doc.id, { decision: 'RETURN', comment: 'Fix the date', pin: '1357' });
    expect(told('u-req')).toEqual([expect.objectContaining({ title: 'Document returned to you', message: expect.stringContaining('“Fix the date”') })]);
    expect(told('u-hr')).toEqual([expect.objectContaining({ title: 'Signing paused: document returned' })]);
  });
});
