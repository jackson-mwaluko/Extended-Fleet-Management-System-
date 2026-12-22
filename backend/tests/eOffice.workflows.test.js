import { beforeEach, describe, expect, it, vi } from 'vitest';

const fn = () => vi.fn();
const db = {
  officeServiceCategory: { findMany: fn(), upsert: fn() },
  officeServiceRequest: { findUnique: fn(), findMany: fn(), update: fn(), updateMany: fn(), create: fn(), count: fn() },
  officeServiceComment: { create: fn(), findMany: fn() },
  officeNotice: { findUnique: fn(), findMany: fn(), update: fn(), updateMany: fn(), create: fn() },
  officeNoticeRecipient: { findUnique: fn(), findMany: fn(), createMany: fn(), update: fn(), updateMany: fn(), count: fn() },
  officeMeeting: { findUnique: fn(), findMany: fn(), update: fn(), updateMany: fn() },
  officeMeetingParticipant: { update: fn(), updateMany: fn(), findMany: fn() },
  officeTask: { create: fn(), findMany: fn(), findFirst: fn() },
  officeTaskComment: { create: fn() },
  company: { findUnique: fn() },
  user: { findMany: fn(), findUnique: fn() },
  employee: { findUnique: fn(), findMany: fn() },
  department: { findMany: fn() },
  $transaction: fn(),
};
vi.mock('../src/config/prisma.js', () => ({ default: db }));
const notify = vi.fn(() => Promise.resolve(null));
vi.mock('../src/services/notification.service.js', () => ({ notify: (...a) => notify(...a) }));
vi.mock('../src/services/queue.js', () => ({ enqueueEmail: vi.fn(() => Promise.resolve()) }));
vi.mock('../src/utils/companyScope.js', () => ({
  accessibleCompanyIds: vi.fn(async () => ['c1']),
  canAccessCompany: vi.fn(() => true),
  resolveWriteCompanyId: vi.fn(async () => 'c1'),
  companyScopeWhere: vi.fn(async () => ({})),
}));

const desk = await import('../src/services/docCentre/serviceDesk.service.js');
const centre = await import('../src/services/docCentre/actionCentre.service.js');
const notices = await import('../src/services/docCentre/notices.service.js');
const meetings = await import('../src/services/docCentre/meetings.service.js');
const { stageOf } = await import('../src/services/docCentre/correspondence.service.js');

beforeEach(() => {
  for (const model of Object.values(db)) if (typeof model === 'object') for (const f of Object.values(model)) f.mockReset?.();
  db.$transaction.mockReset().mockImplementation(async (arg) => (typeof arg === 'function' ? arg(db) : Promise.all(arg)));
  db.company.findUnique.mockResolvedValue({ code: 'MWB' });
  db.officeTask.findFirst.mockResolvedValue(null);
  notify.mockClear();
});

