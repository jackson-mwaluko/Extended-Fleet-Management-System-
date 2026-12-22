/*
 * E-Office memos, circulars and announcements. Written once, published to an
 * audience (everyone in the company, departments, roles, the writer's team, or
 * named people); each person reached gets a row that records when they read it
 * and, when acknowledgement is required, when they acknowledged it.
 *
 * Publishers (Super Admin, Group CEO, General Manager, HR Manager) publish
 * directly. Anyone else sends theirs for approval to a publisher or one of
 * their own managers; company-wide notices, directives and circulars need a
 * publisher. A notice can wait for a publish date and stop showing after its
 * expiry date. People who have not acknowledged are reminded every two days,
 * five times at most.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { canActFor } from './delegation.service.js';
import { getSecret } from './vault.js';
import { ownRole, personName } from './stamps.service.js';
import { teamIds } from './tasks.service.js';
import { USER_SELECT, bad, managersOf, nextNumber, peopleById, storeFiles } from './office.shared.js';

export const KINDS = ['MEMO', 'DIRECTIVE', 'CIRCULAR', 'DEPARTMENT_NOTICE', 'ANNOUNCEMENT', 'URGENT'];
const PREFIX = { MEMO: 'MEM', DIRECTIVE: 'DIR', CIRCULAR: 'CIR', DEPARTMENT_NOTICE: 'NOT', ANNOUNCEMENT: 'ANN', URGENT: 'URG' };
export const PUBLISHERS = ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER', 'HR_MANAGER'];
const NEEDS_PUBLISHER = ['DIRECTIVE', 'CIRCULAR'];
const EDITABLE = ['DRAFT', 'REJECTED'];
const MAX_AUDIENCE = 5000;
const LINK = (id) => `/doc-centre/notices?open=${id}`;
const MANAGE_LINK = (id) => `/doc-centre/notices/manage?open=${id}`;
export const isPublisher = (user) => PUBLISHERS.includes(ownRole(user));

const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long (at most ${max} characters).`);
  return s;
};
const when = (v, label) => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad(`${label} is not a valid date.`);
  return d;
};
const ids = (v) => [...new Set((Array.isArray(v) ? v : typeof v === 'string' && v.trim().startsWith('[') ? JSON.parse(v) : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean))];

function cleanAudience(a = {}) {
  const raw = typeof a === 'string' ? JSON.parse(a || '{}') : a || {};
  const out = {
    everyone: raw.everyone === true || raw.everyone === 'true',
    departmentIds: ids(raw.departmentIds).slice(0, 100),
    roles: ids(raw.roles).slice(0, 60),
    userIds: ids(raw.userIds).slice(0, 2000),
    myTeam: raw.myTeam === true || raw.myTeam === 'true',
  };
  if (!out.everyone && !out.departmentIds.length && !out.roles.length && !out.userIds.length && !out.myTeam) throw bad('Choose who it is for.');
  return out;
}

/** The people a notice reaches: active users of its company in the audience. */
export async function audienceUsers(notice) {
  const a = notice.audience || {};
  const inCompany = { OR: [{ companyId: notice.companyId }, { allCompanies: true }, { companies: { some: { id: notice.companyId } } }] };
  const or = [];
  if (a.everyone) or.push({});
  if (a.departmentIds?.length) or.push({ departmentId: { in: a.departmentIds } });
  if (a.roles?.length) or.push({ role: { in: a.roles } });
  const named = [...(a.userIds || [])];
  if (a.myTeam) named.push(...await teamIds({ id: notice.authorId, role: (await prisma.user.findUnique({ where: { id: notice.authorId }, select: { role: true } }))?.role }));
  if (named.length) or.push({ id: { in: [...new Set(named)] } });
  if (!or.length) return [];
  const users = await prisma.user.findMany({ where: { isActive: true, AND: [inCompany, { OR: or }] }, select: { id: true }, take: MAX_AUDIENCE + 1 });
  if (users.length > MAX_AUDIENCE) throw bad(`That reaches more than ${MAX_AUDIENCE} people. Choose a smaller audience.`);
  return users.map((u) => u.id);
}

