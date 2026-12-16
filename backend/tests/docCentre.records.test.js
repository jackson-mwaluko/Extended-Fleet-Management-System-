import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryPrisma } from './helpers/memoryPrisma.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../src/config/prisma.js', () => ({ get default() { return holder.db; } }));
const files = vi.hoisted(() => new Map());
vi.mock('../src/services/storage.service.js', () => ({
  storePrivateFile: vi.fn(async ({ bucket, buffer }) => { const key = `${bucket}/${files.size + 1}`; files.set(key, buffer); return { key }; }),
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
}));
const builderMock = vi.hoisted(() => ({ createComposed: vi.fn(async () => ({ id: 'cd1', reference: 'TC/LTR/2026/0001' })), updateComposed: vi.fn(async () => ({})) }));
vi.mock('../src/services/docCentre/builder.service.js', () => builderMock);

const corr = await import('../src/services/docCentre/correspondence.service.js');
const archive = await import('../src/services/docCentre/archive.service.js');
const { notify } = await import('../src/services/notification.service.js');

const U = {
  clerk: { id: 'u-clerk', firstName: 'Rehema', lastName: 'Clerk', role: 'EMPLOYEE', companyId: 'co1', isActive: true, departmentId: 'd-admin' },
  fin1: { id: 'u-fin1', firstName: 'Fatma', lastName: 'Finance', role: 'FINANCE_OFFICER', companyId: 'co1', isActive: true, departmentId: 'd-fin' },
  fin2: { id: 'u-fin2', firstName: 'Faraji', lastName: 'Finance', role: 'FINANCE_OFFICER', companyId: 'co1', isActive: true, departmentId: 'd-fin' },
  gm: { id: 'u-gm', firstName: 'Gabe', lastName: 'Manager', role: 'GENERAL_MANAGER', companyId: 'co1', isActive: true },
  sa: { id: 'u-sa', firstName: 'Sam', lastName: 'Admin', role: 'SUPER_ADMIN', companyId: 'co1', isActive: true },
  other: { id: 'u-x', firstName: 'Xena', lastName: 'Other', role: 'EMPLOYEE', companyId: 'co1', isActive: true },
};
const reqOf = (u) => ({ user: { ...u }, headers: {}, get: () => 'vitest', ip: '1.2.3.4' });
const pdf = (name = 'scan.pdf') => ({ buffer: Buffer.from('%PDF-1.4 scan'), originalname: name, mimetype: 'application/pdf', size: 13 });

beforeEach(() => {
  vi.clearAllMocks();
  files.clear();
  identity.ok = true;
  holder.db = memoryPrisma({
    relations: {
      correspondence: { routes: ['correspondenceRoute', 'correspondenceId'] },
      correspondenceRoute: { correspondence: ['correspondence', 'correspondenceId', 'one'] },
      signDocument: { steps: ['signStep', 'documentId'] },
    },
    defaults: {
      correspondence: { status: 'OPEN', confidential: false, legalHold: false, replyNeeded: false, disposedAt: null, ownerId: null, registeredAt: new Date() },
      correspondenceRoute: { readAt: null, acknowledgedAt: null, completedAt: null, sentAt: new Date() },
    },
  });
  holder.db.tables.user = Object.values(U).map((u) => ({ ...u, allCompanies: false }));
  holder.db.tables.company = [{ id: 'co1', name: 'Test Co', code: 'TC' }];
});