describe('service desk', () => {
  it('shortens the due times for urgent and high priority', () => {
    const now = new Date('2027-01-04T06:00:00Z');
    const cat = { responseHours: 8, resolutionHours: 72 };
    expect(desk.slaFrom(cat, 'NORMAL', now).responseDueAt.toISOString()).toBe('2027-01-04T14:00:00.000Z');
    expect(desk.slaFrom(cat, 'URGENT', now).responseDueAt.toISOString()).toBe('2027-01-04T08:00:00.000Z');
    expect(desk.slaFrom(cat, 'HIGH', now).resolutionDueAt.toISOString()).toBe('2027-01-05T18:00:00.000Z');
  });

  it('merges company changes over the built-in categories and hides switched-off ones', async () => {
    db.officeServiceCategory.findMany.mockResolvedValue([
      { id: 'r1', companyId: 'c1', code: 'HR_LETTER', department: 'HR', name: 'Letters', responseHours: 2, resolutionHours: 24, approvalRequired: true, handlerRoles: [], routeTo: null, active: true, sortOrder: 0 },
      { id: 'r2', companyId: 'c1', code: 'ICT_SOFTWARE', department: 'ICT', name: 'Software', responseHours: 8, resolutionHours: 72, approvalRequired: false, handlerRoles: [], routeTo: null, active: false, sortOrder: 0 },
    ]);
    const list = await desk.categoriesOf('c1');
    const letter = list.find((x) => x.code === 'HR_LETTER');
    expect(letter).toMatchObject({ name: 'Letters', responseHours: 2, approvalRequired: true, builtIn: true });
    expect(letter.handlerRoles).toContain('HR_MANAGER');
    expect(list.find((x) => x.code === 'ICT_SOFTWARE')).toBeUndefined();
    expect(list.find((x) => x.code === 'FIN_PAYMENT').routeTo).toBe('PAYMENT');
  });

  it('sends payments, purchases and faults to their own process instead of making a request', async () => {
    db.officeServiceCategory.findMany.mockResolvedValue([]);
    const req = { user: { id: 'u1', role: 'EMPLOYEE' } };
    await expect(desk.create(req, { categoryId: 'FIN_PAYMENT', subject: 'Refund', description: 'Taxi' })).rejects.toThrow(/\/payment-requests/);
    await expect(desk.create(req, { categoryId: 'ICT_FAULT', subject: 'Laptop', description: 'Broken' })).rejects.toThrow(/\/report/);
    expect(db.officeServiceRequest.create).not.toHaveBeenCalled();
  });

  it('sends a request that needs approval to the requester’s manager first', async () => {
    db.officeServiceCategory.findMany.mockResolvedValue([]);
    db.employee.findUnique.mockResolvedValue({ manager: { userId: 'boss' }, department: null });
    db.user.findUnique.mockResolvedValue({ department: null });
    db.user.findMany.mockResolvedValue([{ id: 'boss' }]);
    db.officeServiceRequest.findFirst = vi.fn().mockResolvedValue(null);
    db.officeServiceRequest.create.mockImplementation(async ({ data }) => ({ id: 'sr1', ...data }));
    const req = { user: { id: 'u1', role: 'EMPLOYEE', firstName: 'Asha' } };
    const r = await desk.create(req, { categoryId: 'LEG_CONTRACT', subject: 'Supplier contract', description: 'Please review', priority: 'HIGH' });
    expect(r).toMatchObject({ status: 'AWAITING_APPROVAL', approverId: 'boss', department: 'LEGAL', number: 'MWB/SR/' + new Date().getUTCFullYear() + '/0001' });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'boss', severity: 'ACTION_REQUIRED' }));
  });

  it('only lets the requester close, and only after it is resolved', async () => {
    db.officeServiceCategory.findMany.mockResolvedValue([]);
    db.officeServiceRequest.findUnique.mockResolvedValue({ id: 'sr1', companyId: 'c1', requesterId: 'u1', categoryId: 'HR_LETTER', department: 'HR', status: 'IN_PROGRESS' });
    await expect(desk.setStatus({ user: { id: 'u1', role: 'EMPLOYEE' } }, 'sr1', { status: 'CLOSED' })).rejects.toThrow(/Only a resolved/);
    await expect(desk.setStatus({ user: { id: 'u1', role: 'EMPLOYEE' } }, 'sr1', { status: 'RESOLVED', note: 'done' })).rejects.toThrow(/Only the department/);
  });

  it('a handler must say what was done when resolving', async () => {
    db.officeServiceCategory.findMany.mockResolvedValue([]);
    db.officeServiceRequest.findUnique.mockResolvedValue({ id: 'sr1', companyId: 'c1', requesterId: 'u1', categoryId: 'HR_LETTER', department: 'HR', status: 'IN_PROGRESS' });
    await expect(desk.setStatus({ user: { id: 'h1', role: 'HR_OFFICER' } }, 'sr1', { status: 'RESOLVED' })).rejects.toThrow(/Say what was done/);
  });
});

