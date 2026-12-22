import { beforeEach, describe, expect, it, vi } from 'vitest';

const fn = () => vi.fn();
const db = {
  officeResource: { findUnique: fn(), findMany: fn(), findFirst: fn(), create: fn(), update: fn() },
  officeResourceBlackout: { findMany: fn(), create: fn(), findFirst: fn(), delete: fn() },
  officeReservation: { findMany: fn(), findUnique: fn(), create: fn(), update: fn(), updateMany: fn() },
  officeMeeting: { findFirst: fn() },
  vehicle: { findUnique: fn(), findFirst: fn(), findMany: fn() },
  trip: { findFirst: fn() },
  knowledgeDocument: { findUnique: fn(), findMany: fn(), create: fn(), update: fn(), updateMany: fn() },
  knowledgeVersion: { create: fn(), update: fn(), updateMany: fn(), findMany: fn() },
  knowledgeAcknowledgement: { findMany: fn(), findUnique: fn(), upsert: fn() },
  officeVisitor: { findUnique: fn(), findMany: fn(), create: fn(), update: fn(), updateMany: fn(), count: fn(), groupBy: fn() },
  officeVisitorSetting: { findUnique: fn(), findMany: fn(), upsert: fn() },
  officeAppointment: { findFirst: fn(), findUnique: fn(), findMany: fn(), updateMany: fn() },
  signDelegation: { findMany: fn(), findFirst: fn(), create: fn() },
  composedDocument: { findUnique: fn(), findFirst: fn(), create: fn(), update: fn() },
  composedReview: { findMany: fn(), createMany: fn(), updateMany: fn(), deleteMany: fn() },
  composedComment: { create: fn(), count: fn() },
  composedSnapshot: { findFirst: fn(), create: fn(), deleteMany: fn() },
  leaveRequest: { findFirst: fn(), findMany: fn() },
  company: { findUnique: fn() },
  user: { findMany: fn(), findUnique: fn(), findFirst: fn() },
  employee: { findUnique: fn() },
  department: { findMany: fn() },
  activityLog: { create: fn() },
  $transaction: fn(),
  $executeRaw: fn(),
};
vi.mock('../src/config/prisma.js', () => ({ default: db }));
const notify = vi.fn(() => Promise.resolve(null));
vi.mock('../src/services/notification.service.js', () => ({ notify: (...a) => notify(...a) }));
vi.mock('../src/services/queue.js', () => ({ enqueueEmail: vi.fn(() => Promise.resolve()) }));
const scope = { ids: ['c1'] };
vi.mock('../src/utils/companyScope.js', () => ({
  accessibleCompanyIds: vi.fn(async () => scope.ids),
  canAccessCompany: vi.fn(async (_u, c) => scope.ids === 'ALL' || scope.ids.includes(c)),
  resolveWriteCompanyId: vi.fn(async () => 'c1'),
  companyScopeWhere: vi.fn(async () => ({})),
}));

const resources = await import('../src/services/docCentre/resources.service.js');
const knowledge = await import('../src/services/docCentre/knowledge.service.js');
const visitors = await import('../src/services/docCentre/visitors.service.js');
const delegation = await import('../src/services/docCentre/delegation.service.js');
const builder = await import('../src/services/docCentre/builder.service.js');
const centre = await import('../src/services/docCentre/actionCentre.service.js');

const staff = { id: 'u-staff', role: 'EMPLOYEE', companyId: 'c1', firstName: 'Neema', lastName: 'Ali' };
const gm = { id: 'u-gm', role: 'GENERAL_MANAGER', companyId: 'c1', firstName: 'Gabriel', lastName: 'M' };
const hr = { id: 'u-hr', role: 'HR_MANAGER', companyId: 'c1', firstName: 'Hana', lastName: 'H' };
const req = (user) => ({ user, ip: '1.1.1.1' });

