/*
 * E-Office tasks: a manager gives work to people in their team; it appears in
 * each person's My To-Do at once, with notifications on the way (assigned,
 * due tomorrow, overdue, done, comments). A person's own to-dos stay in Notes
 * (type TODO) and My To-Do shows them beside the assigned ones.
 *
 * Someone's team: their direct reports (Employee.managerId), everyone in a
 * department they manage (Department.managerId), and the officers, assistants
 * and interns of their department on the role ladder in their companies.
 * Executives may give a task to anyone in a company they can open.
 */
import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { DEPARTMENTS, EXECUTIVE_ROLES } from '../../config/roleLadder.js';
import { notify } from '../notification.service.js';
import { getSecret } from './vault.js';
import { ownRole, personName } from './stamps.service.js';
import { USER_SELECT, bad, dueFrom, nextNumber, peopleById, person, storeFiles } from './office.shared.js';
import { canActFor } from './delegation.service.js';

export const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
export const STATUSES = ['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED'];
const OPEN = ['TODO', 'IN_PROGRESS'];
const MAX_ASSIGNEES = 100;
const LINK = (id) => `/doc-centre/tasks?open=${id}`;
const TEAM_LINK = (id) => `/doc-centre/team-tasks?open=${id}`;

const isExecutive = (user) => EXECUTIVE_ROLES.includes(ownRole(user));

/* ── Team ─────────────────────────────────────────────────────────────── */

/** The user ids of someone's team (not including them). */
export async function teamIds(user) {
  const role = ownRole(user);
  const ladder = DEPARTMENTS.find((d) => d.manager.includes(role));
  const [me, depts] = await Promise.all([
    prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true } }),
    prisma.department.findMany({ where: { managerId: user.id }, select: { id: true } }),
  ]);
  const deptIds = depts.map((d) => d.id);
  const companies = ladder ? await accessibleCompanyIds(user) : [];
  const companyWhere = companies === 'ALL' ? {} : { OR: [{ companyId: { in: companies } }, { companies: { some: { id: { in: companies } } } }] };
  const [reports, deptEmployees, deptUsers, ladderUsers] = await Promise.all([
    me ? prisma.employee.findMany({ where: { managerId: me.id, userId: { not: null } }, select: { userId: true } }) : [],
    deptIds.length ? prisma.employee.findMany({ where: { departmentId: { in: deptIds }, userId: { not: null } }, select: { userId: true } }) : [],
    deptIds.length ? prisma.user.findMany({ where: { departmentId: { in: deptIds } }, select: { id: true } }) : [],
    ladder && (companies === 'ALL' || companies.length)
      ? prisma.user.findMany({ where: { role: { in: [ladder.officer, ladder.assistant, ladder.intern] }, ...companyWhere }, select: { id: true } }) : [],
  ]);
  const ids = new Set([...reports.map((r) => r.userId), ...deptEmployees.map((r) => r.userId), ...deptUsers.map((u) => u.id), ...ladderUsers.map((u) => u.id)]);
  ids.delete(user.id);
  if (!ids.size) return [];
  const active = await prisma.user.findMany({ where: { id: { in: [...ids] }, isActive: true }, select: { id: true } });
  return active.map((u) => u.id);
}

/** Who this user may give a task to, for the picker. */
export async function team(user, { q = '' } = {}) {
  const search = String(q || '').trim();
  const nameWhere = search ? { OR: [{ firstName: { contains: search, mode: 'insensitive' } }, { lastName: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }, { jobTitle: { contains: search, mode: 'insensitive' } }] } : {};
  const ids = await teamIds(user);
  const teamRows = ids.length ? await prisma.user.findMany({ where: { id: { in: ids }, ...nameWhere }, select: USER_SELECT, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], take: 200 }) : [];
  const members = teamRows.map((u) => ({ ...person(u), team: true }));
  if (!isExecutive(user)) return { canAssign: members.length > 0, anyone: false, people: members };
  // Executives: their team first, then anyone they can reach when searching.
  let others = [];
  if (search) {
    const companies = await accessibleCompanyIds(user);
    const scope = companies === 'ALL' ? {} : { OR: [{ companyId: { in: companies } }, { allCompanies: true }, { companies: { some: { id: { in: companies } } } }] };
    const rows = await prisma.user.findMany({ where: { isActive: true, id: { notIn: [user.id, ...ids] }, AND: [scope, nameWhere] }, select: USER_SELECT, orderBy: [{ firstName: 'asc' }], take: 30 });
    others = rows.map((u) => ({ ...person(u), team: false }));
  }
  return { canAssign: true, anyone: true, people: [...members, ...others] };
}