describe('the correspondence register', () => {
  it('numbers each direction on its own and keeps scans encrypted', async () => {
    const a = await corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'Invoice dispute', partyName: 'TRA', channel: 'post' }, [pdf()]);
    const b = await corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'Tender', partyName: 'TANROADS' });
    const m = await corr.register(reqOf(U.clerk), { direction: 'INTERNAL', subject: 'Office closing early' });
    const y = new Date().getUTCFullYear();
    expect([a.number, b.number, m.number]).toEqual([`TC/IN/${y}/0001`, `TC/IN/${y}/0002`, `TC/MEMO/${y}/0001`]);
    expect(a.files[0]).toMatchObject({ name: 'scan.pdf', type: 'application/pdf' });
    expect([...files.values()][0].subarray(0, 4).toString()).toBe('DCV1');
    expect((await corr.file(reqOf(U.clerk), a.id, 0)).bytes.toString()).toBe('%PDF-1.4 scan');
    await expect(corr.register(reqOf(U.clerk), { direction: 'OUTGOING', subject: 'x' })).rejects.toThrow(/Who is it to/);
    await expect(corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'x', partyName: 'y' }, [{ ...pdf('a.exe'), mimetype: 'application/x-msdownload' }])).rejects.toThrow(/PDF, PNG/);
  });

  it('keeps confidential items to the people on them and the Super Admin', async () => {
    const open = await corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'Open', partyName: 'A' });
    const secret = await corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'Secret', partyName: 'B', confidential: 'true' });
    await expect(corr.detail(reqOf(U.other), open.id)).rejects.toThrow(/not found/);
    expect((await corr.detail(reqOf(U.gm), open.id)).subject).toBe('Open');
    await expect(corr.detail(reqOf(U.gm), secret.id)).rejects.toThrow(/not found/);
    expect((await corr.detail(reqOf(U.sa), secret.id)).subject).toBe('Secret');
    const gmList = await corr.list(U.gm, {});
    expect(gmList.rows.map((r) => r.subject)).toEqual(['Open']);
  });

  it('circulates to a department, records reading, and is actioned when every action is done', async () => {
    const c = await corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'Audit queries', partyName: 'NAO', ownerId: 'u-gm' });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-gm', title: 'You are the owner of a new item' }));
    await corr.route(reqOf(U.clerk), c.id, { purpose: 'ACTION', departmentId: 'd-fin', instructions: 'Answer by Friday' });
    let d = await corr.detail(reqOf(U.clerk), c.id);
    expect(d.status).toBe('IN_PROGRESS');
    expect(d.circulation.map((r) => r.user).sort()).toEqual(['Faraji Finance', 'Fatma Finance']);
    await expect(corr.route(reqOf(U.clerk), c.id, { purpose: 'ACTION', userIds: ['u-fin1'] })).rejects.toThrow(/already have it/);

    // Opening it marks it read.
    d = await corr.detail(reqOf(U.fin1), c.id);
    expect(d.me.canComplete).toBe(true);
    expect(d.circulation.find((r) => r.user === 'Fatma Finance').readAt).toBeTruthy();
    await expect(corr.complete(reqOf(U.fin1), c.id, {})).rejects.toThrow(/note is required/);
    expect(await corr.complete(reqOf(U.fin1), c.id, { note: 'Schedules sent' })).toEqual({ allDone: false });
    expect(await corr.complete(reqOf(U.fin2), c.id, { note: 'Reconciled' })).toEqual({ allDone: true });
    d = await corr.detail(reqOf(U.clerk), c.id);
    expect(d.status).toBe('ACTIONED');
    expect(d.recordIntact).toBe(true);
    expect(d.events.map((e) => e.action)).toEqual(['REGISTERED', 'ROUTED', 'READ', 'ACTION_DONE', 'ACTION_DONE']);
  });

  it('acknowledgements, closing, and a reply marking the letter answered', async () => {
    const memo = await corr.register(reqOf(U.gm), { direction: 'INTERNAL', subject: 'New fuel policy' });
    await corr.route(reqOf(U.gm), memo.id, { purpose: 'ACKNOWLEDGE', role: 'FINANCE_OFFICER' });
    await corr.acknowledge(reqOf(U.fin1), memo.id);
    const d = await corr.detail(reqOf(U.gm), memo.id);
    expect(d.circulation.filter((r) => r.acknowledgedAt).map((r) => r.user)).toEqual(['Fatma Finance']);
    await expect(corr.acknowledge(reqOf(U.fin1), memo.id)).rejects.toThrow(/nothing for you/);
    await expect(corr.close(reqOf(U.fin1), memo.id)).rejects.toThrow(/Only its owner/);
    await corr.close(reqOf(U.gm), memo.id, { note: 'Filed' });
    await expect(corr.route(reqOf(U.gm), memo.id, { purpose: 'INFORMATION', userIds: ['u-x'] })).rejects.toThrow(/Reopen it first/);

    const letter = await corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'Rate increase', partyName: 'Puma Energy', partyReference: 'PE/22' });
    expect(await corr.startReply(reqOf(U.clerk), letter.id)).toEqual({ composedId: 'cd1' });
    expect(builderMock.updateComposed.mock.calls[0][2].values.subject).toBe('Rate increase (your ref. PE/22)');
    await corr.register(reqOf(U.clerk), { direction: 'OUTGOING', subject: 'RE: Rate increase', partyName: 'Puma Energy', inReplyToId: letter.id });
    const answered = await corr.detail(reqOf(U.clerk), letter.id);
    expect(answered.status).toBe('ACTIONED');
    expect(answered.replies).toHaveLength(1);
  });

  it('reminds people of overdue actions and replies', async () => {
    const c = await corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'Late', partyName: 'A', ownerId: 'u-gm', replyNeeded: true, dueDate: '2026-01-01' });
    await corr.route(reqOf(U.clerk), c.id, { purpose: 'ACTION', userIds: ['u-fin1'], dueDate: '2026-01-02' });
    vi.mocked(notify).mockClear();
    const out = await corr.runCorrespondenceReminders(new Date('2026-12-16T08:00:00Z'));
    expect(out).toMatchObject({ routes: 1, replies: 1, sent: 2 });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-fin1', title: 'Overdue: correspondence waiting for you' }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-gm', title: 'Reply overdue' }));
  });
});