beforeEach(() => {
  for (const model of Object.values(db)) if (typeof model === 'object') for (const f of Object.values(model)) f.mockReset?.();
  db.$transaction.mockReset().mockImplementation(async (arg) => (typeof arg === 'function' ? arg(db) : Promise.all(arg)));
  db.$executeRaw.mockResolvedValue(1);
  db.company.findUnique.mockResolvedValue({ code: 'MWB' });
  db.signDelegation.findMany.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([]);
  db.user.findUnique.mockResolvedValue(null);
  scope.ids = ['c1'];
  notify.mockClear();
});

/* ── Resources ────────────────────────────────────────────────────────── */

// Tuesday 5 Jan 2027, office time (UTC+3).
const at = (hhmm, date = '2027-01-05') => new Date(`${date}T${hhmm}:00+03:00`);
const room = { id: 'r1', companyId: 'c1', kind: 'MEETING_ROOM', name: 'Board room', openFrom: '08:00', openTo: '18:00', openDays: [1, 2, 3, 4, 5], maxHours: 4, needsApproval: false, adminId: 'u-admin', active: true, capacity: 10, vehicleId: null, blackouts: [] };

describe('resource booking', () => {
  const now = new Date('2027-01-04T05:00:00Z');

  it('keeps bookings inside opening days and hours, and limits their length', () => {
    expect(resources.slotProblem(room, at('09:00'), at('11:00'), now)).toBeNull();
    expect(resources.slotProblem(room, at('07:00'), at('09:00'), now)).toMatch(/08:00 to 18:00/);
    expect(resources.slotProblem(room, at('17:00'), at('19:00'), now)).toMatch(/08:00 to 18:00/);
    expect(resources.slotProblem(room, at('09:00', '2027-01-09'), at('10:00', '2027-01-09'), now)).toMatch(/cannot be booked on that day/);
    expect(resources.slotProblem(room, at('08:00'), at('13:00'), now)).toMatch(/At most 4 hours/);
    expect(resources.slotProblem(room, at('10:00'), at('09:00'), now)).toMatch(/after the start/);
  });

  it('refuses a slot that is already taken, inside the locked transaction', async () => {
    db.officeResource.findUnique.mockResolvedValue(room);
    db.officeReservation.findMany.mockResolvedValue([{ id: 'b0', number: 'MWB/RES/2027/0001', startsAt: at('09:30'), endsAt: at('10:30'), status: 'CONFIRMED', userId: 'u-x' }]);
    db.officeResourceBlackout.findMany.mockResolvedValue([]);
    await expect(resources.reserve(req(staff), { resourceId: 'r1', title: 'Planning', startsAt: at('10:00', '2027-01-12'), endsAt: at('11:00', '2027-01-12') })).rejects.toThrow(/already booked/);
    expect(db.$executeRaw).toHaveBeenCalled();
    expect(db.officeReservation.create).not.toHaveBeenCalled();
  });

  it('waits for the administrator when the resource needs approval, and tells them', async () => {
    db.officeResource.findUnique.mockResolvedValue({ ...room, needsApproval: true });
    db.officeReservation.findMany.mockResolvedValue([]);
    db.officeResourceBlackout.findMany.mockResolvedValue([]);
    db.officeReservation.create.mockImplementation(async ({ data }) => ({ id: 'b1', ...data }));
    db.officeReservation.findFirst = vi.fn(async () => null);
    const out = await resources.reserve(req(staff), { resourceId: 'r1', title: 'Training', attendees: 6, startsAt: at('10:00', '2027-01-12'), endsAt: at('11:00', '2027-01-12') });
    expect(out.status).toBe('PENDING');
    expect(db.officeReservation.create.mock.calls[0][0].data.status).toBe('PENDING');
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-admin', title: expect.stringMatching(/Booking to approve/) }));
    await expect(resources.reserve(req(staff), { resourceId: 'r1', title: 'Big', attendees: 30, startsAt: at('10:00', '2027-01-12'), endsAt: at('11:00', '2027-01-12') })).rejects.toThrow(/holds 10 people/);
  });

  it('lets only the administrator (or who acts for them) decide', async () => {
    db.officeReservation.findUnique.mockResolvedValue({ id: 'b1', companyId: 'c1', number: 'N1', userId: 'u-staff', status: 'PENDING', startsAt: at('10:00', '2027-01-12'), endsAt: at('11:00', '2027-01-12'), resource: { ...room, needsApproval: true } });
    await expect(resources.decide(req({ id: 'u-other', role: 'EMPLOYEE', companyId: 'c1' }), 'b1', { approve: true })).rejects.toThrow(/not found/);
    db.signDelegation.findMany.mockResolvedValue([{ userId: 'u-admin' }]);
    db.officeReservation.updateMany.mockResolvedValue({ count: 1 });
    const out = await resources.decide(req({ id: 'u-deputy', role: 'EMPLOYEE', companyId: 'c1' }), 'b1', { approve: true });
    expect(out.forUserId).toBe('u-admin');
    expect(db.officeReservation.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'CONFIRMED', decidedById: 'u-deputy', decidedForId: 'u-admin' });
  });

  it('uses Fleet for pool vehicles: status now and trips in the window', async () => {
    db.vehicle.findUnique.mockResolvedValue({ status: 'IN_TRANSIT', registrationNumber: 'T 123 ABC' });
    expect(await resources.vehicleProblem('v1', new Date(Date.now() + 3600000), new Date(Date.now() + 7200000))).toMatch(/in transit in Fleet/);
    db.vehicle.findUnique.mockResolvedValue({ status: 'AVAILABLE', registrationNumber: 'T 123 ABC' });
    db.trip.findFirst.mockResolvedValue({ id: 't1' });
    expect(await resources.vehicleProblem('v1', new Date(Date.now() + 5 * 86400000), new Date(Date.now() + 6 * 86400000))).toMatch(/on a Fleet trip/);
    db.trip.findFirst.mockResolvedValue(null);
    expect(await resources.vehicleProblem('v1', new Date(Date.now() + 5 * 86400000), new Date(Date.now() + 6 * 86400000))).toBeNull();
  });

  it('hides resources of other companies', async () => {
    db.officeResource.findUnique.mockResolvedValue({ ...room, companyId: 'c2' });
    await expect(resources.getResource(staff, 'r1')).rejects.toThrow(/not found/);
  });
});

