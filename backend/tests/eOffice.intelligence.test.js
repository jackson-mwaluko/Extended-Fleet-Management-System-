import { beforeEach, describe, expect, it, vi } from 'vitest';

const fn = () => vi.fn();
const db = {
  setting: { findUnique: fn(), upsert: fn() },
  company: { findMany: fn() },
  officeEscalation: { findUnique: fn(), create: fn(), updateMany: fn(), update: fn(), deleteMany: fn() },
  officeTask: { findMany: fn(), groupBy: fn() },
  correspondence: { findMany: fn(), updateMany: fn() },
  correspondenceRoute: { findMany: fn(), groupBy: fn() },
  officeServiceRequest: { findMany: fn(), updateMany: fn(), groupBy: fn() },
  signStep: { findMany: fn(), groupBy: fn() },
  composedReview: { findMany: fn(), groupBy: fn() },
  officeNotice: { findMany: fn() },
  officeNoticeRecipient: { groupBy: fn() },
  knowledgeVersion: { findMany: fn(), groupBy: fn() },
  officeReservation: { findMany: fn() },
  officeAppointment: { groupBy: fn() },
  user: { findMany: fn() },
  department: { findMany: fn() },
  activityLog: { findMany: fn(), count: fn(), create: fn() },
};
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/utils/ttlCache.js', () => ({ cached: (_k, _t, f) => f(), invalidate: vi.fn() }));
const notify = vi.fn(() => Promise.resolve({ id: 'n1' }));
vi.mock('../src/services/notification.service.js', () => ({ notify: (...a) => notify(...a) }));
vi.mock('../src/services/queue.js', () => ({ enqueueEmail: vi.fn(() => Promise.resolve()) }));
vi.mock('../src/services/moduleVisibility.service.js', async (orig) => ({ ...(await orig()), getModuleVisibility: vi.fn(async () => ({ documents: true, fleet: true })) }));
const managers = vi.fn(async () => ['u-mgr']);
vi.mock('../src/services/docCentre/office.shared.js', async (orig) => ({
  ...(await orig()),
  managersOf: (...a) => managers(...a),
  peopleById: vi.fn(async (ids) => new Map(ids.map((id) => [id, { id, name: `Name ${id}` }]))),
}));
const scope = { ids: ['c1'] };
vi.mock('../src/utils/companyScope.js', () => ({
  accessibleCompanyIds: vi.fn(async () => scope.ids),
  canAccessCompany: vi.fn(async (_u, c) => scope.ids === 'ALL' || scope.ids.includes(c)),
  resolveWriteCompanyId: vi.fn(async () => 'c1'),
  companyScopeWhere: vi.fn(async () => ({})),
}));
const aiAllowed = vi.fn(async () => ({ model: 'claude-sonnet-5-5' }));
vi.mock('../src/services/ai/aiSettings.service.js', async (orig) => ({ ...(await orig()), assertAiAllowed: (...a) => aiAllowed(...a) }));
const readRecord = vi.fn();
vi.mock('../src/services/ai/officeTools.js', () => ({ readRecord: (...a) => readRecord(...a) }));
const logActivity = vi.fn(async () => null);
vi.mock('../src/utils/activity.js', () => ({ logActivity: (...a) => logActivity(...a) }));

const settings = await import('../src/services/docCentre/officeSettings.service.js');
const esc = await import('../src/services/docCentre/escalation.service.js');
const officeAi = await import('../src/services/docCentre/officeAi.service.js');
const audit = await import('../src/services/docCentre/audit.service.js');
const analytics = await import('../src/services/docCentre/analytics.service.js');
const searchSvc = await import('../src/services/docCentre/search.service.js');

const gm = { id: 'u-gm', role: 'GENERAL_MANAGER', companyId: 'c1' };
const staff = { id: 'u-staff', role: 'EMPLOYEE', companyId: 'c1' };
const req = (user) => ({ user, ip: '1.1.1.1' });
const stored = (value) => db.setting.findUnique.mockResolvedValue(value ? { value: JSON.stringify(value) } : null);