/* ── Access ───────────────────────────────────────────────────────────── */

async function manages(user, n) {
  if (n.authorId === user.id || n.approverId === user.id) return true;
  if (n.status === 'PENDING_APPROVAL' && n.approverId && await canActFor(user, n.approverId, 'NOTICES')) return true;
  return isPublisher(user) && n.status !== 'DRAFT' && canAccessCompany(user, n.companyId);
}

async function loadFor(user, id) {
  const n = await prisma.officeNotice.findUnique({ where: { id: String(id) } });
  if (!n) throw ApiError.notFound('That notice was not found.');
  if (await manages(user, n)) return { n, manager: true };
  if (n.status === 'PUBLISHED') {
    const r = await prisma.officeNoticeRecipient.findUnique({ where: { noticeId_userId: { noticeId: n.id, userId: user.id } } });
    if (r) return { n, manager: false, mine: r };
  }
  throw ApiError.notFound('That notice was not found.');
}

/** The notice for someone who may open it, without marking it read (AI summaries). */
export async function readOnly(user, id) {
  const { n } = await loadFor(user, id);
  return n;
}

/** Who may approve this author's notices: publishers in the company, and the author's own managers. */
async function approversFor(user, companyId, { publisherOnly = false } = {}) {
  const publishers = await prisma.user.findMany({
    where: { isActive: true, role: { in: PUBLISHERS }, id: { not: user.id }, OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] },
    select: USER_SELECT, take: 50,
  });
  const managers = publisherOnly ? [] : await managersOf(user.id);
  const extra = managers.filter((m) => !publishers.some((p) => p.id === m));
  const managerRows = extra.length ? await prisma.user.findMany({ where: { id: { in: extra } }, select: USER_SELECT }) : [];
  return [...publishers.map((u) => ({ id: u.id, name: personName(u), jobTitle: u.jobTitle, publisher: true })), ...managerRows.map((u) => ({ id: u.id, name: personName(u), jobTitle: u.jobTitle, publisher: false }))];
}

export async function options(req) {
  const companyId = await resolveWriteCompanyId(req.user, { actingCompanyId: req.actingCompanyId }).catch(() => null);
  const [departments, approvers] = await Promise.all([
    prisma.department.findMany({ where: companyId ? { OR: [{ companyId }, { companyId: null }] } : {}, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    companyId ? approversFor(req.user, companyId) : [],
  ]);
  return { kinds: KINDS, isPublisher: isPublisher(req.user), departments, approvers, canPublishDirectly: isPublisher(req.user) };
}

/* ── Writing ──────────────────────────────────────────────────────────── */

function fields(body, current = {}) {
  const kind = String(body.kind ?? current.kind ?? 'MEMO').toUpperCase();
  if (!KINDS.includes(kind)) throw bad('Choose the kind of notice.');
  const out = {
    kind,
    title: text(body.title ?? current.title, 200, 'The title', true),
    body: text(body.body ?? current.body, 20000, 'The text', true),
    requiresAck: body.requiresAck !== undefined ? body.requiresAck === true || body.requiresAck === 'true' : current.requiresAck ?? kind === 'DIRECTIVE',
  };
  if (body.audience !== undefined) out.audience = cleanAudience(body.audience);
  const publishAt = when(body.publishAt, 'The publish date');
  const expiresAt = when(body.expiresAt, 'The expiry date');
  if (publishAt !== undefined) out.publishAt = publishAt;
  if (expiresAt !== undefined) out.expiresAt = expiresAt;
  const p = out.publishAt !== undefined ? out.publishAt : current.publishAt;
  const e = out.expiresAt !== undefined ? out.expiresAt : current.expiresAt;
  if (e && e <= new Date()) throw bad('The expiry date has already passed.');
  if (p && e && e <= p) throw bad('It must expire after it is published.');
  return out;
}

export async function create(req, body = {}, files = []) {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const data = fields(body);
  if (!data.audience) throw bad('Choose who it is for.');
  const stored = files.length ? await storeFiles(files, 10) : [];
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => tx.officeNotice.create({ data: {
        ...data, companyId, authorId: req.user.id, files: stored, number: await nextNumber(tx, 'officeNotice', companyId, PREFIX[data.kind]),
      } }));
    } catch (e) {
      if (e?.code !== 'P2002' || attempt >= 4) throw e;
    }
  }
}