/* ── Knowledge centre ─────────────────────────────────────────────────── */

const policy = (over = {}) => ({
  id: 'k1', companyId: 'c1', number: 'MWB/KB/2027/0001', category: 'POLICY', title: 'Leave policy', departmentIds: [], relatedIds: [], tags: [],
  ownerId: 'u-hro', createdById: 'u-hro', status: 'DRAFT', publishedVersion: null, ackVersion: null, requiresAck: true, ...over,
});

describe('knowledge centre', () => {
  it('needs an approver to publish, and an approver publishes directly', async () => {
    const hro = { id: 'u-hro', role: 'HR_OFFICER', companyId: 'c1' };
    db.knowledgeDocument.findUnique.mockResolvedValue(policy({ versions: [{ id: 'v1', version: 1, status: 'DRAFT', body: 'Text', files: [], significant: true }] }));
    db.user.findMany.mockResolvedValue([{ id: 'u-hr', firstName: 'Hana', lastName: 'H', role: 'HR_MANAGER' }]);
    await expect(knowledge.submit(req(hro), 'k1', {})).rejects.toThrow(/Choose who approves/);
    const out = await knowledge.submit(req(hro), 'k1', { approverId: 'u-hr' });
    expect(out.status).toBe('PENDING_APPROVAL');
    expect(db.knowledgeVersion.update.mock.calls[0][0].data).toMatchObject({ status: 'PENDING_APPROVAL', approverId: 'u-hr' });

    db.knowledgeDocument.findUnique.mockResolvedValue(policy({ ownerId: 'u-hr', createdById: 'u-hr', versions: [{ id: 'v1', version: 1, status: 'DRAFT', body: 'Text', files: [], significant: true }] }));
    db.user.findMany.mockResolvedValue([{ id: 'u-staff' }, { id: 'u-hr' }]);
    const pub = await knowledge.submit(req(hr), 'k1', {});
    expect(pub).toMatchObject({ status: 'PUBLISHED', version: 1, ackNeeded: true, reached: 1 });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-staff', title: 'New policy: Leave policy' }));
  });

  it('asks for fresh acknowledgement only for significant revisions', async () => {
    const pending = (significant) => policy({ status: 'PUBLISHED', publishedVersion: 1, ackVersion: 1, versions: [{ id: 'v2', version: 2, status: 'PENDING_APPROVAL', approverId: 'u-hr', significant, changeNote: 'Typo', body: 'x', files: [] }, { id: 'v1', version: 1, status: 'PUBLISHED' }] });
    db.user.findMany.mockResolvedValue([{ id: 'u-staff' }]);
    db.knowledgeDocument.findUnique.mockResolvedValue(pending(false));
    const minor = await knowledge.decide(req(hr), 'k1', { approve: true });
    expect(minor.ackNeeded).toBe(false);
    expect(db.knowledgeDocument.update.mock.calls.at(-1)[0].data.ackVersion).toBeUndefined();
    expect(db.knowledgeVersion.updateMany).toHaveBeenCalledWith({ where: { documentId: 'k1', status: 'PUBLISHED' }, data: { status: 'SUPERSEDED' } });
    db.knowledgeDocument.findUnique.mockResolvedValue(pending(true));
    const major = await knowledge.decide(req(hr), 'k1', { approve: true });
    expect(major.ackNeeded).toBe(true);
    expect(db.knowledgeDocument.update.mock.calls.at(-1)[0].data.ackVersion).toBe(2);
    await expect(knowledge.decide(req(staff), 'k1', { approve: true })).rejects.toThrow(/chosen approver/);
  });

  it('is only for the departments it names, and records acknowledgements', async () => {
    expect(knowledge.forDepartment({ departmentIds: [] }, null)).toBe(true);
    expect(knowledge.forDepartment({ departmentIds: ['d1'] }, 'd2')).toBe(false);
    db.knowledgeDocument.findUnique.mockResolvedValue(policy({ status: 'PUBLISHED', ackVersion: 3, departmentIds: ['d1'], ownerId: 'x', createdById: 'x', versions: [{ version: 3, status: 'PUBLISHED' }] }));
    await expect(knowledge.acknowledge({ ...staff, departmentId: 'd2' }, 'k1')).rejects.toThrow(/not found/);
    db.knowledgeAcknowledgement.upsert.mockResolvedValue({ acknowledgedAt: new Date('2027-01-05T08:00:00Z') });
    const out = await knowledge.acknowledge({ ...staff, departmentId: 'd1' }, 'k1');
    expect(out.version).toBe(3);
    expect(db.knowledgeAcknowledgement.upsert.mock.calls[0][0].create).toEqual({ documentId: 'k1', version: 3, userId: 'u-staff' });
  });

  it('keeps drafts private to their writer', async () => {
    db.knowledgeDocument.findUnique.mockResolvedValue(policy({ versions: [{ version: 1, status: 'DRAFT' }] }));
    await expect(knowledge.detail(gm, 'k1')).rejects.toThrow(/not found/);
    await expect(knowledge.detail(staff, 'k1')).rejects.toThrow(/not found/);
  });
});