describe('action centre', () => {
  it('puts overdue first, then priority, then the nearest due date', () => {
    const items = [
      { key: 'a', priority: 'NORMAL', dueAt: '2099-01-02', overdue: false },
      { key: 'b', priority: 'URGENT', dueAt: null, overdue: false },
      { key: 'c', priority: 'LOW', dueAt: '2020-01-01', overdue: true },
      { key: 'd', priority: 'NORMAL', dueAt: '2099-01-01', overdue: false },
    ];
    expect(centre.sortItems(items).map((x) => x.key)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('files information items under the place their link points to', () => {
    expect(centre.categoryOfLink('/doc-centre/tasks?open=1')).toBe('TASK');
    expect(centre.categoryOfLink('/doc-centre/service-desk?open=1')).toBe('SERVICE');
    expect(centre.categoryOfLink('/doc-centre/notices?open=1')).toBe('NOTICE');
    expect(centre.categoryOfLink('/doc-centre/documents/1')).toBe('SIGNING');
  });
});

describe('notices', () => {
  const draft = { id: 'n1', companyId: 'c1', number: 'MWB/MEM/2027/0001', kind: 'MEMO', title: 'Office hours', body: 'From Monday', authorId: 'u1', status: 'DRAFT', audience: { userIds: ['u2', 'u3'] }, requiresAck: true };

  it('someone who is not a publisher must choose an approver', async () => {
    db.officeNotice.findUnique.mockResolvedValue(draft);
    db.user.findMany.mockImplementation(async ({ where }) => (where.role ? [] : [{ id: 'u2' }, { id: 'u3' }]));
    db.employee.findUnique.mockResolvedValue(null);
    db.user.findUnique.mockResolvedValue({ department: null, role: 'EMPLOYEE' });
    await expect(notices.submit({ user: { id: 'u1', role: 'EMPLOYEE' } }, 'n1', {})).rejects.toThrow(/Choose who approves/);
  });

  it('a publisher publishes at once: everyone in the audience gets a copy and is told', async () => {
    db.officeNotice.findUnique.mockResolvedValue(draft);
    db.user.findMany.mockResolvedValue([{ id: 'u2' }, { id: 'u3' }]);
    db.officeNotice.updateMany.mockResolvedValue({ count: 1 });
    db.officeNoticeRecipient.createMany.mockResolvedValue({ count: 2 });
    await notices.submit({ user: { id: 'u1', role: 'GENERAL_MANAGER' } }, 'n1', {});
    expect(db.officeNoticeRecipient.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [{ noticeId: 'n1', userId: 'u2' }, { noticeId: 'n1', userId: 'u3' }] }));
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ link: '/doc-centre/notices?open=n1', severity: 'ACTION_REQUIRED' }));
  });

  it('waits for its publish date when one is set', async () => {
    db.officeNotice.findUnique.mockResolvedValue({ ...draft, publishAt: new Date(Date.now() + 86400000) });
    db.user.findMany.mockResolvedValue([{ id: 'u2' }]);
    db.officeNotice.update.mockImplementation(async ({ data }) => ({ ...draft, ...data }));
    const out = await notices.submit({ user: { id: 'u1', role: 'GCEO' } }, 'n1', {});
    expect(out.status).toBe('SCHEDULED');
    expect(db.officeNoticeRecipient.createMany).not.toHaveBeenCalled();
  });

  it('a recipient acknowledges once; others cannot open it', async () => {
    db.officeNotice.findUnique.mockResolvedValue({ ...draft, status: 'PUBLISHED' });
    db.officeNoticeRecipient.findUnique.mockImplementation(async ({ where }) => (where.noticeId_userId.userId === 'u2' ? { id: 'r2', readAt: null, acknowledgedAt: null } : null));
    db.officeNoticeRecipient.update.mockImplementation(async ({ data }) => ({ id: 'r2', ...data }));
    const r = await notices.acknowledge({ user: { id: 'u2', role: 'EMPLOYEE' } }, 'n1');
    expect(r.acknowledgedAt).toBeInstanceOf(Date);
    expect(r.readAt).toBeInstanceOf(Date);
    await expect(notices.acknowledge({ user: { id: 'u9', role: 'EMPLOYEE' } }, 'n1')).rejects.toThrow(/not found/);
  });
});