describe('retention and the archive', () => {
  it('uses the most specific rule', () => {
    const rules = [
      { companyId: null, kind: 'SIGNED', category: '*', years: 12 },
      { companyId: null, kind: 'SIGNED', category: 'HR', years: 50 },
      { companyId: 'co1', kind: 'SIGNED', category: '*', years: 8 },
    ];
    expect(archive.yearsFor(rules, { companyId: 'co1', kind: 'SIGNED', category: 'HR' })).toBe(8);
    expect(archive.yearsFor(rules, { companyId: 'co2', kind: 'SIGNED', category: 'HR' })).toBe(50);
    expect(archive.yearsFor(rules, { companyId: 'co2', kind: 'SIGNED', category: 'LETTER' })).toBe(12);
    expect(archive.yearsFor([], { companyId: 'co2', kind: 'CORRESPONDENCE', category: 'LETTER' })).toBe(7);
    expect(archive.keepUntil(new Date('2020-02-29T00:00:00Z'), 7).toISOString().slice(0, 10)).toBe('2027-03-01');
  });

  it('only the Super Admin disposes, only when due, never on hold, and keeps the entry', async () => {
    const old = await corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'Old letter', partyName: 'A', registeredAt: '2015-01-10' }, [pdf()]);
    const fresh = await corr.register(reqOf(U.clerk), { direction: 'INCOMING', subject: 'New letter', partyName: 'B' });
    await corr.close(reqOf(U.clerk), old.id);
    await corr.close(reqOf(U.clerk), fresh.id);

    const due = await archive.list(U.sa, { kind: 'CORRESPONDENCE', due: 'true' });
    expect(due.rows.map((r) => r.title)).toEqual(['Old letter']);
    await expect(archive.dispose(reqOf(U.gm), 'CORRESPONDENCE', old.id, { reason: 'x', pin: '1' })).rejects.toThrow(/Only a Super Admin/);
    await expect(archive.dispose(reqOf(U.sa), 'CORRESPONDENCE', fresh.id, { reason: 'x', pin: '1' })).rejects.toThrow(/must be kept until/);

    await archive.setHold(reqOf(U.sa), 'CORRESPONDENCE', old.id, { hold: true, reason: 'Tax case 2026/14' });
    await expect(archive.dispose(reqOf(U.sa), 'CORRESPONDENCE', old.id, { reason: 'Past retention', pin: '1' })).rejects.toThrow(/legal hold/);
    await archive.setHold(reqOf(U.sa), 'CORRESPONDENCE', old.id, { hold: false });

    identity.ok = false;
    await expect(archive.dispose(reqOf(U.sa), 'CORRESPONDENCE', old.id, { reason: 'Past retention', pin: '0' })).rejects.toThrow(/not right/);
    identity.ok = true;
    expect(files.size).toBe(1);
    await archive.dispose(reqOf(U.sa), 'CORRESPONDENCE', old.id, { reason: 'Past retention', pin: '1357' });
    expect(files.size).toBe(0);
    const d = await corr.detail(reqOf(U.sa), old.id);
    expect(d.disposedAt).toBeTruthy();
    expect(d.files[0]).toMatchObject({ name: 'scan.pdf', disposed: true });
    expect(d.events.map((e) => e.action)).toEqual(['REGISTERED', 'CLOSED', 'LEGAL_HOLD', 'HOLD_RELEASED', 'DISPOSED']);
    expect(d.recordIntact).toBe(true);
    await expect(corr.file(reqOf(U.sa), old.id, 0)).rejects.toThrow(/disposed of/);
  });
});