/* ── Visitors ─────────────────────────────────────────────────────────── */

const visit = (over = {}) => ({ id: 'v1', companyId: 'c1', number: 'MWB/VIS/2027/0001', name: 'Asha Juma', organization: 'Acme', phone: '0700', email: 'a@acme.co', idNumber: 'ID-9', hostId: 'u-host', registeredById: 'u-host', purpose: 'Contract', status: 'EXPECTED', expectedAt: new Date(), notes: null, ...over });

describe('visitors', () => {
  it('moves only along the allowed steps', () => {
    expect(visitors.canMove('EXPECTED', 'ARRIVED')).toBe(true);
    expect(visitors.canMove('ARRIVED', 'CHECKED_IN')).toBe(true);
    expect(visitors.canMove('CHECKED_IN', 'CHECKED_OUT')).toBe(true);
    expect(visitors.canMove('CHECKED_OUT', 'CHECKED_IN')).toBe(false);
    expect(visitors.canMove('EXPECTED', 'CHECKED_OUT')).toBe(false);
  });

  it('shows contact details to reception and the host only, and ID numbers to reception only', () => {
    const host = visitors.shapeVisitor(visit(), { reception: false, hostSide: true });
    expect(host.phone).toBe('0700');
    expect(host.idNumber).toBeUndefined();
    const desk = visitors.shapeVisitor(visit(), { reception: true, hostSide: false });
    expect(desk.idNumber).toBe('ID-9');
    const other = visitors.shapeVisitor(visit(), { reception: false, hostSide: false });
    expect(other.phone).toBeUndefined();
    expect(other.email).toBeUndefined();
  });

  it('tells the host when the visitor arrives, and only reception moves visits', async () => {
    db.officeVisitor.findUnique.mockResolvedValue(visit());
    db.officeVisitorSetting.findUnique.mockResolvedValue(null);
    await expect(visitors.move(req({ id: 'u-host', role: 'EMPLOYEE', companyId: 'c1' }), 'v1', { status: 'ARRIVED' })).rejects.toThrow(/Only reception/);
    db.officeVisitor.updateMany.mockResolvedValue({ count: 1 });
    const out = await visitors.move(req(hr), 'v1', { status: 'ARRIVED' });
    expect(out.status).toBe('ARRIVED');
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-host', title: 'Your visitor is at reception: Asha Juma' }));
  });

  it('gives a pass number on check-in', async () => {
    db.officeVisitor.findUnique.mockResolvedValue(visit({ status: 'ARRIVED', arrivedAt: new Date() }));
    db.officeVisitor.count.mockResolvedValue(4);
    db.officeVisitor.updateMany.mockResolvedValue({ count: 1 });
    const out = await visitors.move(req(hr), 'v1', { status: 'CHECKED_IN' });
    expect(out.passNumber).toMatch(/^V\d{6}-005$/);
  });

  it('lets staff pre-register only their own visitors', async () => {
    db.officeVisitorSetting.findUnique.mockResolvedValue(null);
    await expect(visitors.register(req(staff), { hostId: 'u-boss', name: 'X', purpose: 'Y', expectedAt: new Date(Date.now() + 3600000) })).rejects.toThrow(/your own visitors/);
  });

  it('removes personal details after the retention period', async () => {
    db.officeVisitor.updateMany.mockResolvedValue({ count: 0 });
    db.officeVisitorSetting.findMany.mockResolvedValue([{ companyId: 'c1', retentionDays: 30 }]);
    const old = new Date(Date.now() - 40 * 86400000);
    db.officeVisitor.findMany.mockResolvedValue([{ id: 'v-old', companyId: 'c1', checkedOutAt: old, expectedAt: old, updatedAt: old }, { id: 'v-new', companyId: 'c1', checkedOutAt: new Date(Date.now() - 10 * 86400000), expectedAt: old, updatedAt: old }]);
    const out = await visitors.runVisitorJobs();
    expect(out.anonymized).toBe(1);
    expect(db.officeVisitor.updateMany.mock.calls.at(-1)[0]).toMatchObject({ where: { id: { in: ['v-old'] } }, data: { phone: null, email: null, idNumber: null } });
  });
});