export async function update(req, id, body = {}) {
  const { n } = await loadFor(req.user, id);
  if (n.authorId !== req.user.id) throw ApiError.forbidden('Only the writer can change it.');
  if (!EDITABLE.includes(n.status)) throw bad('It can no longer be changed. Withdraw it and write a new one.');
  return prisma.officeNotice.update({ where: { id: n.id }, data: { ...fields(body, n), status: 'DRAFT', decisionNote: n.status === 'REJECTED' ? n.decisionNote : null } });
}

export async function addFiles(req, id, files = []) {
  const { n } = await loadFor(req.user, id);
  if (n.authorId !== req.user.id || !EDITABLE.includes(n.status)) throw ApiError.forbidden('Files are added by the writer, before it is sent.');
  const existing = Array.isArray(n.files) ? n.files : [];
  if (existing.length + files.length > 10) throw bad('At most 10 files.');
  return prisma.officeNotice.update({ where: { id: n.id }, data: { files: [...existing, ...await storeFiles(files, 10)] } });
}

export async function remove(req, id) {
  const { n } = await loadFor(req.user, id);
  if (n.authorId !== req.user.id || !EDITABLE.includes(n.status)) throw bad('Only a draft can be deleted.');
  await prisma.officeNotice.delete({ where: { id: n.id } });
}

/** The writer sends it: publishers publish (or schedule); others send it for approval. */
export async function submit(req, id, { approverId } = {}) {
  const { n } = await loadFor(req.user, id);
  if (n.authorId !== req.user.id) throw ApiError.forbidden('Only the writer can send it.');
  if (!EDITABLE.includes(n.status)) throw bad('It has already been sent.');
  if (!(await audienceUsers(n)).length) throw bad('Nobody in this company is in the audience you chose.');
  if (isPublisher(req.user)) return release(n, req.user.id);
  const needPublisher = n.audience?.everyone || NEEDS_PUBLISHER.includes(n.kind);
  const allowed = await approversFor(req.user, n.companyId, { publisherOnly: needPublisher });
  const approver = allowed.find((a) => a.id === approverId);
  if (!approver) throw bad(needPublisher ? 'Choose a publisher (General Manager, Group CEO, HR Manager or Super Admin) to approve it.' : 'Choose who approves it: a publisher or your manager.');
  const out = await prisma.officeNotice.update({ where: { id: n.id }, data: { status: 'PENDING_APPROVAL', approverId: approver.id, decisionNote: null } });
  await notify({ userId: approver.id, type: 'NOTICE', title: 'A notice is waiting for your approval', message: `${n.number}: ${n.title} — from ${personName(req.user)}.`, link: MANAGE_LINK(n.id), email: true, severity: 'ACTION_REQUIRED' }).catch(() => null);
  return out;
}