describe('meetings', () => {
  it('approving the minutes turns each action point into a task for its owner', async () => {
    const m = {
      id: 'm1', companyId: 'c1', number: 'MWB/MTG/2027/0001', title: 'Weekly ops', start: new Date('2027-01-04T07:00:00Z'), end: new Date('2027-01-04T08:00:00Z'),
      organizerId: 'u1', chairId: 'u2', secretaryId: 'u3', status: 'HELD', minutesStatus: 'IN_REVIEW', agenda: [], files: [],
      minutes: { items: [{ title: 'Fuel', actions: [{ key: 'k1', title: 'Send fuel report', assigneeId: 'u4', dueDate: '2027-01-08T20:59:00.000Z', taskId: null }] }] },
      participants: [{ id: 'p1', userId: 'u1' }, { id: 'p2', userId: 'u2' }, { id: 'p3', userId: 'u3' }, { id: 'p4', userId: 'u4' }],
    };
    db.officeMeeting.findUnique.mockResolvedValue(m);
    db.officeMeeting.updateMany.mockResolvedValue({ count: 1 });
    db.user.findMany.mockResolvedValue([{ id: 'u4', companyId: 'c1' }]);
    db.officeTask.create.mockImplementation(async ({ data }) => ({ id: 't1', ...data }));
    db.officeTask.findMany.mockResolvedValue([]);
    await meetings.approveMinutes({ user: { id: 'u2', role: 'GENERAL_MANAGER' } }, 'm1').catch(() => null);
    expect(db.officeTask.create).toHaveBeenCalledWith({ data: expect.objectContaining({ assigneeId: 'u4', assignedById: 'u2', sourceModule: 'MEETING', sourceId: 'm1', title: 'Send fuel report' }) });
    expect(db.officeMeeting.update).toHaveBeenCalledWith({ where: { id: 'm1' }, data: { minutes: { items: [expect.objectContaining({ actions: [expect.objectContaining({ taskId: 't1' })] })] } } });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u4', link: '/doc-centre/tasks?open=t1' }));
  });

  it('only the chair approves the minutes', async () => {
    db.officeMeeting.findUnique.mockResolvedValue({ id: 'm1', organizerId: 'u1', chairId: 'u2', secretaryId: 'u3', minutesStatus: 'IN_REVIEW', participants: [{ userId: 'u3' }] });
    await expect(meetings.approveMinutes({ user: { id: 'u3' } }, 'm1')).rejects.toThrow(/chair/);
  });

  it('people outside the meeting cannot open it', async () => {
    db.officeMeeting.findUnique.mockResolvedValue({ id: 'm1', organizerId: 'u1', participants: [{ userId: 'u2' }] });
    await expect(meetings.detail({ id: 'u9' }, 'm1')).rejects.toThrow(/not found/);
  });
});

describe('correspondence stages', () => {
  it('follows an item from registration to dispatch and archive', () => {
    expect(stageOf({ direction: 'INCOMING', status: 'OPEN' })).toBe('REGISTERED');
    expect(stageOf({ direction: 'INCOMING', status: 'OPEN', ownerId: 'u1' })).toBe('ASSIGNED');
    expect(stageOf({ direction: 'INCOMING', status: 'IN_PROGRESS', replyNeeded: true })).toBe('AWAITING_RESPONSE');
    expect(stageOf({ direction: 'INCOMING', status: 'IN_PROGRESS' }, { replies: [{ dispatchedAt: new Date() }] })).toBe('DISPATCHED');
    expect(stageOf({ direction: 'OUTGOING', status: 'OPEN', dispatchedAt: new Date() })).toBe('DISPATCHED');
    expect(stageOf({ direction: 'INCOMING', status: 'CLOSED', archivedAt: new Date() })).toBe('ARCHIVED');
  });
});