/* ── Out of office ────────────────────────────────────────────────────── */

describe('out-of-office delegation', () => {
  it('checks the scopes and keeps signing-only delegations working', async () => {
    db.user.findUnique.mockImplementation(async ({ where }) => ({ id: where.id, isActive: true, companyId: 'c1', firstName: 'P', lastName: where.id }));
    db.signDelegation.findFirst.mockResolvedValue(null);
    db.signDelegation.create.mockImplementation(async ({ data }) => ({ id: 'd1', ...data }));
    db.user.findMany.mockResolvedValue([]);
    await expect(delegation.create(req(gm), { delegateId: 'u-dep', endsAt: new Date(Date.now() + 86400000).toISOString(), scopes: [] })).rejects.toThrow(/at least one/);
    await expect(delegation.create(req(gm), { delegateId: 'u-dep', endsAt: new Date(Date.now() + 86400000).toISOString(), scopes: ['EVERYTHING'] })).rejects.toThrow(/Unknown/);
    const plain = await delegation.create(req(gm), { delegateId: 'u-dep', endsAt: new Date(Date.now() + 86400000).toISOString() });
    expect(plain.scopes).toEqual(['SIGNING']);
    const wide = await delegation.create(req(gm), { delegateId: 'u-dep', endsAt: new Date(Date.now() + 86400000).toISOString(), scopes: ['TASKS', 'SIGNING', 'RESOURCES'], limits: 'Nothing above 5m' });
    expect(wide.scopes).toEqual(['SIGNING', 'TASKS', 'RESOURCES']);
    expect(db.signDelegation.create.mock.calls.at(-1)[0].data).toMatchObject({ excludeConfidential: true, limits: 'Nothing above 5m' });
  });

  it('only acts within the scope and dates given', async () => {
    db.signDelegation.findMany.mockResolvedValue([{ userId: 'u-boss' }]);
    expect(await delegation.canActFor({ id: 'u-dep' }, 'u-boss', 'TASKS')).toBe('u-boss');
    expect(db.signDelegation.findMany.mock.calls[0][0].where).toMatchObject({ delegateId: 'u-dep', scopes: { has: 'TASKS' }, revokedAt: null });
    db.signDelegation.findMany.mockResolvedValue([]);
    expect(await delegation.canActFor({ id: 'u-dep' }, 'u-boss', 'TASKS')).toBeNull();
    expect(await delegation.canActFor({ id: 'u-boss' }, 'u-boss', 'TASKS')).toBe('u-boss');
  });

  it('a leave it starts from must be the person\'s own approved leave', async () => {
    db.user.findUnique.mockImplementation(async ({ where }) => ({ id: where.id, isActive: true, companyId: 'c1' }));
    db.leaveRequest.findFirst.mockResolvedValue(null);
    await expect(delegation.create(req(gm), { delegateId: 'u-dep', endsAt: new Date(Date.now() + 86400000).toISOString(), leaveRequestId: 'l1' })).rejects.toThrow(/approved leave/);
  });
});