export async function decide(req, id, { approve, note } = {}) {
  const { n } = await loadFor(req.user, id);
  if (n.status !== 'PENDING_APPROVAL') throw bad('It is not waiting for approval.');
  const forId = await canActFor(req.user, n.approverId, 'NOTICES');
  if (!forId) throw ApiError.forbidden('Only the chosen approver (or who acts for them) can decide.');
  if (forId !== req.user.id) await logActivity({ userId: req.user.id, action: 'EOFFICE_DELEGATED_DECISION', entity: 'OfficeNotice', entityId: n.id, metadata: { forUserId: forId, approve: !!approve } });
  const why = text(note, 1000, 'The note') || null;
  if (!approve) {
    if (!why) throw bad('Say why, so the writer can fix it.');
    const out = await prisma.officeNotice.update({ where: { id: n.id }, data: { status: 'REJECTED', decisionNote: why } });
    await notify({ userId: n.authorId, type: 'NOTICE', title: 'Your notice was sent back', message: `${n.number}: ${why}`, link: MANAGE_LINK(n.id), email: true }).catch(() => null);
    return out;
  }
  await prisma.officeNotice.update({ where: { id: n.id }, data: { approvedAt: new Date(), decisionNote: why } });
  const out = await release({ ...n, approvedAt: new Date() }, req.user.id);
  await notify({ userId: n.authorId, type: 'NOTICE', title: out.status === 'SCHEDULED' ? 'Your notice was approved and is scheduled' : 'Your notice was approved and published', message: `${n.number}: ${n.title}`, link: MANAGE_LINK(n.id) }).catch(() => null);
  return out;
}

/** Publish now, or wait for its publish date. */
async function release(n, byId) {
  if (n.publishAt && n.publishAt > new Date()) {
    return prisma.officeNotice.update({ where: { id: n.id }, data: { status: 'SCHEDULED', approvedAt: n.approvedAt || new Date(), approverId: n.approverId || byId } });
  }
  return publish(n);
}

