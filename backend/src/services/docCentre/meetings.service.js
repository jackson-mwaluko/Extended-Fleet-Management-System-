/*
 * E-Office meetings: schedule a meeting (once or as a series of up to 12),
 * invite colleagues and outside guests, share the agenda and papers, collect
 * replies. Afterwards the secretary writes the minutes (attendance, discussion,
 * decisions, resolutions, action points); participants review them and the
 * chair approves. Approving turns every action point into a task in the
 * owner's My To-Do, so its progress is followed where all tasks are; the
 * minutes can then be laid out on the letterhead and sent for signing through
 * the document builder.
 */
import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { getSecret } from './vault.js';
import { personName } from './stamps.service.js';
import { createComposed, updateComposed } from './builder.service.js';
import { OFFICE_TZ, bad, dueFrom, nextNumber, peopleById, storeFiles } from './office.shared.js';

export const REPEATS = ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'];
const RESPONSES = ['ACCEPTED', 'DECLINED'];
const ATTENDANCE = ['PRESENT', 'APOLOGY', 'ABSENT'];
const MAX_PEOPLE = 200;
const LINK = (id) => `/doc-centre/meetings?open=${id}`;
const fmt = (d) => new Date(d).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: OFFICE_TZ });

const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long (at most ${max} characters).`);
  return s;
};
const parse = (v, fallback) => {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { throw bad('Some of the details are not valid.'); }
};
const ids = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean))];

function times(body, current = {}) {
  const start = body.start !== undefined ? new Date(body.start) : current.start;
  const end = body.end !== undefined ? new Date(body.end) : current.end;
  if (!start || Number.isNaN(new Date(start).getTime())) throw bad('Choose when it starts.');
  if (!end || Number.isNaN(new Date(end).getTime())) throw bad('Choose when it ends.');
  if (end <= start) throw bad('It must end after it starts.');
  if (end - start > 12 * 3600000) throw bad('A meeting can last at most 12 hours.');
  return { start, end };
}

function cleanAgenda(v) {
  const list = parse(v, []);
  if (!Array.isArray(list)) throw bad('The agenda is not valid.');
  if (list.length > 40) throw bad('At most 40 agenda items.');
  return list.map((a, i) => ({
    title: text(a?.title, 300, `Agenda item ${i + 1}`, true),
    presenter: text(a?.presenter, 120, 'The presenter') || null,
    notes: text(a?.notes, 2000, 'The notes') || null,
  }));
}

function cleanGuests(v) {
  const list = parse(v, []);
  if (!Array.isArray(list)) throw bad('The guest list is not valid.');
  return list.slice(0, 50).map((g) => ({ name: text(g?.name, 120, 'A guest name', true), organisation: text(g?.organisation, 160, 'The organisation') || null, email: text(g?.email, 200, 'The email') || null }));
}

function cleanOnline(v) {
  const s = text(v, 500, 'The online link');
  if (s && !/^https:\/\//i.test(s)) throw bad('The online link must start with https://');
  return s || null;
}

/* ── Access ───────────────────────────────────────────────────────────── */

const isRunner = (m, userId) => [m.organizerId, m.chairId, m.secretaryId].includes(userId);
const minuteWriter = (m, userId) => m.secretaryId ? [m.secretaryId, m.organizerId].includes(userId) : [m.organizerId, m.chairId].includes(userId);
const approver = (m) => m.chairId || m.organizerId;

async function load(user, id, { include = true } = {}) {
  const m = await prisma.officeMeeting.findUnique({ where: { id: String(id) }, include: include ? { participants: true } : undefined });
  if (!m) throw ApiError.notFound('That meeting was not found.');
  const invited = m.participants?.some((p) => p.userId === user.id);
  if (!invited && !isRunner(m, user.id)) throw ApiError.notFound('That meeting was not found.');
  return m;
}

async function checkPeople(user, list, companyId) {
  if (list.length > MAX_PEOPLE) throw bad(`At most ${MAX_PEOPLE} people.`);
  if (!list.length) return [];
  const rows = await prisma.user.findMany({ where: { id: { in: list }, isActive: true }, select: { id: true, companyId: true, firstName: true, lastName: true, email: true } });
  if (rows.length !== list.length) throw bad('Someone chosen is no longer an active user.');
  for (const u of rows) {
    if (u.companyId && u.companyId !== companyId && !canAccessCompany(user, u.companyId)) throw bad(`${personName(u)} is in a company you cannot reach.`);
  }
  return rows;
}

/* ── Scheduling ───────────────────────────────────────────────────────── */

export function series(start, end, repeat, count) {
  const out = [{ start, end }];
  if (!repeat) return out;
  const n = Math.min(12, Math.max(2, Number(count) || 4));
  const length = end - start;
  for (let i = 1; i < n; i += 1) {
    const s = new Date(start);
    if (repeat === 'DAILY') s.setUTCDate(s.getUTCDate() + i);
    if (repeat === 'WEEKLY') s.setUTCDate(s.getUTCDate() + 7 * i);
    if (repeat === 'BIWEEKLY') s.setUTCDate(s.getUTCDate() + 14 * i);
    if (repeat === 'MONTHLY') s.setUTCMonth(s.getUTCMonth() + i);
    out.push({ start: s, end: new Date(s.getTime() + length) });
  }
  return out;
}

/** Who is already busy then (other meetings, accepted appointments), so the organiser can see clashes. */
export async function clashes(user, { start, end, participantIds, exceptId } = {}) {
  const { start: s, end: e } = times({ start, end });
  const people = ids(participantIds).slice(0, MAX_PEOPLE);
  if (!people.length) return { busy: [] };
  const [meetings, appts] = await Promise.all([
    prisma.officeMeetingParticipant.findMany({ where: { userId: { in: people }, response: { not: 'DECLINED' }, meeting: { status: 'SCHEDULED', start: { lt: e }, end: { gt: s }, ...(exceptId ? { id: { not: exceptId } } : {}) } }, select: { userId: true, meeting: { select: { title: true } } } }),
    prisma.officeAppointment.findMany({ where: { hostId: { in: people }, status: { in: ['ACCEPTED', 'PENDING', 'PROPOSED'] }, start: { lt: e }, end: { gt: s } }, select: { hostId: true } }),
  ]);
  const names = await peopleById(people);
  const busy = new Map();
  for (const r of meetings) busy.set(r.userId, `In “${r.meeting.title}”`);
  for (const a of appts) if (!busy.has(a.hostId)) busy.set(a.hostId, 'Has an appointment');
  return { busy: [...busy].map(([userId, why]) => ({ userId, name: names.get(userId)?.name || '—', why })) };
}

export async function create(req, body = {}, files = []) {
  const user = req.user;
  const companyId = await resolveWriteCompanyId(user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const { start, end } = times(body);
  if (start < new Date(Date.now() - 5 * 60000)) throw bad('That time has already passed.');
  const repeat = body.repeat ? String(body.repeat).toUpperCase() : null;
  if (repeat && !REPEATS.includes(repeat)) throw bad('Choose how often it repeats.');
  const chairId = body.chairId || null;
  const secretaryId = body.secretaryId || null;
  const people = ids(parse(body.participantIds, [])).filter((id) => id !== user.id);
  for (const extra of [chairId, secretaryId]) if (extra && extra !== user.id && !people.includes(extra)) people.push(extra);
  const rows = await checkPeople(user, people, companyId);
  const base = {
    companyId, organizerId: user.id, chairId, secretaryId,
    title: text(body.title, 200, 'The title', true),
    location: text(body.location, 200, 'The place') || null,
    onlineLink: cleanOnline(body.onlineLink),
    agenda: cleanAgenda(body.agenda), guests: cleanGuests(body.guests),
    files: files.length ? await storeFiles(files, 10) : [],
  };
  if (!base.location && !base.onlineLink) throw bad('Say where it is held, or give the online link.');
  const occurrences = series(start, end, repeat, body.count);
  const seriesId = occurrences.length > 1 ? crypto.randomUUID() : null;
  const created = [];
  for (const o of occurrences) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        created.push(await prisma.$transaction(async (tx) => tx.officeMeeting.create({ data: {
          ...base, ...o, seriesId, number: await nextNumber(tx, 'officeMeeting', companyId, 'MTG'),
          participants: { create: [{ userId: user.id, response: 'ACCEPTED' }, ...rows.map((r) => ({ userId: r.id }))] },
        } })));
        break;
      } catch (e) {
        if (e?.code !== 'P2002' || attempt >= 4) throw e;
      }
    }
  }
  const first = created[0];
  const when = created.length > 1 ? `${fmt(first.start)} and ${created.length - 1} more (${repeat.toLowerCase()})` : fmt(first.start);
  await Promise.all(rows.map((r) => notify({
    userId: r.id, type: 'MEETING', title: `Meeting invitation: ${base.title}`,
    message: `${personName(user)} invited you — ${when}${base.location ? `, ${base.location}` : ', online'}. Please reply.`,
    link: LINK(first.id), email: true, severity: 'ACTION_REQUIRED',
  }).catch(() => null)));
  return { meetings: created.map((m) => ({ id: m.id, number: m.number, start: m.start })) };
}

export async function update(req, id, body = {}) {
  const m = await load(req.user, id);
  if (m.organizerId !== req.user.id) throw ApiError.forbidden('Only the organiser can change the meeting.');
  if (m.status !== 'SCHEDULED') throw bad('Only a scheduled meeting can be changed.');
  const data = {};
  if (body.title !== undefined) data.title = text(body.title, 200, 'The title', true);
  if (body.location !== undefined) data.location = text(body.location, 200, 'The place') || null;
  if (body.onlineLink !== undefined) data.onlineLink = cleanOnline(body.onlineLink);
  if (body.agenda !== undefined) data.agenda = cleanAgenda(body.agenda);
  if (body.guests !== undefined) data.guests = cleanGuests(body.guests);
  if (body.chairId !== undefined) data.chairId = body.chairId || null;
  if (body.secretaryId !== undefined) data.secretaryId = body.secretaryId || null;
  let moved = false;
  if (body.start !== undefined || body.end !== undefined) {
    const t = times(body, m);
    moved = t.start.getTime() !== m.start.getTime() || t.end.getTime() !== m.end.getTime();
    Object.assign(data, t, moved ? { reminderSentAt: null } : {});
  }
  const people = body.participantIds !== undefined ? ids(parse(body.participantIds, [])).filter((x) => x !== m.organizerId) : m.participants.map((p) => p.userId).filter((x) => x !== m.organizerId);
  for (const extra of [data.chairId ?? m.chairId, data.secretaryId ?? m.secretaryId]) if (extra && extra !== m.organizerId && !people.includes(extra)) people.push(extra);
  const rows = await checkPeople(req.user, people, m.companyId);
  const before = new Set(m.participants.map((p) => p.userId));
  const added = rows.filter((r) => !before.has(r.id));
  const removed = [...before].filter((u) => u !== m.organizerId && !people.includes(u));
  await prisma.$transaction(async (tx) => {
    await tx.officeMeeting.update({ where: { id: m.id }, data });
    if (removed.length) await tx.officeMeetingParticipant.deleteMany({ where: { meetingId: m.id, userId: { in: removed } } });
    if (added.length) await tx.officeMeetingParticipant.createMany({ data: added.map((r) => ({ meetingId: m.id, userId: r.id })), skipDuplicates: true });
    if (moved) await tx.officeMeetingParticipant.updateMany({ where: { meetingId: m.id, userId: { not: m.organizerId } }, data: { response: 'PENDING' } });
  });
  const title = data.title || m.title;
  const start = data.start || m.start;
  const stay = m.participants.filter((p) => p.userId !== m.organizerId && people.includes(p.userId)).map((p) => p.userId);
  await Promise.all([
    ...added.map((r) => notify({ userId: r.id, type: 'MEETING', title: `Meeting invitation: ${title}`, message: `${personName(req.user)} invited you — ${fmt(start)}. Please reply.`, link: LINK(m.id), email: true, severity: 'ACTION_REQUIRED' })),
    ...removed.map((u) => notify({ userId: u, type: 'MEETING', title: `You are no longer invited: ${m.title}`, message: `The organiser changed the list for ${fmt(m.start)}.`, link: LINK(m.id) })),
    ...stay.map((u) => notify({ userId: u, type: 'MEETING', title: moved ? `Meeting moved: ${title}` : `Meeting updated: ${title}`, message: moved ? `Now ${fmt(start)}. Please reply again.` : 'The details changed. Open it to see the latest.', link: LINK(m.id), email: moved, severity: moved ? 'ACTION_REQUIRED' : 'INFO' })),
  ].map((p) => p.catch(() => null)));
  return detail(req.user, m.id);
}

export async function respond(req, id, { response } = {}) {
  const m = await load(req.user, id);
  const r = String(response || '').toUpperCase();
  if (!RESPONSES.includes(r)) throw bad('Say whether you will attend.');
  if (m.status !== 'SCHEDULED') throw bad('This meeting is no longer scheduled.');
  const mine = m.participants.find((p) => p.userId === req.user.id);
  if (!mine) throw bad('You are not on the list for this meeting.');
  await prisma.officeMeetingParticipant.update({ where: { id: mine.id }, data: { response: r } });
  if (m.organizerId !== req.user.id) {
    await notify({ userId: m.organizerId, type: 'MEETING', title: `${personName(req.user)} ${r === 'ACCEPTED' ? 'will attend' : 'cannot attend'}`, message: `${m.title} — ${fmt(m.start)}`, link: LINK(m.id) }).catch(() => null);
  }
  return detail(req.user, m.id);
}

export async function cancel(req, id, { reason, wholeSeries } = {}) {
  const m = await load(req.user, id);
  if (m.organizerId !== req.user.id) throw ApiError.forbidden('Only the organiser can cancel the meeting.');
  if (m.status !== 'SCHEDULED') throw bad('Only a scheduled meeting can be cancelled.');
  const why = text(reason, 500, 'The reason') || null;
  const where = wholeSeries && m.seriesId ? { seriesId: m.seriesId, status: 'SCHEDULED', start: { gte: m.start } } : { id: m.id };
  const targets = await prisma.officeMeeting.findMany({ where, include: { participants: { select: { userId: true } } } });
  await prisma.officeMeeting.updateMany({ where: { id: { in: targets.map((t) => t.id) } }, data: { status: 'CANCELLED', cancelReason: why } });
  const people = new Set(targets.flatMap((t) => t.participants.map((p) => p.userId)));
  people.delete(req.user.id);
  const label = targets.length > 1 ? `${targets.length} meetings from ${fmt(m.start)}` : fmt(m.start);
  await Promise.all([...people].map((u) => notify({ userId: u, type: 'MEETING', title: `Meeting cancelled: ${m.title}`, message: `${label}${why ? ` — ${why}` : ''}`, link: LINK(m.id), email: true }).catch(() => null)));
  return { cancelled: targets.length };
}

export async function addFiles(req, id, files = []) {
  const m = await load(req.user, id);
  if (!isRunner(m, req.user.id)) throw ApiError.forbidden('Papers are added by the organiser, chair or secretary.');
  const existing = Array.isArray(m.files) ? m.files : [];
  if (existing.length + files.length > 20) throw bad('At most 20 papers.');
  await prisma.officeMeeting.update({ where: { id: m.id }, data: { files: [...existing, ...await storeFiles(files, 10)] } });
  return detail(req.user, m.id);
}

export async function file(req, id, index) {
  const m = await load(req.user, id);
  const f = (Array.isArray(m.files) ? m.files : [])[Number(index)];
  if (!f) throw ApiError.notFound('That file was not found.');
  return { bytes: await getSecret(f.key), name: f.name, type: f.type };
}

/* ── Reading ──────────────────────────────────────────────────────────── */

function shape(m, people, userId) {
  const mine = m.participants?.find((p) => p.userId === userId);
  const counts = { accepted: 0, declined: 0, pending: 0 };
  for (const p of m.participants || []) counts[p.response === 'ACCEPTED' ? 'accepted' : p.response === 'DECLINED' ? 'declined' : 'pending'] += 1;
  return {
    id: m.id, number: m.number, title: m.title, start: m.start, end: m.end, location: m.location, onlineLink: m.onlineLink,
    status: m.status, cancelReason: m.cancelReason, seriesId: m.seriesId, minutesStatus: m.minutesStatus,
    organizer: people.get(m.organizerId) || null, chair: people.get(m.chairId) || null, secretary: people.get(m.secretaryId) || null,
    myResponse: mine?.response || null, counts,
  };
}

/** box: upcoming | past | organised. */
export async function list(user, { box = 'upcoming', q, page = 1, pageSize = 30 } = {}) {
  const now = new Date();
  const mineWhere = { OR: [{ organizerId: user.id }, { participants: { some: { userId: user.id } } }] };
  let where;
  let orderBy = { start: 'asc' };
  if (box === 'upcoming') where = { ...mineWhere, status: 'SCHEDULED', end: { gte: now } };
  else if (box === 'past') { where = { AND: [mineWhere, { OR: [{ end: { lt: now } }, { status: { in: ['HELD', 'CANCELLED'] } }] }] }; orderBy = { start: 'desc' }; }
  else if (box === 'organised') { where = { OR: [{ organizerId: user.id }, { chairId: user.id }, { secretaryId: user.id }] }; orderBy = { start: 'desc' }; }
  else throw bad('Unknown list.');
  const search = String(q || '').trim();
  if (search) where = { AND: [where, { OR: [{ title: { contains: search, mode: 'insensitive' } }, { number: { contains: search, mode: 'insensitive' } }] }] };
  const size = Math.min(100, Math.max(1, Number(pageSize) || 30));
  const [rows, total, invitations, minutesToReview] = await Promise.all([
    prisma.officeMeeting.findMany({ where, include: { participants: { select: { userId: true, response: true } } }, orderBy, skip: (Math.max(1, Number(page) || 1) - 1) * size, take: size }),
    prisma.officeMeeting.count({ where }),
    prisma.officeMeetingParticipant.count({ where: { userId: user.id, response: 'PENDING', meeting: { status: 'SCHEDULED', end: { gte: now } } } }),
    prisma.officeMeetingParticipant.count({ where: { userId: user.id, reviewedAt: null, meeting: { minutesStatus: 'IN_REVIEW' } } }),
  ]);
  const people = await peopleById(rows.flatMap((m) => [m.organizerId, m.chairId, m.secretaryId]));
  return { rows: rows.map((m) => shape(m, people, user.id)), total, counts: { invitations, minutesToReview } };
}

async function actionTasks(meetingId) {
  const tasks = await prisma.officeTask.findMany({ where: { sourceModule: 'MEETING', sourceId: meetingId }, select: { id: true, number: true, title: true, status: true, progress: true, dueDate: true, assigneeId: true } });
  return new Map(tasks.map((t) => [t.id, t]));
}

export async function detail(user, id) {
  const m = await load(user, id);
  const people = await peopleById([m.organizerId, m.chairId, m.secretaryId, m.minutesApprovedById, ...m.participants.map((p) => p.userId)]);
  const tasks = m.minutesStatus === 'APPROVED' ? await actionTasks(m.id) : new Map();
  const minutes = m.minutes ? {
    ...m.minutes,
    items: (m.minutes.items || []).map((it) => ({ ...it, actions: (it.actions || []).map((a) => ({ ...a, assignee: people.get(a.assigneeId) || null, task: a.taskId ? tasks.get(a.taskId) || null : null })) })),
  } : null;
  const mine = m.participants.find((p) => p.userId === user.id);
  const live = m.status !== 'CANCELLED';
  const started = new Date(m.start) <= new Date();
  return {
    ...shape(m, people, user.id),
    agenda: m.agenda || [], guests: m.guests || [],
    files: (Array.isArray(m.files) ? m.files : []).map((f, index) => ({ index, name: f.name, type: f.type, size: f.size })),
    participants: m.participants.map((p) => ({ userId: p.userId, ...people.get(p.userId), response: p.response, attendance: p.attendance, reviewedAt: p.reviewedAt })),
    minutes, minutesSubmittedAt: m.minutesSubmittedAt, minutesApprovedAt: m.minutesApprovedAt, minutesApprovedBy: people.get(m.minutesApprovedById) || null,
    minutesComposedId: m.minutesComposedId,
    can: {
      edit: m.organizerId === user.id && m.status === 'SCHEDULED',
      cancel: m.organizerId === user.id && m.status === 'SCHEDULED',
      respond: !!mine && m.status === 'SCHEDULED' && m.organizerId !== user.id,
      addFiles: isRunner(m, user.id) && live,
      writeMinutes: minuteWriter(m, user.id) && live && started && ['NONE', 'DRAFT', 'IN_REVIEW'].includes(m.minutesStatus),
      submitMinutes: minuteWriter(m, user.id) && m.minutesStatus === 'DRAFT',
      reviewMinutes: !!mine && m.minutesStatus === 'IN_REVIEW' && !mine.reviewedAt && approver(m) !== user.id,
      approveMinutes: approver(m) === user.id && m.minutesStatus === 'IN_REVIEW',
      returnMinutes: approver(m) === user.id && m.minutesStatus === 'IN_REVIEW',
      composeMinutes: isRunner(m, user.id) && m.minutesStatus === 'APPROVED',
    },
  };
}

/* ── Minutes ──────────────────────────────────────────────────────────── */

async function cleanMinutes(v, m) {
  const raw = parse(v, {});
  const items = Array.isArray(raw.items) ? raw.items : [];
  if (items.length > 40) throw bad('At most 40 minute items.');
  const assignees = new Set();
  const old = new Map((m.minutes?.items || []).flatMap((it) => (it.actions || []).filter((a) => a.taskId).map((a) => [a.key, a.taskId])));
  const out = {
    notes: text(raw.notes, 5000, 'The notes') || null,
    items: items.map((it, i) => ({
      title: text(it?.title, 300, `Item ${i + 1}`, true),
      agendaIndex: Number.isInteger(it?.agendaIndex) ? it.agendaIndex : null,
      discussion: text(it?.discussion, 8000, 'The discussion') || null,
      decisions: (Array.isArray(it?.decisions) ? it.decisions : []).slice(0, 20).map((d) => text(d, 1000, 'A decision')).filter(Boolean),
      resolutions: (Array.isArray(it?.resolutions) ? it.resolutions : []).slice(0, 20).map((d) => text(d, 1000, 'A resolution')).filter(Boolean),
      actions: (Array.isArray(it?.actions) ? it.actions : []).slice(0, 20).map((a) => {
        const title = text(a?.title, 200, 'An action point', true);
        if (!a?.assigneeId) throw bad(`Say who does “${title}”.`);
        assignees.add(String(a.assigneeId));
        const key = String(a.key || crypto.randomUUID());
        const due = a.dueDate ? dueFrom(a.dueDate) : null;
        return { key, title, assigneeId: String(a.assigneeId), dueDate: due ? due.toISOString() : null, taskId: old.get(key) || null };
      }),
    })),
  };
  if (assignees.size) {
    const found = await prisma.user.findMany({ where: { id: { in: [...assignees] }, isActive: true }, select: { id: true } });
    if (found.length !== assignees.size) throw bad('An action point is given to someone who is no longer an active user.');
  }
  return out;
}

export async function saveMinutes(req, id, body = {}) {
  const m = await load(req.user, id);
  if (!minuteWriter(m, req.user.id)) throw ApiError.forbidden(m.secretaryId ? 'The secretary or organiser writes the minutes.' : 'The organiser or chair writes the minutes.');
  if (m.status === 'CANCELLED') throw bad('This meeting was cancelled.');
  if (new Date(m.start) > new Date()) throw bad('Minutes are written once the meeting has started.');
  if (m.minutesStatus === 'APPROVED') throw bad('The minutes are approved and can no longer be changed.');
  const minutes = await cleanMinutes(body.minutes ?? body, m);
  const attendance = parse(body.attendance, {}) || {};
  await prisma.$transaction(async (tx) => {
    await tx.officeMeeting.update({ where: { id: m.id }, data: { minutes, status: 'HELD', minutesStatus: m.minutesStatus === 'IN_REVIEW' ? 'IN_REVIEW' : 'DRAFT' } });
    for (const p of m.participants) {
      const a = attendance[p.userId];
      if (a !== undefined && (a === null || ATTENDANCE.includes(a))) await tx.officeMeetingParticipant.update({ where: { id: p.id }, data: { attendance: a } });
    }
  });
  return detail(req.user, m.id);
}

export async function submitMinutes(req, id) {
  const m = await load(req.user, id);
  if (!minuteWriter(m, req.user.id)) throw ApiError.forbidden('Only the minute writer can send them for review.');
  if (m.minutesStatus !== 'DRAFT' || !m.minutes?.items?.length) throw bad('Write the minutes first.');
  await prisma.$transaction([
    prisma.officeMeeting.update({ where: { id: m.id }, data: { minutesStatus: 'IN_REVIEW', minutesSubmittedAt: new Date() } }),
    prisma.officeMeetingParticipant.updateMany({ where: { meetingId: m.id }, data: { reviewedAt: null } }),
  ]);
  const chair = approver(m);
  const readers = m.participants.filter((p) => p.userId !== req.user.id && p.attendance !== 'ABSENT').map((p) => p.userId);
  await Promise.all(readers.map((u) => notify({
    userId: u, type: 'MEETING', link: LINK(m.id), severity: 'ACTION_REQUIRED', email: u === chair,
    title: u === chair ? `Minutes to approve: ${m.title}` : `Minutes to review: ${m.title}`,
    message: u === chair ? 'Read them and approve, or send them back with what to fix.' : 'Read the draft minutes and confirm they are right.',
  }).catch(() => null)));
  return detail(req.user, m.id);
}

export async function reviewMinutes(req, id) {
  const m = await load(req.user, id);
  const mine = m.participants.find((p) => p.userId === req.user.id);
  if (!mine || m.minutesStatus !== 'IN_REVIEW') throw bad('There are no minutes for you to review.');
  await prisma.officeMeetingParticipant.update({ where: { id: mine.id }, data: { reviewedAt: new Date() } });
  return detail(req.user, m.id);
}

export async function returnMinutes(req, id, { note } = {}) {
  const m = await load(req.user, id);
  if (approver(m) !== req.user.id || m.minutesStatus !== 'IN_REVIEW') throw ApiError.forbidden('Only the chair can send the minutes back.');
  const why = text(note, 1000, 'The note', true);
  await prisma.officeMeeting.update({ where: { id: m.id }, data: { minutesStatus: 'DRAFT' } });
  const writer = m.secretaryId || m.organizerId;
  if (writer !== req.user.id) await notify({ userId: writer, type: 'MEETING', title: `Minutes sent back: ${m.title}`, message: why, link: LINK(m.id), email: true, severity: 'ACTION_REQUIRED' }).catch(() => null);
  return detail(req.user, m.id);
}

/** The chair approves: every action point becomes a task for its owner. */
export async function approveMinutes(req, id) {
  const m = await load(req.user, id);
  if (approver(m) !== req.user.id) throw ApiError.forbidden('Only the chair approves the minutes.');
  if (m.minutesStatus !== 'IN_REVIEW') throw bad('The minutes are not waiting for approval.');
  const claimed = await prisma.officeMeeting.updateMany({ where: { id: m.id, minutesStatus: 'IN_REVIEW' }, data: { minutesStatus: 'APPROVED', minutesApprovedAt: new Date(), minutesApprovedById: req.user.id } });
  if (!claimed.count) throw bad('The minutes were already decided.');
  const minutes = JSON.parse(JSON.stringify(m.minutes || { items: [] }));
  const assignees = await prisma.user.findMany({ where: { id: { in: minutes.items.flatMap((it) => it.actions.map((a) => a.assigneeId)) } }, select: { id: true, companyId: true } });
  const companyOf = new Map(assignees.map((u) => [u.id, u.companyId || m.companyId]));
  const created = [];
  for (const it of minutes.items) {
    for (const a of it.actions) {
      if (a.taskId) continue;
      const companyId = companyOf.get(a.assigneeId) || m.companyId;
      for (let attempt = 0; ; attempt += 1) {
        try {
          const t = await prisma.$transaction(async (tx) => {
            const task = await tx.officeTask.create({ data: {
              companyId, number: await nextNumber(tx, 'officeTask', companyId, 'TSK'), title: a.title,
              description: `Action point from the meeting “${m.title}” (${m.number}), ${fmt(m.start)} — item: ${it.title}.`,
              priority: 'NORMAL', dueDate: a.dueDate ? new Date(a.dueDate) : null, assigneeId: a.assigneeId, assignedById: approver(m),
              sourceModule: 'MEETING', sourceId: m.id,
            } });
            await tx.officeTaskComment.create({ data: { taskId: task.id, userId: req.user.id, kind: 'STATUS', body: `Action point from ${m.number}` } });
            return task;
          });
          a.taskId = t.id;
          created.push(t);
          break;
        } catch (e) {
          if (e?.code !== 'P2002' || attempt >= 4) throw e;
        }
      }
    }
  }
  await prisma.officeMeeting.update({ where: { id: m.id }, data: { minutes } });
  await Promise.all([
    ...created.map((t) => notify({ userId: t.assigneeId, type: 'TASK', title: `Action point: ${t.title}`, message: `From the meeting “${m.title}”. It is in your My To-Do.`, link: `/doc-centre/tasks?open=${t.id}`, email: true, severity: 'ACTION_REQUIRED' })),
    ...m.participants.filter((p) => p.userId !== req.user.id).map((p) => notify({ userId: p.userId, type: 'MEETING', title: `Minutes approved: ${m.title}`, message: `${m.number} — the final minutes are ready.`, link: LINK(m.id) })),
  ].map((p) => p.catch(() => null)));
  return detail(req.user, m.id);
}

/** Approved minutes laid out on the company letterhead, ready to sign in the document builder. */
export async function composeMinutes(req, id) {
  const m = await load(req.user, id);
  if (!isRunner(m, req.user.id)) throw ApiError.forbidden('The organiser, chair or secretary prepares the signed copy.');
  if (m.minutesStatus !== 'APPROVED') throw bad('Approve the minutes first.');
  if (m.minutesComposedId) {
    const existing = await prisma.composedDocument.findUnique({ where: { id: m.minutesComposedId }, select: { id: true, createdById: true } });
    if (existing && existing.createdById === req.user.id) return { composedId: existing.id };
  }
  const people = await peopleById([m.organizerId, m.chairId, m.secretaryId, ...m.participants.map((p) => p.userId)]);
  const name = (uid) => people.get(uid)?.name || '—';
  const att = (k) => m.participants.filter((p) => p.attendance === k).map((p) => name(p.userId));
  const present = att('PRESENT');
  const blocks = [
    { type: 'heading', text: `Minutes of the meeting: ${m.title}`, level: 1, align: 'center' },
    { type: 'table', header: false, rows: [
      ['Reference', m.number], ['Date and time', fmt(m.start)], ['Place', m.location || (m.onlineLink ? 'Online' : '—')],
      ['Chair', m.chairId ? name(m.chairId) : name(m.organizerId)], ['Secretary', m.secretaryId ? name(m.secretaryId) : '—'],
    ] },
    { type: 'heading', text: 'Attendance', level: 2 },
    { type: 'paragraph', text: `Present: ${present.length ? present.join(', ') : '—'}` },
    ...(att('APOLOGY').length ? [{ type: 'paragraph', text: `Apologies: ${att('APOLOGY').join(', ')}` }] : []),
    ...(att('ABSENT').length ? [{ type: 'paragraph', text: `Absent: ${att('ABSENT').join(', ')}` }] : []),
    ...((m.guests || []).length ? [{ type: 'paragraph', text: `In attendance: ${(m.guests || []).map((g) => g.organisation ? `${g.name} (${g.organisation})` : g.name).join(', ')}` }] : []),
  ];
  (m.minutes?.items || []).forEach((it, i) => {
    blocks.push({ type: 'heading', text: `${i + 1}. ${it.title}`, level: 2 });
    if (it.discussion) blocks.push({ type: 'paragraph', text: it.discussion });
    if (it.decisions?.length) { blocks.push({ type: 'paragraph', text: '**Decisions**' }); blocks.push({ type: 'list', ordered: false, items: it.decisions }); }
    if (it.resolutions?.length) { blocks.push({ type: 'paragraph', text: '**Resolutions**' }); blocks.push({ type: 'list', ordered: true, items: it.resolutions }); }
    if (it.actions?.length) blocks.push({ type: 'table', header: true, rows: [['Action', 'By', 'Due'], ...it.actions.map((a) => [a.title, name(a.assigneeId), a.dueDate ? new Date(a.dueDate).toLocaleDateString('en-GB', { timeZone: OFFICE_TZ }) : '—'])] });
  });
  if (m.minutes?.notes) blocks.push({ type: 'paragraph', text: m.minutes.notes });
  blocks.push({ type: 'spacer', size: 'medium' });
  blocks.push({ type: 'signatures', signatories: [
    { slot: 1, stamp: false, lines: [m.chairId ? name(m.chairId) : name(m.organizerId), 'Chair'] },
    { slot: 2, stamp: false, lines: [m.secretaryId ? name(m.secretaryId) : name(m.organizerId), 'Secretary'] },
  ] });
  const doc = await createComposed({ user: req.user, actingCompanyId: m.companyId }, { companyId: m.companyId, title: `Minutes — ${m.title} (${m.number})`, category: 'OTHER' });
  await updateComposed(req, doc.id, { blocks });
  await prisma.officeMeeting.update({ where: { id: m.id }, data: { minutesComposedId: doc.id } });
  return { composedId: doc.id };
}

/** Action points from meetings: mine to do, or (box=meetings) those from meetings I ran. */
export async function actionPoints(user, { box = 'mine', open = true } = {}) {
  let where = { sourceModule: 'MEETING' };
  if (box === 'mine') where.assigneeId = user.id;
  else if (box === 'meetings') {
    const ran = await prisma.officeMeeting.findMany({ where: { OR: [{ organizerId: user.id }, { chairId: user.id }, { secretaryId: user.id }] }, select: { id: true }, take: 2000 });
    where.sourceId = { in: ran.map((r) => r.id) };
  } else throw bad('Unknown list.');
  if (open === true || open === 'true') where = { ...where, status: { in: ['TODO', 'IN_PROGRESS'] } };
  const tasks = await prisma.officeTask.findMany({ where, orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }], take: 300 });
  const meetings = await prisma.officeMeeting.findMany({ where: { id: { in: [...new Set(tasks.map((t) => t.sourceId))] } }, select: { id: true, number: true, title: true, start: true } });
  const byId = new Map(meetings.map((m) => [m.id, m]));
  const people = await peopleById(tasks.map((t) => t.assigneeId));
  const now = new Date();
  return {
    rows: tasks.map((t) => ({
      id: t.id, number: t.number, title: t.title, status: t.status, progress: t.progress, dueDate: t.dueDate,
      overdue: !!t.dueDate && ['TODO', 'IN_PROGRESS'].includes(t.status) && t.dueDate < now,
      assignee: people.get(t.assigneeId) || null, meeting: byId.get(t.sourceId) || null,
    })),
  };
}

/** Meetings in a date range, for the calendar and for free-slot checks. */
export async function meetingsBetween(userIds, from, to) {
  return prisma.officeMeeting.findMany({
    where: { status: { in: ['SCHEDULED', 'HELD'] }, start: { lt: to }, end: { gt: from }, participants: { some: { userId: { in: userIds }, response: { not: 'DECLINED' } } } },
    select: { id: true, number: true, title: true, start: true, end: true, status: true, location: true },
    orderBy: { start: 'asc' },
  });
}

/* ── Scheduler (every 15 minutes) ─────────────────────────────────────── */

export async function runMeetingReminders(now = new Date()) {
  const soon = new Date(now.getTime() + 60 * 60000);
  const due = await prisma.officeMeeting.findMany({ where: { status: 'SCHEDULED', reminderSentAt: null, start: { gt: now, lte: soon } }, include: { participants: { where: { response: { not: 'DECLINED' } }, select: { userId: true } } }, take: 200 });
  for (const m of due) {
    const claimed = await prisma.officeMeeting.updateMany({ where: { id: m.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!claimed.count) continue;
    await Promise.all(m.participants.map((p) => notify({ userId: p.userId, type: 'MEETING', title: `Starting soon: ${m.title}`, message: `${fmt(m.start)}${m.location ? ` — ${m.location}` : ' — online'}`, link: LINK(m.id), severity: 'INFO' }).catch(() => null)));
  }
  // A day after the meeting with no minutes yet: remind the writer once.
  const dayAgo = new Date(now.getTime() - 24 * 3600000);
  const missing = await prisma.officeMeeting.findMany({ where: { status: { in: ['SCHEDULED', 'HELD'] }, minutesStatus: 'NONE', end: { lt: dayAgo, gt: new Date(dayAgo.getTime() - 15 * 60000) } }, select: { id: true, title: true, organizerId: true, secretaryId: true }, take: 200 });
  for (const m of missing) {
    await notify({ userId: m.secretaryId || m.organizerId, type: 'MEETING', title: `Minutes not written yet: ${m.title}`, message: 'Write the minutes so the action points reach the people who must do them.', link: LINK(m.id), severity: 'ACTION_REQUIRED', groupKey: `minutes-missing:${m.id}` }).catch(() => null);
  }
  return { reminded: due.length, minutesMissing: missing.length };
}