/* ── Document editor: review, versions, revisions ─────────────────────── */

const draft = (over = {}) => ({ id: 'cd1', companyId: 'c1', reference: 'MWB/LTR/2027/0003', title: 'Offer', category: 'LETTER', blocks: [{ type: 'paragraph', text: 'Hi' }], fields: [], values: {}, images: [], status: 'DRAFT', reviewRound: 0, revision: 1, createdById: 'u-staff', confidential: false, margin: 'NORMAL', ...over });

describe('document review before signing', () => {
  it('sends it to reviewers and locks it while in review', async () => {
    db.composedDocument.findUnique.mockResolvedValue(draft());
    db.user.findMany.mockResolvedValue([{ id: 'u-gm' }]);
    db.composedSnapshot.findFirst.mockResolvedValue(null);
    db.composedSnapshot.create.mockResolvedValue({});
    db.composedReview.findMany.mockResolvedValue([]);
    db.composedComment.count.mockResolvedValue(0);
    await expect(builder.submitReview(req(staff), 'cd1', { reviewerIds: ['u-staff'] })).rejects.toThrow(/one to five reviewers/);
    await builder.submitReview(req(staff), 'cd1', { reviewerIds: ['u-gm'] });
    expect(db.composedReview.createMany).toHaveBeenCalledWith({ data: [{ documentId: 'cd1', round: 1, reviewerId: 'u-gm' }] });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-gm', title: 'A document to review' }));
    db.composedDocument.findUnique.mockResolvedValue(draft({ status: 'IN_REVIEW', reviewRound: 1 }));
    await expect(builder.updateComposed(req(staff), 'cd1', { title: 'x' })).rejects.toThrow(/in review/);
  });

  it('goes back to the writer when changes are asked, and is approved when every reviewer approves', async () => {
    db.composedDocument.findUnique.mockResolvedValue(draft({ status: 'IN_REVIEW', reviewRound: 1 }));
    db.composedReview.findMany.mockResolvedValue([{ id: 'rv1', reviewerId: 'u-gm', round: 1, status: 'PENDING' }, { id: 'rv2', reviewerId: 'u-hr', round: 1, status: 'APPROVED' }]);
    db.composedReview.updateMany.mockResolvedValue({ count: 1 });
    await expect(builder.decideReview(req(gm), 'cd1', { approve: false })).rejects.toThrow(/what needs to change/);
    const back = await builder.decideReview(req(gm), 'cd1', { approve: false, note: 'Fix the date' });
    expect(back.outcome).toBe('CHANGES_REQUESTED');
    expect(db.composedDocument.update).toHaveBeenCalledWith({ where: { id: 'cd1' }, data: { status: 'DRAFT' } });
    const ok = await builder.decideReview(req(gm), 'cd1', { approve: true });
    expect(ok.outcome).toBe('APPROVED');
    await expect(builder.decideReview(req(staff), 'cd1', { approve: true })).rejects.toThrow(/not a reviewer/);
  });

  it('must be reviewed again after changes before it is signed', async () => {
    db.composedDocument.findUnique.mockResolvedValue(draft({ reviewRound: 1, blocks: [{ type: 'signatures', signatories: [{ slot: 1, lines: ['x'], stamp: false }] }] }));
    await expect(builder.sendForSignature(req(staff), 'cd1', { signers: { 1: 'u-gm' } })).rejects.toThrow(/review again/);
  });

  it('shows only pictures uploaded to the document', () => {
    expect(() => builder.checkImages([{ type: 'image', key: 'docs/other-secret' }], [{ key: 'docs/mine' }])).toThrow(/Upload the picture/);
    expect(() => builder.checkImages([{ type: 'image', key: 'docs/mine' }], [{ key: 'docs/mine' }])).not.toThrow();
  });

  it('starts a controlled revision of a finalized document', async () => {
    db.composedDocument.findUnique.mockResolvedValue(draft({ status: 'SENT', reference: 'MWB/LTR/2027/0003-R2', revision: 2 }));
    db.composedDocument.findFirst.mockResolvedValue(null);
    db.composedDocument.create.mockImplementation(async ({ data }) => ({ id: 'cd2', ...data }));
    const out = await builder.newRevision(req(staff), 'cd1');
    expect(out).toMatchObject({ reference: 'MWB/LTR/2027/0003-R3', revision: 3, previousId: 'cd1' });
    db.composedDocument.findUnique.mockResolvedValue(draft());
    await expect(builder.newRevision(req(staff), 'cd1')).rejects.toThrow(/Only a finalized document/);
  });
});

describe('action centre', () => {
  it('knows the new places', () => {
    expect(centre.categoryOfLink('/doc-centre/knowledge?open=1')).toBe('KNOWLEDGE');
    expect(centre.categoryOfLink('/doc-centre/reservations?open=1')).toBe('RESOURCE');
    expect(centre.categoryOfLink('/doc-centre/compose/abc')).toBe('REVIEW');
    expect(centre.categoryOfLink('/doc-centre/visitors?open=1')).toBe('VISITOR');
  });
});