/** Reaches everyone in the audience at that moment, and tells them. */
export async function publish(n) {
  const people = await audienceUsers(n);
  const claimed = await prisma.officeNotice.updateMany({ where: { id: n.id, status: { in: ['DRAFT', 'REJECTED', 'PENDING_APPROVAL', 'SCHEDULED'] } }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
  if (!claimed.count) return prisma.officeNotice.findUnique({ where: { id: n.id } });
  for (let i = 0; i < people.length; i += 1000) {
    await prisma.officeNoticeRecipient.createMany({ data: people.slice(i, i + 1000).map((userId) => ({ noticeId: n.id, userId })), skipDuplicates: true });
  }
  const urgent = n.kind === 'URGENT';
  const label = { MEMO: 'Memo', DIRECTIVE: 'Management directive', CIRCULAR: 'Circular', DEPARTMENT_NOTICE: 'Department notice', ANNOUNCEMENT: 'Announcement', URGENT: 'Urgent' }[n.kind];
  for (const userId of people.filter((u) => u !== n.authorId)) {
    await notify({
      userId, type: 'NOTICE', link: LINK(n.id), title: `${label}: ${n.title}`,
      message: n.requiresAck ? 'Please read and acknowledge it.' : String(n.body).replace(/\s+/g, ' ').slice(0, 160),
      email: urgent || n.requiresAck, severity: urgent || n.requiresAck ? 'ACTION_REQUIRED' : 'INFO',
    }).catch(() => null);
  }
  return prisma.officeNotice.findUnique({ where: { id: n.id } });
}

export async function withdraw(req, id, { note } = {}) {
  const { n, manager } = await loadFor(req.user, id);
  if (!manager || (n.authorId !== req.user.id && !isPublisher(req.user))) throw ApiError.forbidden('Only the writer or a publisher can withdraw it.');
  if (!['PENDING_APPROVAL', 'SCHEDULED', 'PUBLISHED'].includes(n.status)) throw bad('Only a sent notice can be withdrawn.');
  return prisma.officeNotice.update({ where: { id: n.id }, data: { status: 'WITHDRAWN', decisionNote: text(note, 1000, 'The note') || n.decisionNote } });
}

/* ── Reading ──────────────────────────────────────────────────────────── */

const live = (now = new Date()) => ({ status: 'PUBLISHED', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });

function shape(n, people, mine) {
  return {
    id: n.id, number: n.number, kind: n.kind, title: n.title, body: n.body, requiresAck: n.requiresAck, status: n.status,
    publishAt: n.publishAt, publishedAt: n.publishedAt, expiresAt: n.expiresAt, expired: !!(n.expiresAt && n.expiresAt <= new Date()),
    author: people.get(n.authorId) || null, approver: people.get(n.approverId) || null, decisionNote: n.decisionNote, audience: n.audience,
    files: (Array.isArray(n.files) ? n.files : []).map((f, index) => ({ index, name: f.name, type: f.type, size: f.size })),
    mine: mine ? { readAt: mine.readAt, acknowledgedAt: mine.acknowledgedAt } : null,
  };
}

/** My feed: what was published to me and has not expired. box: all | unread | pending (to acknowledge). */
export async function feed(user, { box = 'all', q, page = 1, pageSize = 30 } = {}) {
  const now = new Date();
  const where = { userId: user.id, notice: live(now) };
  if (box === 'unread') where.readAt = null;
  if (box === 'pending') { where.acknowledgedAt = null; where.notice = { ...live(now), requiresAck: true }; }
  const search = String(q || '').trim();
  if (search) where.notice = { ...where.notice, AND: [{ OR: [{ title: { contains: search, mode: 'insensitive' } }, { number: { contains: search, mode: 'insensitive' } }] }] };
  const size = Math.min(100, Math.max(1, Number(pageSize) || 30));
  const [rows, total, unread, pending] = await Promise.all([
    prisma.officeNoticeRecipient.findMany({ where, include: { notice: true }, orderBy: { notice: { publishedAt: 'desc' } }, skip: (Math.max(1, Number(page) || 1) - 1) * size, take: size }),
    prisma.officeNoticeRecipient.count({ where }),
    prisma.officeNoticeRecipient.count({ where: { userId: user.id, readAt: null, notice: live(now) } }),
    prisma.officeNoticeRecipient.count({ where: { userId: user.id, acknowledgedAt: null, notice: { ...live(now), requiresAck: true } } }),
  ]);
  const people = await peopleById(rows.map((r) => r.notice.authorId));
  return { rows: rows.map((r) => ({ ...shape(r.notice, people, r), body: String(r.notice.body).slice(0, 300) })), total, counts: { unread, pending } };
}

/** What I wrote, what waits for my approval, and (publishers) everything in the company. */
export async function manageList(req, { box = 'mine', status, page = 1, pageSize = 30 } = {}) {
  const user = req.user;
  let where;
  if (box === 'mine') where = { authorId: user.id };
  else if (box === 'approve') where = { approverId: user.id, status: 'PENDING_APPROVAL' };
  else if (box === 'company') {
    if (!isPublisher(user)) throw ApiError.forbidden('Only publishers see every notice.');
    const companyId = await resolveWriteCompanyId(user, { actingCompanyId: req.actingCompanyId, required: true });
    where = { companyId, status: { not: 'DRAFT' } };
  } else throw bad('Unknown list.');
  if (status) where.status = String(status);
  const size = Math.min(100, Math.max(1, Number(pageSize) || 30));
  const [rows, total] = await Promise.all([
    prisma.officeNotice.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (Math.max(1, Number(page) || 1) - 1) * size, take: size, include: { _count: { select: { recipients: true } } } }),
    prisma.officeNotice.count({ where }),
  ]);
  const ids = rows.map((r) => r.id);
  const [read, acked] = ids.length ? await Promise.all([
    prisma.officeNoticeRecipient.groupBy({ by: ['noticeId'], where: { noticeId: { in: ids }, readAt: { not: null } }, _count: true }),
    prisma.officeNoticeRecipient.groupBy({ by: ['noticeId'], where: { noticeId: { in: ids }, acknowledgedAt: { not: null } }, _count: true }),
  ]) : [[], []];
  const people = await peopleById(rows.flatMap((r) => [r.authorId, r.approverId]));
  const count = (list, id) => list.find((x) => x.noticeId === id)?._count || 0;
  return {
    total,
    rows: rows.map((n) => ({ ...shape(n, people), body: undefined, reached: n._count.recipients, read: count(read, n.id), acknowledged: count(acked, n.id) })),
  };
}