beforeEach(() => {
  for (const model of Object.values(db)) for (const f of Object.values(model)) f.mockReset?.();
  notify.mockClear(); managers.mockClear(); aiAllowed.mockClear(); readRecord.mockReset(); logActivity.mockClear();
  scope.ids = ['c1'];
  stored(null);
  for (const m of [db.officeTask, db.correspondence, db.correspondenceRoute, db.officeServiceRequest, db.signStep, db.composedReview, db.officeNotice, db.knowledgeVersion, db.officeReservation]) m.findMany?.mockResolvedValue([]);
  db.officeEscalation.deleteMany.mockResolvedValue({ count: 0 });
});

describe('E-Office settings', () => {
  it('defaults keep the old escalations: overdue letters after 24 h, service requests at once', async () => {
    const s = await settings.settingsFor('c1');
    expect(s.escalation.CORRESPONDENCE).toMatchObject({ enabled: true, afterHours: 24, to: ['MANAGER'] });
    expect(s.escalation.SERVICE).toMatchObject({ enabled: true, afterHours: 0, to: ['DEPARTMENT_HEAD'] });
    expect(s.escalation.TASK.enabled).toBe(false);
    expect(Object.values(s.features).every(Boolean)).toBe(true);
  });

  it('validates rules', () => {
    expect(() => settings.cleanSettings({ features: { nope: true } })).toThrow(/Unknown feature/);
    expect(() => settings.cleanSettings({ escalation: { TASK: { enabled: true, to: ['DEPARTMENT_HEAD'] } } })).toThrow(/service requests only/);
    expect(() => settings.cleanSettings({ escalation: { TASK: { enabled: true, to: ['ROLES'], roles: [] } } })).toThrow(/at least one role/);
    expect(() => settings.cleanSettings({ escalation: { TASK: { enabled: true, to: [] } } })).toThrow(/who it goes to/);
    expect(() => settings.cleanSettings({ escalation: { TASK: { enabled: true, to: ['MANAGER'], afterHours: 9999 } } })).toThrow();
    const ok = settings.cleanSettings({ escalation: { TASK: { enabled: true, to: ['MANAGER', 'ROLES'], roles: ['GCEO'], repeatHours: 24, maxTimes: 3 } }, dailySummary: { enabled: true, hour: 8 } });
    expect(ok.escalation.TASK).toMatchObject({ enabled: true, roles: ['GCEO'], repeatHours: 24, maxTimes: 3 });
    expect(ok.dailySummary).toEqual({ enabled: true, hour: 8, email: false });
  });

  it('only management saves, and saving merges over what is stored', async () => {
    await expect(settings.saveSettings(req(staff), { features: { ai: false } })).rejects.toThrow(/Only the Super Admin/);
    stored({ features: { visitors: false } });
    db.setting.upsert.mockResolvedValue({});
    const out = await settings.saveSettings(req(gm), { features: { ai: false } });
    expect(out.settings.features).toMatchObject({ visitors: false, ai: false, tasks: true });
    expect(out.before.features.ai).toBe(true);
    expect(db.setting.upsert.mock.calls[0][0].where.key).toBe('company.c1.eoffice.settings');
  });

  it('the route guard refuses a switched-off feature', async () => {
    stored({ features: { visitors: false } });
    const next = vi.fn();
    await settings.requireOfficeFeature('visitors')(req(staff), {}, next);
    expect(next.mock.calls[0][0]?.statusCode).toBe(403);
    const next2 = vi.fn();
    await settings.requireOfficeFeature('tasks')(req(staff), {}, next2);
    expect(next2).toHaveBeenCalledWith();
  });
});