async function mayAssignTo(user, assignee) {
  if (assignee.id === user.id) return true;
  if ((await teamIds(user)).includes(assignee.id)) return true;
  if (!isExecutive(user)) return false;
  return !assignee.companyId || canAccessCompany(user, assignee.companyId);
}

/* ── Reading ──────────────────────────────────────────────────────────── */

async function canSee(user, task, team) {
  if (task.assigneeId === user.id || task.assignedById === user.id) return true;
  if (OPEN.includes(task.status) && await canActFor(user, task.assigneeId, 'TASKS')) return true;
  if ((team || await teamIds(user)).includes(task.assigneeId)) return true;
  return isExecutive(user) && canAccessCompany(user, task.companyId);
}

const overdue = (t) => !!t.dueDate && OPEN.includes(t.status) && new Date(t.dueDate) < new Date();

function shape(t, people) {
  return {
    id: t.id, number: t.number, title: t.title, description: t.description, priority: t.priority, status: t.status,
    progress: t.progress, dueDate: t.dueDate, overdue: overdue(t), batchId: t.batchId, companyId: t.companyId,
    sourceModule: t.sourceModule, sourceId: t.sourceId, completedAt: t.completedAt, completedNote: t.completedNote,
    createdAt: t.createdAt, updatedAt: t.updatedAt,
    assignee: people.get(t.assigneeId) || null, assignedBy: people.get(t.assignedById) || null,
    attachments: (Array.isArray(t.attachments) ? t.attachments : []).map((f, index) => ({ index, name: f.name, type: f.type, size: f.size })),
    commentCount: t._count?.comments ?? undefined,
  };
}

/**
 * box 'mine' — given to me; 'team' — my team's (and what I gave anyone);
 * 'assigned' — what I gave. Counts cover the box whatever the filters.
 */