export async function detail(req, id) {
  const { n, manager, mine } = await loadFor(req.user, id);
  let me = mine;
  if (me && !me.readAt) me = await prisma.officeNoticeRecipient.update({ where: { id: me.id }, data: { readAt: new Date() } });
  if (!me && manager && n.status === 'PUBLISHED') me = await prisma.officeNoticeRecipient.findUnique({ where: { noticeId_userId: { noticeId: n.id, userId: req.user.id } } });
  const people = await peopleById([n.authorId, n.approverId]);
  return {
    ...shape(n, people, me),
    can: {
      edit: n.authorId === req.user.id && EDITABLE.includes(n.status),
      submit: n.authorId === req.user.id && EDITABLE.includes(n.status),
      decide: n.approverId === req.user.id && n.status === 'PENDING_APPROVAL',
      withdraw: manager && (n.authorId === req.user.id || isPublisher(req.user)) && ['PENDING_APPROVAL', 'SCHEDULED', 'PUBLISHED'].includes(n.status),
      acknowledge: !!me && n.requiresAck && !me.acknowledgedAt && n.status === 'PUBLISHED',
      register: manager && n.status !== 'DRAFT',
    },
  };
}

export async function acknowledge(req, id) {
  const { n, mine } = await loadFor(req.user, id);
  const me = mine || await prisma.officeNoticeRecipient.findUnique({ where: { noticeId_userId: { noticeId: n.id, userId: req.user.id } } });
  if (!me || n.status !== 'PUBLISHED') throw bad('There is nothing for you to acknowledge.');
  if (me.acknowledgedAt) return me;
  const now = new Date();
  return prisma.officeNoticeRecipient.update({ where: { id: me.id }, data: { acknowledgedAt: now, readAt: me.readAt || now } });
}

export async function file(req, id, index) {
  const { n } = await loadFor(req.user, id);
  const f = (Array.isArray(n.files) ? n.files : [])[Number(index)];
  if (!f) throw ApiError.notFound('That file was not found.');
  return { bytes: await getSecret(f.key), name: f.name, type: f.type };
}

/** The acknowledgement register: every person reached, when they read and acknowledged; totals by department. */
export async function register(req, id, { filter } = {}) {
  const { n, manager } = await loadFor(req.user, id);
  if (!manager) throw ApiError.forbidden('Only the writer, the approver and publishers see the register.');
  const where = { noticeId: n.id };
  if (filter === 'pending') where[n.requiresAck ? 'acknowledgedAt' : 'readAt'] = null;
  if (filter === 'done') where[n.requiresAck ? 'acknowledgedAt' : 'readAt'] = { not: null };
  const rows = await prisma.officeNoticeRecipient.findMany({ where, take: MAX_AUDIENCE });
  const users = rows.length ? await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: USER_SELECT }) : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  const all = await prisma.officeNoticeRecipient.findMany({ where: { noticeId: n.id }, select: { userId: true, readAt: true, acknowledgedAt: true } });
  const allUsers = all.length ? await prisma.user.findMany({ where: { id: { in: all.map((r) => r.userId) } }, select: { id: true, department: { select: { name: true } } } }) : [];
  const dept = new Map(allUsers.map((u) => [u.id, u.department?.name || 'No department']));
  const byDept = {};
  for (const r of all) {
    const d = dept.get(r.userId) || 'No department';
    byDept[d] ||= { department: d, reached: 0, read: 0, acknowledged: 0 };
    byDept[d].reached += 1;
    if (r.readAt) byDept[d].read += 1;
    if (r.acknowledgedAt) byDept[d].acknowledged += 1;
  }
  return {
    requiresAck: n.requiresAck,
    totals: { reached: all.length, read: all.filter((r) => r.readAt).length, acknowledged: all.filter((r) => r.acknowledgedAt).length },
    departments: Object.values(byDept).sort((a, b) => a.department.localeCompare(b.department)),
    people: rows.map((r) => {
      const u = byId.get(r.userId);
      return { userId: r.userId, name: u ? personName(u) : '—', jobTitle: u?.jobTitle || null, department: u?.department?.name || null, readAt: r.readAt, acknowledgedAt: r.acknowledgedAt, reminders: r.reminders };
    }).sort((a, b) => Number(!!a.acknowledgedAt) - Number(!!b.acknowledgedAt) || a.name.localeCompare(b.name)),
  };
}