describe('escalation rules', () => {
  const rule = { enabled: true, afterHours: 0, to: ['MANAGER'], roles: [], repeatHours: 24, maxTimes: 2 };
  const now = new Date('2026-12-22T10:00:00Z');

  it('escalates once, repeats after the interval, stops at the limit', () => {
    expect(esc.dueForEscalation(rule, null, now)).toBe(true);
    expect(esc.dueForEscalation(rule, { times: 1, lastAt: new Date(now - 3600000) }, now)).toBe(false);
    expect(esc.dueForEscalation(rule, { times: 1, lastAt: new Date(now - 25 * 3600000) }, now)).toBe(true);
    expect(esc.dueForEscalation(rule, { times: 2, lastAt: new Date(0) }, now)).toBe(false);
    expect(esc.dueForEscalation({ ...rule, repeatHours: 0 }, { times: 1, lastAt: new Date(0) }, now)).toBe(false);
  });

  it('never tells the responsible person as a recipient', async () => {
    managers.mockResolvedValueOnce(['u-mgr', 'u-a']);
    const to = await esc.recipientsFor({ to: ['MANAGER', 'OWNER'], roles: [] }, { responsible: ['u-a'], owner: 'u-giver' }, 'c1');
    expect(to.sort()).toEqual(['u-giver', 'u-mgr']);
  });

  it('runs an enabled task rule: claims the record, tells managers and the assignee', async () => {
    stored({ escalation: { TASK: { enabled: true, afterHours: 0, to: ['MANAGER'] } } });
    db.officeTask.findMany.mockResolvedValue([{ id: 't1', number: 'TSK-1', title: 'Report', assigneeId: 'u-a', assignedById: 'u-gm', dueDate: new Date('2026-12-20') }]);
    db.officeEscalation.findUnique.mockResolvedValue(null);
    db.officeEscalation.create.mockResolvedValue({ id: 'e1', times: 0, lastAt: null });
    db.officeEscalation.updateMany.mockResolvedValue({ count: 1 });
    const out = await esc.runEscalations(now, { companyIds: ['c1'] });
    expect(out.escalated).toBe(1);
    const mgr = notify.mock.calls.find(([n]) => n.userId === 'u-mgr')[0];
    expect(mgr).toMatchObject({ groupKey: 'esc:TASK:t1', severity: 'ACTION_REQUIRED', link: '/doc-centre/team-tasks?open=t1' });
    expect(mgr.message).toContain('Name u-a');
    expect(notify.mock.calls.some(([n]) => n.userId === 'u-a' && n.groupKey === 'esc-self:TASK:t1')).toBe(true);
  });

  it('does nothing when another server already claimed it', async () => {
    stored({ escalation: { TASK: { enabled: true, afterHours: 0, to: ['MANAGER'] } } });
    db.officeTask.findMany.mockResolvedValue([{ id: 't1', number: 'TSK-1', title: 'R', assigneeId: 'u-a', assignedById: 'u-a', dueDate: new Date('2026-12-20') }]);
    db.officeEscalation.findUnique.mockResolvedValue({ id: 'e1', times: 0, lastAt: null });
    db.officeEscalation.updateMany.mockResolvedValue({ count: 0 });
    const out = await esc.runEscalations(now, { companyIds: ['c1'] });
    expect(out.escalated).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('undoes the claim and keeps the error when telling fails', async () => {
    stored({ escalation: { TASK: { enabled: true, afterHours: 0, to: ['MANAGER'] } } });
    db.officeTask.findMany.mockResolvedValue([{ id: 't1', number: 'TSK-1', title: 'R', assigneeId: 'u-a', assignedById: 'u-a', dueDate: new Date('2026-12-20') }]);
    db.officeEscalation.findUnique.mockResolvedValue({ id: 'e1', times: 0, lastAt: null });
    db.officeEscalation.updateMany.mockResolvedValue({ count: 1 });
    db.officeEscalation.update.mockResolvedValue({});
    notify.mockRejectedValueOnce(new Error('mail down'));
    const out = await esc.runEscalations(now, { companyIds: ['c1'] });
    expect(out.escalated).toBe(0);
    expect(db.officeEscalation.update.mock.calls[0][0].data).toMatchObject({ times: 0, lastError: 'mail down' });
  });

  it('keeps the old service-request behaviour: department head told, assignee asked to resolve', async () => {
    db.officeServiceRequest.findMany.mockResolvedValue([{ id: 's1', number: 'SR-1', subject: 'Printer', status: 'ASSIGNED', assigneeId: 'u-ict', requesterId: 'u-r', department: 'ICT', resolutionDueAt: new Date('2026-12-21') }]);
    db.user.findMany.mockResolvedValue([{ id: 'u-ictm' }]);
    db.officeEscalation.findUnique.mockResolvedValue(null);
    db.officeEscalation.create.mockResolvedValue({ id: 'e2', times: 0, lastAt: null });
    db.officeEscalation.updateMany.mockResolvedValue({ count: 1 });
    db.officeServiceRequest.updateMany.mockResolvedValue({ count: 1 });
    await esc.runEscalations(now, { companyIds: ['c1'] });
    expect(notify.mock.calls.some(([n]) => n.userId === 'u-ictm')).toBe(true);
    expect(notify.mock.calls.some(([n]) => n.userId === 'u-ict' && n.title === 'Overdue: please resolve')).toBe(true);
    expect(notify.mock.calls.some(([n]) => n.userId === 'u-r')).toBe(false);
    expect(db.officeServiceRequest.updateMany).toHaveBeenCalled();
  });

  it('summarises a day in one line', () => {
    expect(esc.summaryLine({ sign: 2, tasks: 1, overdue: 1, letters: 0, acknowledge: 3, approve: 0, appointments: 0, review: 0 }))
      .toBe('2 to sign, 1 open task (1 overdue), 3 notices to acknowledge');
    expect(esc.summaryLine({})).toBe('');
  });

  it('sends the daily summary only at the chosen hour, once a day', async () => {
    stored({ dailySummary: { enabled: true, hour: 13 } }); // 10:00 UTC is 13:00 in East Africa
    for (const m of [db.officeTask, db.signStep, db.correspondenceRoute, db.officeNoticeRecipient, db.knowledgeVersion, db.officeServiceRequest, db.officeAppointment, db.composedReview]) m.groupBy.mockResolvedValue([]);
    db.signStep.groupBy.mockResolvedValue([{ signerId: 'u-a', _count: 2 }]);
    db.user.findMany.mockResolvedValue([{ id: 'u-a' }]);
    const out = await esc.runDailySummaries(now, { companyIds: ['c1'] });
    expect(out.sent).toBe(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ userId: 'u-a', link: '/doc-centre/workspace', message: 'Waiting for you: 2 to sign.' });
    expect(notify.mock.calls[0][0].onceSince).toBeInstanceOf(Date);
    notify.mockClear();
    stored({ dailySummary: { enabled: true, hour: 7 } });
    expect((await esc.runDailySummaries(now, { companyIds: ['c1'] })).sent).toBe(0);
  });
});

describe('AI drafting', () => {
  const client = { beta: { messages: { create: vi.fn() } } };
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'test';
    officeAi.setOfficeAiClient(client);
    client.beta.messages.create.mockReset();
  });

  it('returns a draft, never sends, and records usage under E-Office', async () => {
    client.beta.messages.create.mockResolvedValue({ stop_reason: 'end_turn', model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 20 }, content: [{ type: 'text', text: JSON.stringify({ title: 'Office move', paragraphs: ['We move on [date].'], notes: ['Add the date'] }) }] });
    const out = await officeAi.draft(req(staff), { kind: 'LETTER', instructions: 'Tell the bank we moved office' });
    expect(out).toMatchObject({ draft: true, kind: 'LETTER', title: 'Office move', paragraphs: ['We move on [date].'] });
    expect(aiAllowed).toHaveBeenCalledWith(expect.anything(), 'documents', expect.any(Date));
    expect(logActivity.mock.calls[0][0].metadata).toMatchObject({ module: 'documents', draft: 'LETTER', usage: { input: 10, output: 20 } });
    const call = client.beta.messages.create.mock.calls[0][0];
    expect(call.output_config.format.type).toBe('json_schema');
    expect(call.system).toContain('never say that something has been sent');
  });

  it('refuses when the company switched AI off, or there is nothing to work on', async () => {
    await expect(officeAi.draft(req(staff), { kind: 'IMPROVE' })).rejects.toThrow(/Paste or write/);
    await expect(officeAi.draft(req(staff), { kind: 'NOPE' })).rejects.toThrow(/Choose what/);
    stored({ features: { ai: false } });
    await expect(officeAi.draft(req(staff), { kind: 'LETTER', instructions: 'x' })).rejects.toThrow(/switched off/);
    expect((await officeAi.aiStatus(req(staff))).enabled).toBe(false);
  });

  it('summaries read the record through the normal permission checks', async () => {
    readRecord.mockResolvedValue({ type: 'tasks', reference: 'TSK-1', link: '/x', data: { title: 'Report' } });
    client.beta.messages.create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ title: 'Report', paragraphs: ['p'], notes: [] }) }] });
    const out = await officeAi.draft(req(staff), { kind: 'SUMMARY', reference: 'TSK-1' });
    expect(readRecord).toHaveBeenCalledWith(expect.anything(), 'TSK-1');
    expect(out.source).toEqual({ type: 'tasks', reference: 'TSK-1', link: '/x' });
    expect(client.beta.messages.create.mock.calls[0][0].messages[0].content).toContain('<record>');
  });
});