export async function list(user, { box = 'mine', status, q, priority, assigneeId, page = 1, pageSize = 50 } = {}) {
  let where;
  if (box === 'mine') where = { assigneeId: user.id };
  else if (box === 'assigned') where = { assignedById: user.id, assigneeId: { not: user.id } };
  else if (box === 'team') {
    const ids = await teamIds(user);
    where = { OR: [{ assigneeId: { in: ids } }, { assignedById: user.id, assigneeId: { not: user.id } }] };
  } else throw bad('Unknown list.');
  const filters = [];
  if (status === 'OPEN') filters.push({ status: { in: OPEN } });
  else if (status === 'OVERDUE') filters.push({ status: { in: OPEN }, dueDate: { lt: new Date() } });
  else if (STATUSES.includes(status)) filters.push({ status });
  if (PRIORITIES.includes(priority)) filters.push({ priority });
  if (assigneeId) filters.push({ assigneeId: String(assigneeId) });
  const search = String(q || '').trim();
  if (search) filters.push({ OR: [{ title: { contains: search, mode: 'insensitive' } }, { number: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }] });
  const now = new Date();
  const size = Math.min(200, Math.max(1, Number(pageSize) || 50));
  const skip = (Math.max(1, Number(page) || 1) - 1) * size;
  const [rows, total, open, late, done] = await Promise.all([
    prisma.officeTask.findMany({
      where: { AND: [where, ...filters] },
      orderBy: [{ status: 'asc' }, { dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      include: { _count: { select: { comments: true } } }, skip, take: size,
    }),
    prisma.officeTask.count({ where: { AND: [where, ...filters] } }),
    prisma.officeTask.count({ where: { AND: [where, { status: { in: OPEN } }] } }),
    prisma.officeTask.count({ where: { AND: [where, { status: { in: OPEN }, dueDate: { lt: now } }] } }),
    prisma.officeTask.count({ where: { AND: [where, { status: 'DONE', completedAt: { gte: new Date(now.getTime() - 30 * 86400000) } }] } }),
  ]);
  const people = await peopleById(rows.flatMap((t) => [t.assigneeId, t.assignedById]));
  return { rows: rows.map((t) => shape(t, people)), total, counts: { open, overdue: late, doneLast30Days: done } };
}

/** Per person in my team: open, overdue, done in 30 days (the Team Tasks board header). */
export async function teamLoad(user) {
  const ids = await teamIds(user);
  if (!ids.length) return [];
  const since = new Date(Date.now() - 30 * 86400000);
  const [open, late, done, people] = await Promise.all([
    prisma.officeTask.groupBy({ by: ['assigneeId'], where: { assigneeId: { in: ids }, status: { in: OPEN } }, _count: true }),
    prisma.officeTask.groupBy({ by: ['assigneeId'], where: { assigneeId: { in: ids }, status: { in: OPEN }, dueDate: { lt: new Date() } }, _count: true }),
    prisma.officeTask.groupBy({ by: ['assigneeId'], where: { assigneeId: { in: ids }, status: 'DONE', completedAt: { gte: since } }, _count: true }),
    peopleById(ids),
  ]);
  const count = (rows, id) => rows.find((r) => r.assigneeId === id)?._count || 0;
  return ids.map((id) => ({ person: people.get(id), open: count(open, id), overdue: count(late, id), doneLast30Days: count(done, id) }))
    .filter((r) => r.person)
    .sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.person.name.localeCompare(b.person.name));
}

async function load(user, id) {
  const task = await prisma.officeTask.findUnique({ where: { id } });
  if (!task || !(await canSee(user, task))) throw ApiError.notFound('That task was not found.');
  return task;
}

export async function detail(user, id) {
  const task = await prisma.officeTask.findUnique({ where: { id }, include: { comments: { orderBy: { createdAt: 'asc' } } } });
  if (!task || !(await canSee(user, task))) throw ApiError.notFound('That task was not found.');
  const people = await peopleById([task.assigneeId, task.assignedById, ...task.comments.map((c) => c.userId)]);
  const isAssignee = task.assigneeId === user.id;
  const isAssigner = task.assignedById === user.id;
  return {
    ...shape(task, people),
    comments: task.comments.map((c) => ({ id: c.id, kind: c.kind, body: c.body, at: c.createdAt, by: people.get(c.userId) || null })),
    can: {
      work: isAssignee && OPEN.includes(task.status),
      edit: isAssigner && task.status !== 'DONE',
      cancel: isAssigner && OPEN.includes(task.status),
      reopen: (isAssigner || isAssignee) && ['DONE', 'CANCELLED'].includes(task.status),
      comment: true,
    },
  };
}

export async function file(user, id, index) {
  const task = await load(user, id);
  const f = (Array.isArray(task.attachments) ? task.attachments : [])[Number(index)];
  if (!f) throw ApiError.notFound('That file was not found.');
  return { bytes: await getSecret(f.key), name: f.name, type: f.type };
}

/* ── Writing ──────────────────────────────────────────────────────────── */

const text = (v, max, label) => {
  const s = String(v ?? '').trim();
  if (s.length > max) throw bad(`${label} is too long (at most ${max} characters).`);
  return s;
};

function parseIds(v) {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string' && v.trim().startsWith('[')) { try { return JSON.parse(v).map(String); } catch { throw bad('The people list is not valid.'); } }
  return String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** One task per person; several people share a batch. Each is told at once. */
export async function create(req, body, files = []) {
  const user = req.user;
  const title = text(body.title, 200, 'The title');
  if (!title) throw bad('Give the task a title.');
  const description = text(body.description, 5000, 'The description') || null;
  const priority = PRIORITIES.includes(body.priority) ? body.priority : 'NORMAL';
  const dueDate = dueFrom(body.dueDate) ?? null;
  const ids = [...new Set(parseIds(body.assigneeIds))];
  if (!ids.length) throw bad('Choose who the task is for.');
  if (ids.length > MAX_ASSIGNEES) throw bad(`At most ${MAX_ASSIGNEES} people at once.`);
  const assignees = await prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, companyId: true, firstName: true, lastName: true, email: true } });
  if (assignees.length !== ids.length) throw bad('Someone chosen is no longer an active user.');
  for (const a of assignees) {
    if (!(await mayAssignTo(user, a))) throw ApiError.forbidden(`${personName(a)} is not in your team. You can give tasks to your direct reports and the people in departments you manage.`);
  }
  const attachments = files.length ? await storeFiles(files) : null;
  const batchId = assignees.length > 1 ? crypto.randomUUID() : null;
  const fallbackCompany = req.actingCompanyId || user.companyId || null;
  const created = [];
  for (const a of assignees) {
    const companyId = a.companyId || fallbackCompany;
    if (!companyId) throw bad(`${personName(a)} has no company, so the task cannot be numbered.`);
    // Numbering is find-then-write: retry on a clash with someone saving at the same moment.
    for (let attempt = 0; ; attempt += 1) {
      try {
        created.push(await prisma.$transaction(async (tx) => {
          const number = await nextNumber(tx, 'officeTask', companyId, 'TSK');
          const t = await tx.officeTask.create({ data: { companyId, number, title, description, priority, dueDate, assigneeId: a.id, assignedById: user.id, batchId, attachments: attachments || undefined } });
          await tx.officeTaskComment.create({ data: { taskId: t.id, userId: user.id, kind: 'STATUS', body: a.id === user.id ? 'Added to my to-do' : `Assigned to ${personName(a)}` } });
          return t;
        }));
        break;
      } catch (e) {
        if (e?.code !== 'P2002' || attempt >= 4) throw e;
      }
    }
  }
  const from = personName(user);
  await Promise.all(created.filter((t) => t.assigneeId !== user.id).map((t) => notify({
    userId: t.assigneeId, type: 'TASK', title: `New task from ${from}`,
    message: `${t.title}${t.dueDate ? ` — due ${t.dueDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' })}` : ''}`,
    link: LINK(t.id), email: true, severity: ['HIGH', 'URGENT'].includes(t.priority) ? 'ACTION_REQUIRED' : 'INFO',
  }).catch(() => null)));
  return created;
}

/** The person who gave the task changes its title, notes, priority or due date. */
export async function update(req, id, body) {
  const task = await load(req.user, id);
  if (task.assignedById !== req.user.id) throw ApiError.forbidden('Only the person who gave this task can change it.');
  if (task.status === 'DONE') throw bad('This task is done. Reopen it first.');
  const data = {};
  const changed = [];
  if (body.title !== undefined) { data.title = text(body.title, 200, 'The title'); if (!data.title) throw bad('Give the task a title.'); if (data.title !== task.title) changed.push('title'); }
  if (body.description !== undefined) { data.description = text(body.description, 5000, 'The description') || null; if (data.description !== task.description) changed.push('notes'); }
  if (body.priority !== undefined) { if (!PRIORITIES.includes(body.priority)) throw bad('Unknown priority.'); data.priority = body.priority; if (data.priority !== task.priority) changed.push('priority'); }
  if (body.dueDate !== undefined) {
    data.dueDate = dueFrom(body.dueDate);
    if (String(data.dueDate?.getTime?.() ?? '') !== String(task.dueDate?.getTime?.() ?? '')) { changed.push('due date'); data.dueReminderAt = null; data.overdueNotifiedAt = null; }
  }
  if (!changed.length) return task;
  const out = await prisma.$transaction(async (tx) => {
    const t = await tx.officeTask.update({ where: { id }, data });
    await tx.officeTaskComment.create({ data: { taskId: id, userId: req.user.id, kind: 'EDIT', body: `Changed the ${changed.join(', ')}` } });
    return t;
  });
  if (task.assigneeId !== req.user.id) {
    await notify({ userId: task.assigneeId, type: 'TASK', title: 'A task you have was changed', message: `${out.title}: ${personName(req.user)} changed the ${changed.join(', ')}.`, link: LINK(id) }).catch(() => null);
  }
  return out;
}

/**
 * The assignee moves it along (TODO, IN_PROGRESS with progress, DONE with a
 * note); the giver cancels it; either reopens a done or cancelled one.
 */
export async function setStatus(req, id, { status, progress, note } = {}) {
  const user = req.user;
  const task = await load(user, id);
  const forId = task.assigneeId !== user.id ? await canActFor(user, task.assigneeId, 'TASKS') : null;
  const isAssignee = task.assigneeId === user.id || !!forId;
  const isAssigner = task.assignedById === user.id;
  const cleanNote = text(note, 2000, 'The note') || null;
  const data = {};
  let log;
  if (status === 'CANCELLED') {
    if (!isAssigner) throw ApiError.forbidden('Only the person who gave this task can cancel it.');
    if (!OPEN.includes(task.status)) throw bad('Only an open task can be cancelled.');
    Object.assign(data, { status });
    log = `Cancelled${cleanNote ? `: ${cleanNote}` : ''}`;
  } else if (status === 'TODO' && ['DONE', 'CANCELLED'].includes(task.status)) {
    if (!isAssigner && !isAssignee) throw ApiError.forbidden('You cannot reopen this task.');
    Object.assign(data, { status: 'TODO', completedAt: null, completedNote: null, overdueNotifiedAt: null });
    log = `Reopened${cleanNote ? `: ${cleanNote}` : ''}`;
  } else if (['TODO', 'IN_PROGRESS', 'DONE'].includes(status)) {
    if (!isAssignee) throw ApiError.forbidden('Only the person the task is for can update its progress.');
    if (!OPEN.includes(task.status)) throw bad('This task is closed. Reopen it first.');
    if (status === 'DONE') {
      Object.assign(data, { status, progress: 100, completedAt: new Date(), completedNote: cleanNote });
      log = `Marked done${cleanNote ? `: ${cleanNote}` : ''}`;
    } else {
      const p = progress === undefined || progress === null || progress === '' ? task.progress : Math.round(Number(progress));
      if (!Number.isFinite(p) || p < 0 || p > 100) throw bad('Progress is a number from 0 to 100.');
      Object.assign(data, { status, progress: status === 'TODO' && p === 100 ? 0 : p });
      log = `${status === 'IN_PROGRESS' ? 'In progress' : 'To do'} — ${data.progress}%${cleanNote ? `: ${cleanNote}` : ''}`;
    }
  } else throw bad('Unknown status.');
  const out = await prisma.$transaction(async (tx) => {
    const t = await tx.officeTask.update({ where: { id }, data });
    await tx.officeTaskComment.create({ data: { taskId: id, userId: user.id, kind: 'STATUS', body: log } });
    return t;
  });
  const other = isAssignee ? task.assignedById : task.assigneeId;
  if (other && other !== user.id && (out.status !== task.status || status === 'DONE')) {
    const titles = { DONE: 'Task done', CANCELLED: 'Task cancelled', TODO: 'Task reopened', IN_PROGRESS: 'Task started' };
    await notify({ userId: other, type: 'TASK', title: titles[out.status] || 'Task updated', message: `${out.title} — ${personName(user)}: ${log}`, link: other === task.assignedById ? TEAM_LINK(id) : LINK(id), email: out.status === 'DONE' }).catch(() => null);
  }
  return out;
}

export async function comment(req, id, { body } = {}) {
  const task = await load(req.user, id);
  const clean = text(body, 3000, 'The comment');
  if (!clean) throw bad('Write a comment first.');
  const c = await prisma.officeTaskComment.create({ data: { taskId: id, userId: req.user.id, kind: 'COMMENT', body: clean } });
  const tell = [task.assigneeId, task.assignedById].filter((u) => u && u !== req.user.id);
  await Promise.all([...new Set(tell)].map((u) => notify({ userId: u, type: 'TASK', title: `${personName(req.user)} commented on a task`, message: `${task.title}: ${clean.slice(0, 160)}`, link: u === task.assignedById ? TEAM_LINK(id) : LINK(id) }).catch(() => null)));
  return c;
}

/** The giver adds files later; the assignee adds files when working on it. */
export async function addFiles(req, id, files = []) {
  const task = await load(req.user, id);
  if (![task.assigneeId, task.assignedById].includes(req.user.id)) throw ApiError.forbidden('Only the people on this task can add files.');
  const existing = Array.isArray(task.attachments) ? task.attachments : [];
  if (existing.length + files.length > 10) throw bad('A task holds at most 10 files.');
  const added = await storeFiles(files);
  await prisma.$transaction([
    prisma.officeTask.update({ where: { id }, data: { attachments: [...existing, ...added] } }),
    prisma.officeTaskComment.create({ data: { taskId: id, userId: req.user.id, kind: 'EDIT', body: `Added ${added.map((f) => f.name).join(', ')}` } }),
  ]);
}

/* ── Reminders (scheduler, daily) ─────────────────────────────────────── */

/** Due within a day: tell the assignee once. Overdue: tell the assignee and the giver once. */
export async function runTaskReminders(now = new Date()) {
  const soon = await prisma.officeTask.findMany({ where: { status: { in: OPEN }, dueReminderAt: null, dueDate: { gte: now, lte: new Date(now.getTime() + 26 * 3600000) } }, take: 2000 });
  for (const t of soon) {
    await notify({ userId: t.assigneeId, type: 'TASK', title: 'Task due soon', message: `${t.title} is due ${t.dueDate.toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' })}.`, link: LINK(t.id), email: true }).catch(() => null);
    await prisma.officeTask.update({ where: { id: t.id }, data: { dueReminderAt: now } });
  }
  const late = await prisma.officeTask.findMany({ where: { status: { in: OPEN }, overdueNotifiedAt: null, dueDate: { lt: now } }, take: 2000 });
  const people = await peopleById(late.map((t) => t.assigneeId));
  for (const t of late) {
    await notify({ userId: t.assigneeId, type: 'TASK', title: 'Task overdue', message: `${t.title} was due and is not done yet.`, link: LINK(t.id), email: true, severity: 'ACTION_REQUIRED' }).catch(() => null);
    if (t.assignedById && t.assignedById !== t.assigneeId) {
      await notify({ userId: t.assignedById, type: 'TASK', title: 'A task you gave is overdue', message: `${t.title} — ${people.get(t.assigneeId)?.name || 'the assignee'} has not finished it.`, link: TEAM_LINK(t.id), email: true }).catch(() => null);
    }
    await prisma.officeTask.update({ where: { id: t.id }, data: { overdueNotifiedAt: now } });
  }
  return { dueSoon: soon.length, overdue: late.length };
}