/** Management statistics: notices published in the period, reach, read and acknowledgement rates. */
export async function stats(req, { days = 90 } = {}) {
  if (!isPublisher(req.user)) throw ApiError.forbidden('Only publishers see communication statistics.');
  const companyId = await resolveWriteCompanyId(req.user, { actingCompanyId: req.actingCompanyId, required: true });
  const since = new Date(Date.now() - Math.min(730, Math.max(1, Number(days) || 90)) * 86400000);
  const notices = await prisma.officeNotice.findMany({ where: { companyId, status: { in: ['PUBLISHED', 'WITHDRAWN'] }, publishedAt: { gte: since } }, select: { id: true, kind: true, requiresAck: true } });
  const nIds = notices.map((n) => n.id);
  const ackIds = notices.filter((n) => n.requiresAck).map((n) => n.id);
  const [reached, read, ackReached, acked] = nIds.length ? await Promise.all([
    prisma.officeNoticeRecipient.count({ where: { noticeId: { in: nIds } } }),
    prisma.officeNoticeRecipient.count({ where: { noticeId: { in: nIds }, readAt: { not: null } } }),
    prisma.officeNoticeRecipient.count({ where: { noticeId: { in: ackIds } } }),
    prisma.officeNoticeRecipient.count({ where: { noticeId: { in: ackIds }, acknowledgedAt: { not: null } } }),
  ]) : [0, 0, 0, 0];
  const byKind = Object.fromEntries(KINDS.map((k) => [k, notices.filter((n) => n.kind === k).length]));
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  return { published: notices.length, byKind, reached, readRate: pct(read, reached), acknowledgementRate: pct(acked, ackReached), pendingAcknowledgements: ackReached - acked };
}

/* ── Scheduler (every 15 minutes) ─────────────────────────────────────── */

export async function runNoticeJobs(now = new Date()) {
  const due = await prisma.officeNotice.findMany({ where: { status: 'SCHEDULED', publishAt: { lte: now } }, take: 200 });
  for (const n of due) await publish(n).catch(() => null);
  // Reminders: not acknowledged, every two days, five times at most.
  const before = new Date(now.getTime() - 48 * 3600000);
  const waiting = await prisma.officeNoticeRecipient.findMany({
    where: { acknowledgedAt: null, reminders: { lt: 5 }, notice: { ...live(now), requiresAck: true, publishedAt: { lt: before } }, OR: [{ remindedAt: null }, { remindedAt: { lt: before } }] },
    include: { notice: { select: { id: true, number: true, title: true } } }, take: 3000,
  });
  for (const r of waiting) {
    const claimed = await prisma.officeNoticeRecipient.updateMany({ where: { id: r.id, reminders: r.reminders }, data: { remindedAt: now, reminders: { increment: 1 } } });
    if (!claimed.count) continue;
    await notify({ userId: r.userId, type: 'NOTICE', title: 'Please acknowledge', message: `${r.notice.number}: ${r.notice.title} is waiting for your acknowledgement.`, link: LINK(r.notice.id), email: r.reminders >= 1, severity: 'ACTION_REQUIRED' }).catch(() => null);
  }
  return { published: due.length, reminded: waiting.length };
}