describe('audit log', () => {
  it('is for management, scoped to the viewer\'s companies', async () => {
    await expect(audit.auditLog(staff)).rejects.toThrow(/audit log is for/);
    db.activityLog.findMany.mockResolvedValue([{ id: 'a1', createdAt: new Date(), action: 'DOC_SIGNED', entity: 'SignDocument', entityId: 'd1', user: { id: 'u1', firstName: 'A', lastName: 'B', role: 'GCEO' } }]);
    db.activityLog.count.mockResolvedValue(1);
    const out = await audit.auditLog(gm, { area: 'Signing' });
    expect(out.total).toBe(1);
    const where = db.activityLog.findMany.mock.calls[0][0].where;
    expect(where.entity.in).toContain('SignDocument');
    expect(where.user.OR[0]).toEqual({ companyId: { in: ['c1'] } });
    await expect(audit.auditLog(gm, { companyId: 'c9' })).rejects.toThrow(/Not one of your companies/);
  });
});

describe('executive analytics', () => {
  it('is for management or a department manager (their department only)', async () => {
    db.department.findMany.mockResolvedValue([]);
    await expect(analytics.scopeFor(staff)).rejects.toThrow(/for management/);
    db.department.findMany.mockResolvedValue([{ id: 'd1', name: 'Ops' }]);
    db.user.findMany.mockResolvedValue([{ id: 'u-x' }]);
    const s = await analytics.scopeFor(staff);
    expect(s.departments).toEqual(['d1']);
    expect(s.people).toEqual(['u-x']);
    await expect(analytics.scopeFor(staff, { departmentId: 'd2' })).rejects.toThrow(/Not your department/);
    const g = await analytics.scopeFor(gm);
    expect(g.exec).toBe(true);
    expect(g.people).toBeNull();
  });

  it('buckets dates by week', () => {
    const w = analytics.weeks(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-15T00:00:00Z'));
    expect(w).toHaveLength(2);
    expect(analytics.bucket(['2026-12-02', '2026-12-09', '2026-12-10', '2027-01-01'], w)).toEqual([1, 2]);
  });
});

describe('search', () => {
  it('ranks an exact reference first', () => {
    expect(searchSvc.rank({ ref: 'TSK-1', title: 'x' }, 'tsk-1')).toBe(3);
    expect(searchSvc.rank({ ref: 'TSK-12', title: 'x' }, 'tsk-1')).toBe(2);
    expect(searchSvc.rank({ ref: 'A', title: 'Leave policy' }, 'leave')).toBe(1);
    expect(searchSvc.rank({ ref: 'A', title: 'Annual leave' }, 'leave')).toBe(0);
  });

  it('needs two letters', async () => {
    await expect(searchSvc.search(req(staff), { q: 'a' })).rejects.toThrow(/at least two/);
  });
});
