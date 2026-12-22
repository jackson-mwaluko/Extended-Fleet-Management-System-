/*
 * E-Office Book Appointment. Each person sets the hours they can be booked
 * (My Availability); colleagues pick one of their free slots, and outside
 * visitors do the same through the person's public link or QR code. The host
 * accepts, declines or suggests another time; both sides are told (in-app and
 * email for staff, email for visitors) and reminded an hour before.
 *
 * A slot is only ever handed out once: booking locks the host and checks the
 * slot is still free inside the same transaction.
 */
import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { env } from '../../config/env.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { enqueueEmail } from '../queue.js';
import { buildEmail } from '../email.service.js';
import { personName } from './stamps.service.js';
import { featureOn } from './officeSettings.service.js';
import { getModuleVisibility } from '../moduleVisibility.service.js';
import { OFFICE_TZ, USER_SELECT, addDays, bad, nextNumber, peopleById, person, zonedDay, zonedInstant } from './office.shared.js';

export const MODES = ['IN_PERSON', 'ONLINE', 'PHONE'];
const LIVE = ['PENDING', 'ACCEPTED', 'PROPOSED']; // hold their slot
const LINK = (id) => `/doc-centre/appointments?open=${id}`;
const DEFAULT_WEEKLY = { 1: [{ from: '09:00', to: '16:00' }], 2: [{ from: '09:00', to: '16:00' }], 3: [{ from: '09:00', to: '16:00' }], 4: [{ from: '09:00', to: '16:00' }], 5: [{ from: '09:00', to: '16:00' }] };
const DEFAULTS = { enabled: true, allowExternal: true, slotMinutes: 30, bufferMinutes: 0, minNoticeHours: 2, maxDaysAhead: 30, timezone: OFFICE_TZ, weekly: DEFAULT_WEEKLY, blocked: [], location: null, note: null };
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fmt = (d, tz = OFFICE_TZ) => new Date(d).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: tz });
const appUrl = (path) => `${String(env.appUrl || '').replace(/\/$/, '')}${path}`;

/* ── Availability ─────────────────────────────────────────────────────── */

const newCode = () => crypto.randomBytes(9).toString('base64url');

/** The saved settings, or the office defaults for someone who never set any. */
async function settingsOf(userId) {
  const row = await prisma.officeAvailability.findUnique({ where: { userId } });
  return row ? { ...DEFAULTS, ...row, blocked: Array.isArray(row.blocked) ? row.blocked : [] } : { ...DEFAULTS, userId, saved: false };
}

export async function myAvailability(req) {
  const user = req.user;
  let row = await prisma.officeAvailability.findUnique({ where: { userId: user.id } });
  if (!row) {
    const companyId = user.companyId || req.actingCompanyId || null;
    if (!companyId) return { ...DEFAULTS, saved: false, publicCode: null, bookingUrl: null };
    row = await prisma.officeAvailability.create({ data: { userId: user.id, companyId, publicCode: newCode(), weekly: DEFAULT_WEEKLY, timezone: OFFICE_TZ } });
  }
  return { ...row, blocked: Array.isArray(row.blocked) ? row.blocked : [], saved: true, bookingUrl: appUrl(`/book/${row.publicCode}`) };
}

function cleanWeekly(weekly) {
  if (!weekly || typeof weekly !== 'object') throw bad('Set your weekly hours.');
  const out = {};
  for (let day = 0; day <= 6; day += 1) {
    const list = Array.isArray(weekly[day] ?? weekly[String(day)]) ? (weekly[day] ?? weekly[String(day)]) : [];
    const windows = list.map((w) => ({ from: String(w?.from || ''), to: String(w?.to || '') }))
      .filter((w) => w.from || w.to);
    for (const w of windows) {
      if (!HHMM.test(w.from) || !HHMM.test(w.to)) throw bad('Write times as HH:MM, for example 09:00.');
      if (w.from >= w.to) throw bad('Each time range must end after it starts.');
    }
    windows.sort((a, b) => a.from.localeCompare(b.from));
    for (let i = 1; i < windows.length; i += 1) if (windows[i].from < windows[i - 1].to) throw bad('Time ranges on the same day must not overlap.');
    if (windows.length > 6) throw bad('At most 6 time ranges a day.');
    if (windows.length) out[day] = windows;
  }
  return out;
}

function cleanBlocked(blocked) {
  const list = Array.isArray(blocked) ? blocked : [];
  if (list.length > 60) throw bad('At most 60 days-off ranges.');
  return list.map((b) => ({ from: String(b?.from || ''), to: String(b?.to || b?.from || ''), reason: String(b?.reason || '').slice(0, 120) || null }))
    .map((b) => {
      if (!DATE.test(b.from) || !DATE.test(b.to) || b.to < b.from) throw bad('Each day off needs a valid start and end date.');
      return b;
    });
}

const int = (v, min, max, label) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`${label} must be between ${min} and ${max}.`);
  return n;
};

export async function saveAvailability(req, body = {}) {
  const current = await myAvailability(req);
  if (!current.saved) throw bad('Your account has no company, so you cannot be booked.');
  const data = {};
  if (body.enabled !== undefined) data.enabled = !!body.enabled;
  if (body.allowExternal !== undefined) data.allowExternal = !!body.allowExternal;
  if (body.slotMinutes !== undefined) data.slotMinutes = int(body.slotMinutes, 10, 240, 'The meeting length');
  if (body.bufferMinutes !== undefined) data.bufferMinutes = int(body.bufferMinutes, 0, 120, 'The gap between meetings');
  if (body.minNoticeHours !== undefined) data.minNoticeHours = int(body.minNoticeHours, 0, 168, 'The notice needed');
  if (body.maxDaysAhead !== undefined) data.maxDaysAhead = int(body.maxDaysAhead, 1, 180, 'How far ahead');
  if (body.weekly !== undefined) data.weekly = cleanWeekly(body.weekly);
  if (body.blocked !== undefined) data.blocked = cleanBlocked(body.blocked);
  if (body.location !== undefined) data.location = String(body.location || '').trim().slice(0, 200) || null;
  if (body.note !== undefined) data.note = String(body.note || '').trim().slice(0, 500) || null;
  if (body.timezone !== undefined) {
    try { new Intl.DateTimeFormat('en', { timeZone: String(body.timezone) }); } catch { throw bad('Unknown time zone.'); }
    data.timezone = String(body.timezone);
  }
  if (body.newLink) data.publicCode = newCode(); // old link and QR stop working
  await prisma.officeAvailability.update({ where: { userId: req.user.id }, data });
  return myAvailability(req);
}

/* ── Free slots ───────────────────────────────────────────────────────── */

async function busyOf(db, hostId, from, to, exceptId = null) {
  const rows = await db.officeAppointment.findMany({
    where: {
      hostId, status: { in: LIVE }, ...(exceptId ? { id: { not: exceptId } } : {}),
      OR: [{ start: { lt: to }, end: { gt: from } }, { proposedStart: { lt: to }, proposedEnd: { gt: from } }],
    },
    select: { start: true, end: true, status: true, proposedStart: true, proposedEnd: true },
  });
  // Meetings the host is invited to (not declined) keep them busy too.
  const meetings = await db.officeMeeting.findMany({
    where: { status: 'SCHEDULED', start: { lt: to }, end: { gt: from }, participants: { some: { userId: hostId, response: { not: 'DECLINED' } } } },
    select: { start: true, end: true },
  });
  // A proposed new time holds both the old slot and the suggested one until answered.
  return [
    ...rows.flatMap((r) => [[r.start, r.end], ...(r.status === 'PROPOSED' && r.proposedStart ? [[r.proposedStart, r.proposedEnd]] : [])]),
    ...meetings.map((m) => [m.start, m.end]),
  ];
}

const blockedOn = (s, date) => (s.blocked || []).some((b) => date >= b.from && date <= b.to);

/** Free slots for `days` days from `from` (YYYY-MM-DD, office time). */
export async function freeSlots(s, { from, days = 7, now = new Date(), db = prisma, exceptId = null } = {}) {
  const tz = s.timezone || OFFICE_TZ;
  const today = zonedDay(now, tz).date;
  const start = DATE.test(String(from || '')) && from > today ? from : today;
  const last = addDays(today, s.maxDaysAhead);
  const span = Math.min(31, Math.max(1, Number(days) || 7));
  const earliest = new Date(now.getTime() + s.minNoticeHours * 3600000);
  const out = [];
  if (!s.enabled) return out;
  const dates = [];
  for (let i = 0; i < span; i += 1) { const d = addDays(start, i); if (d > last) break; dates.push(d); }
  if (!dates.length) return out;
  const busy = await busyOf(db, s.userId, zonedInstant(dates[0], '00:00', tz), zonedInstant(addDays(dates[dates.length - 1], 1), '00:00', tz), exceptId);
  const gap = (s.bufferMinutes || 0) * 60000;
  const length = s.slotMinutes * 60000;
  for (const date of dates) {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const windows = (s.weekly && (s.weekly[weekday] || s.weekly[String(weekday)])) || [];
    if (!windows.length || blockedOn(s, date)) continue;
    const slots = [];
    for (const w of windows) {
      const end = zonedInstant(date, w.to, tz).getTime();
      for (let t = zonedInstant(date, w.from, tz).getTime(); t + length <= end; t += length + gap) {
        if (t < earliest.getTime()) continue;
        const clash = busy.some(([a, b]) => t < new Date(b).getTime() + gap && t + length > new Date(a).getTime() - gap);
        if (!clash) slots.push({ start: new Date(t).toISOString(), end: new Date(t + length).toISOString(), time: zonedDay(new Date(t), tz).time });
      }
    }
    if (slots.length) out.push({ date, slots });
  }
  return out;
}

async function slotIsFree(db, s, start, exceptId = null) {
  const day = zonedDay(start, s.timezone || OFFICE_TZ).date;
  const days = await freeSlots(s, { from: day, days: 1, db, exceptId });
  return (days[0]?.slots || []).find((x) => x.start === start.toISOString()) || null;
}

/** Lock the host so two bookings of the same slot cannot both pass the check. */
const lockHost = (tx, hostId) => tx.$executeRaw`SELECT id FROM "User" WHERE id = ${hostId} FOR UPDATE`;

/* ── Hosts (staff booking) ────────────────────────────────────────────── */

async function companyWhere(user) {
  const ids = await accessibleCompanyIds(user);
  if (ids === 'ALL') return {};
  return { OR: [{ companyId: { in: ids } }, { allCompanies: true }, { companies: { some: { id: { in: ids } } } }] };
}

/** People a colleague can book, by name. */
export async function hosts(user, { q = '' } = {}) {
  const search = String(q || '').trim();
  const scope = await companyWhere(user);
  const rows = await prisma.user.findMany({
    where: { isActive: true, id: { not: user.id }, AND: [scope, search ? { OR: [{ firstName: { contains: search, mode: 'insensitive' } }, { lastName: { contains: search, mode: 'insensitive' } }, { jobTitle: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }] } : {}] },
    select: USER_SELECT, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], take: 30,
  });
  const avail = await prisma.officeAvailability.findMany({ where: { userId: { in: rows.map((r) => r.id) } }, select: { userId: true, enabled: true, location: true, slotMinutes: true } });
  const byUser = new Map(avail.map((a) => [a.userId, a]));
  return rows.map((u) => {
    const a = byUser.get(u.id);
    return { ...person(u), bookable: a ? a.enabled : true, location: a?.location || null, slotMinutes: a?.slotMinutes || DEFAULTS.slotMinutes };
  });
}

async function hostFor(user, hostId) {
  const host = await prisma.user.findFirst({ where: { id: String(hostId || ''), isActive: true }, select: USER_SELECT });
  if (!host) throw ApiError.notFound('That person was not found.');
  if (host.id === user.id) throw bad('You cannot book an appointment with yourself.');
  if (host.companyId && !(await canAccessCompany(user, host.companyId))) throw ApiError.forbidden('You cannot book this person.');
  return host;
}

export async function hostSlots(user, hostId, query = {}) {
  const host = await hostFor(user, hostId);
  const s = await settingsOf(host.id);
  if (!s.enabled) return { host: person(host), enabled: false, days: [] };
  return { host: person(host), enabled: true, slotMinutes: s.slotMinutes, location: s.location, note: s.note, timezone: s.timezone, days: await freeSlots(s, query) };
}

/* ── Booking ──────────────────────────────────────────────────────────── */

const text = (v, max, label) => {
  const s = String(v ?? '').trim();
  if (s.length > max) throw bad(`${label} is too long (at most ${max} characters).`);
  return s;
};

function parseStart(v) {
  const d = new Date(String(v || ''));
  if (Number.isNaN(d.getTime())) throw bad('Choose a time.');
  return d;
}

async function createBooking(db, s, { companyId, data }) {
  await lockHost(db, s.userId);
  const slot = await slotIsFree(db, s, data.start);
  if (!slot) throw new ApiError(409, 'That time has just been taken or is no longer available. Please choose another.');
  const number = await nextNumber(db, 'officeAppointment', companyId, 'APT');
  return db.officeAppointment.create({ data: { ...data, companyId, number, hostId: s.userId, end: new Date(slot.end), location: data.location ?? s.location ?? null } });
}

/** A colleague books one of the host's free slots. */
export async function book(req, body = {}) {
  const user = req.user;
  const host = await hostFor(user, body.hostId);
  const s = await settingsOf(host.id);
  if (!s.enabled) throw bad(`${person(host).name} is not taking appointments at the moment.`);
  const subject = text(body.subject, 200, 'The subject');
  if (!subject) throw bad('Say what the appointment is about.');
  const mode = MODES.includes(body.mode) ? body.mode : 'IN_PERSON';
  const companyId = host.companyId || user.companyId || req.actingCompanyId;
  if (!companyId) throw bad('No company to file the appointment under.');
  const appt = await prisma.$transaction((tx) => createBooking(tx, s, {
    companyId,
    data: { requesterId: user.id, external: false, subject, purpose: text(body.purpose, 2000, 'The details') || null, mode, start: parseStart(body.start), location: text(body.location, 200, 'The place') || undefined },
  }));
  await notify({ userId: host.id, type: 'APPOINTMENT', title: `Appointment request from ${personName(user)}`, message: `${subject} — ${fmt(appt.start, s.timezone)}`, link: LINK(appt.id), email: true, severity: 'ACTION_REQUIRED' }).catch(() => null);
  return appt;
}

/* ── Reading ──────────────────────────────────────────────────────────── */

function shape(a, people, me) {
  const role = a.hostId === me ? 'HOST' : 'REQUESTER';
  return {
    id: a.id, number: a.number, subject: a.subject, purpose: a.purpose, mode: a.mode, location: a.location, meetingLink: a.meetingLink,
    start: a.start, end: a.end, status: a.status, proposedStart: a.proposedStart, proposedEnd: a.proposedEnd,
    responseNote: a.responseNote, cancelReason: a.cancelReason, external: a.external, createdAt: a.createdAt, role,
    host: people.get(a.hostId) || null,
    requester: a.external
      ? { name: a.visitorName, organisation: a.visitorOrg, email: a.visitorEmail, phone: a.visitorPhone, external: true }
      : people.get(a.requesterId) || null,
  };
}

/** box 'incoming' (people asking me), 'outgoing' (I asked), 'upcoming' (accepted, either side), 'past'. */
export async function list(user, { box = 'incoming', status, page = 1, pageSize = 50 } = {}) {
  const now = new Date();
  const mine = { OR: [{ hostId: user.id }, { requesterId: user.id }] };
  const closed = ['DECLINED', 'CANCELLED', 'COMPLETED', 'NO_SHOW', 'EXPIRED'];
  const where = {
    incoming: () => ({ hostId: user.id, ...(status ? {} : { status: { in: ['PENDING', 'PROPOSED'] } }) }),
    outgoing: () => ({ requesterId: user.id, ...(status ? {} : { end: { gte: now } }) }),
    upcoming: () => ({ ...mine, status: 'ACCEPTED', end: { gte: now } }),
    past: () => ({ AND: [mine, { OR: [{ end: { lt: now } }, { status: { in: closed } }] }] }),
  }[box]?.();
  if (!where) throw bad('Unknown list.');
  if (status) where.status = String(status);
  const size = Math.min(200, Math.max(1, Number(pageSize) || 50));
  const [rows, total, waiting, upcoming] = await Promise.all([
    prisma.officeAppointment.findMany({ where, orderBy: { start: box === 'past' ? 'desc' : 'asc' }, skip: (Math.max(1, Number(page) || 1) - 1) * size, take: size }),
    prisma.officeAppointment.count({ where }),
    prisma.officeAppointment.count({ where: { hostId: user.id, status: 'PENDING', start: { gte: now } } }),
    prisma.officeAppointment.count({ where: { ...mine, status: 'ACCEPTED', end: { gte: now } } }),
  ]);
  const people = await peopleById(rows.flatMap((a) => [a.hostId, a.requesterId]));
  return { rows: rows.map((a) => shape(a, people, user.id)), total, counts: { waiting, upcoming } };
}

async function load(user, id) {
  const a = await prisma.officeAppointment.findUnique({ where: { id: String(id) } });
  if (!a || (a.hostId !== user.id && a.requesterId !== user.id)) throw ApiError.notFound('That appointment was not found.');
  return a;
}

export async function detail(user, id) {
  const a = await load(user, id);
  const people = await peopleById([a.hostId, a.requesterId]);
  const isHost = a.hostId === user.id;
  const future = new Date(a.start) > new Date();
  return {
    ...shape(a, people, user.id),
    can: {
      respond: isHost && a.status === 'PENDING' && future,
      answerProposal: !isHost && a.status === 'PROPOSED',
      cancel: LIVE.includes(a.status) && future,
      close: isHost && a.status === 'ACCEPTED' && !future,
    },
  };
}

/* ── Answering ────────────────────────────────────────────────────────── */

function visitorEmail(a, { title, body, cta = true, token = null }) {
  if (!a.visitorEmail) return;
  Promise.resolve(enqueueEmail({
    to: a.visitorEmail, subject: title,
    html: buildEmail({
      icon: 'bell', title, greeting: a.visitorName ? `Hello ${a.visitorName},` : undefined, body: `<p style="margin:0;">${String(body).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</p>`,
      details: [{ label: 'Reference', value: a.number }, { label: 'When', value: fmt(a.start) }, { label: 'Where', value: a.location || (a.mode === 'ONLINE' ? 'Online' : a.mode === 'PHONE' ? 'By phone' : '') }, { label: 'Link', value: a.meetingLink || '' }],
      ...(cta && token ? { ctaUrl: appUrl(`/appointment/${token}`), ctaLabel: 'View or change your appointment' } : {}),
      note: 'You get this email because an appointment was booked with this address.',
    }),
    text: body,
  })).catch(() => null);
}

/** Visitors' manage links are one-way hashed; a fresh token is issued for each email that carries the link. */
async function freshToken(id) {
  const token = crypto.randomBytes(24).toString('base64url');
  await prisma.officeAppointment.update({ where: { id }, data: { manageTokenHash: hash(token) } });
  return token;
}

async function tellRequester(a, { title, message }) {
  if (a.external) {
    const token = await freshToken(a.id);
    visitorEmail(a, { title, body: message, token });
  } else if (a.requesterId) {
    await notify({ userId: a.requesterId, type: 'APPOINTMENT', title, message, link: LINK(a.id), email: true }).catch(() => null);
  }
}

/** The host: ACCEPT (with place / link), DECLINE, or PROPOSE another time. */
export async function respond(req, id, body = {}) {
  const a = await load(req.user, id);
  if (a.hostId !== req.user.id) throw ApiError.forbidden('Only the person being visited can answer.');
  if (a.status !== 'PENDING') throw bad('This request has already been answered.');
  const note = text(body.note, 1000, 'The note') || null;
  const s = await settingsOf(a.hostId);
  const host = personName(req.user);
  if (body.decision === 'ACCEPT') {
    const out = await prisma.officeAppointment.update({ where: { id }, data: {
      status: 'ACCEPTED', responseNote: note, respondedAt: new Date(),
      location: text(body.location, 200, 'The place') || a.location, meetingLink: text(body.meetingLink, 500, 'The meeting link') || a.meetingLink,
    } });
    await tellRequester(out, { title: `Appointment confirmed with ${host}`, message: `${out.subject} — ${fmt(out.start, s.timezone)}${out.location ? ` at ${out.location}` : ''}.${note ? ` ${note}` : ''}` });
    return out;
  }
  if (body.decision === 'DECLINE') {
    const out = await prisma.officeAppointment.update({ where: { id }, data: { status: 'DECLINED', responseNote: note, respondedAt: new Date() } });
    await tellRequester(out, { title: `${host} cannot meet at that time`, message: `${out.subject} — ${fmt(out.start, s.timezone)} was declined.${note ? ` ${note}` : ''}` });
    return out;
  }
  if (body.decision === 'PROPOSE') {
    const start = parseStart(body.start);
    const out = await prisma.$transaction(async (tx) => {
      await lockHost(tx, a.hostId);
      const length = new Date(a.end).getTime() - new Date(a.start).getTime();
      const end = new Date(start.getTime() + length);
      if (start <= new Date()) throw bad('Suggest a time in the future.');
      const busy = await busyOf(tx, a.hostId, start, end, a.id);
      if (busy.some(([x, y]) => start < new Date(y) && end > new Date(x))) throw new ApiError(409, 'You already have something at that time.');
      return tx.officeAppointment.update({ where: { id }, data: { status: 'PROPOSED', proposedStart: start, proposedEnd: end, responseNote: note, respondedAt: new Date() } });
    });
    await tellRequester(out, { title: `${host} suggested another time`, message: `${out.subject}: instead of ${fmt(out.start, s.timezone)}, how about ${fmt(out.proposedStart, s.timezone)}?${note ? ` ${note}` : ''} Please accept or decline.` });
    return out;
  }
  throw bad('Choose accept, decline or suggest another time.');
}

async function applyProposalAnswer(a, accept) {
  if (a.status !== 'PROPOSED' || !a.proposedStart) throw bad('There is no new time waiting for an answer.');
  if (!accept) {
    return prisma.officeAppointment.update({ where: { id: a.id }, data: { status: 'CANCELLED', cancelReason: 'The suggested time did not suit.', proposedStart: null, proposedEnd: null } });
  }
  if (new Date(a.proposedStart) <= new Date()) throw bad('The suggested time has passed.');
  return prisma.$transaction(async (tx) => {
    await lockHost(tx, a.hostId);
    const busy = await busyOf(tx, a.hostId, a.proposedStart, a.proposedEnd, a.id);
    if (busy.some(([x, y]) => new Date(a.proposedStart) < new Date(y) && new Date(a.proposedEnd) > new Date(x))) throw new ApiError(409, 'That time is no longer free. Ask for another.');
    return tx.officeAppointment.update({ where: { id: a.id }, data: { status: 'ACCEPTED', start: a.proposedStart, end: a.proposedEnd, proposedStart: null, proposedEnd: null } });
  });
}

/** The colleague who asked answers the host's suggested time. */
export async function answerProposal(req, id, { accept } = {}) {
  const a = await load(req.user, id);
  if (a.requesterId !== req.user.id) throw ApiError.forbidden('Only the person who asked can answer.');
  const out = await applyProposalAnswer(a, !!accept);
  await notify({ userId: a.hostId, type: 'APPOINTMENT', title: accept ? 'New time accepted' : 'New time declined', message: `${a.subject} — ${personName(req.user)} ${accept ? `will come ${fmt(out.start)}` : 'cancelled the appointment'}.`, link: LINK(a.id), email: true }).catch(() => null);
  return out;
}

export async function cancel(req, id, { reason } = {}) {
  const a = await load(req.user, id);
  if (!LIVE.includes(a.status) || new Date(a.start) <= new Date()) throw bad('Only an upcoming appointment can be cancelled.');
  const why = text(reason, 500, 'The reason') || null;
  const out = await prisma.officeAppointment.update({ where: { id }, data: { status: 'CANCELLED', cancelledById: req.user.id, cancelReason: why } });
  const who = personName(req.user);
  if (req.user.id === a.hostId) await tellRequester(out, { title: `Appointment cancelled by ${who}`, message: `${a.subject} — ${fmt(a.start)} is cancelled.${why ? ` ${why}` : ''}` });
  else await notify({ userId: a.hostId, type: 'APPOINTMENT', title: `Appointment cancelled by ${who}`, message: `${a.subject} — ${fmt(a.start)}.${why ? ` ${why}` : ''}`, link: LINK(a.id) }).catch(() => null);
  return out;
}

/** After the time: the host records whether it happened. */
export async function close(req, id, { outcome } = {}) {
  const a = await load(req.user, id);
  if (a.hostId !== req.user.id) throw ApiError.forbidden('Only the host can close an appointment.');
  if (a.status !== 'ACCEPTED' || new Date(a.start) > new Date()) throw bad('Close an appointment after its time.');
  if (!['COMPLETED', 'NO_SHOW'].includes(outcome)) throw bad('Choose met or did not come.');
  return prisma.officeAppointment.update({ where: { id }, data: { status: outcome } });
}

/* ── Calendar ─────────────────────────────────────────────────────────── */

/** My appointments, task due dates and to-do reminders between two dates. */
export async function calendar(user, { from, to } = {}) {
  const start = DATE.test(String(from || '')) ? zonedInstant(from, '00:00') : new Date(Date.now() - 7 * 86400000);
  const end = DATE.test(String(to || '')) ? zonedInstant(addDays(to, 1), '00:00') : new Date(start.getTime() + 42 * 86400000);
  if (end - start > 100 * 86400000) throw bad('Ask for at most 100 days at a time.');
  const [appts, tasks, todos, meetings, bookings] = await Promise.all([
    prisma.officeAppointment.findMany({ where: { OR: [{ hostId: user.id }, { requesterId: user.id }], status: { in: ['PENDING', 'ACCEPTED', 'PROPOSED', 'COMPLETED'] }, start: { lt: end }, end: { gt: start } }, orderBy: { start: 'asc' } }),
    prisma.officeTask.findMany({ where: { assigneeId: user.id, status: { in: ['TODO', 'IN_PROGRESS'] }, dueDate: { gte: start, lt: end } }, select: { id: true, title: true, dueDate: true, priority: true, number: true } }),
    prisma.note.findMany({ where: { userId: user.id, type: 'TODO', isDone: false, reminderAt: { gte: start, lt: end } }, select: { id: true, title: true, reminderAt: true } }),
    prisma.officeMeeting.findMany({ where: { status: { in: ['SCHEDULED', 'HELD'] }, start: { lt: end }, end: { gt: start }, participants: { some: { userId: user.id, response: { not: 'DECLINED' } } } }, select: { id: true, number: true, title: true, start: true, end: true, status: true, location: true }, orderBy: { start: 'asc' } }),
    prisma.officeReservation.findMany({ where: { userId: user.id, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { lt: end }, endsAt: { gt: start } }, select: { id: true, number: true, title: true, startsAt: true, endsAt: true, status: true, resource: { select: { name: true, location: true, kind: true } } }, orderBy: { startsAt: 'asc' } }),
  ]);
  const people = await peopleById(appts.flatMap((a) => [a.hostId, a.requesterId]));
  return {
    events: [
      ...appts.map((a) => ({ kind: 'APPOINTMENT', id: a.id, title: a.subject, start: a.start, end: a.end, status: a.status, appointment: shape(a, people, user.id) })),
      ...tasks.map((t) => ({ kind: 'TASK', id: t.id, title: t.title, start: t.dueDate, end: t.dueDate, priority: t.priority, number: t.number })),
      ...todos.map((n) => ({ kind: 'TODO', id: n.id, title: n.title, start: n.reminderAt, end: n.reminderAt })),
      ...meetings.map((m) => ({ kind: 'MEETING', id: m.id, title: m.title, start: m.start, end: m.end, status: m.status, number: m.number, location: m.location })),
      ...bookings.map((b) => ({ kind: 'RESERVATION', id: b.id, title: `${b.resource.name}: ${b.title}`, start: b.startsAt, end: b.endsAt, status: b.status, number: b.number, location: b.resource.location })),
    ].sort((a, b) => new Date(a.start) - new Date(b.start)),
  };
}

/* ── Public: outside visitors, by link / QR ───────────────────────────── */

async function byCode(code) {
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(String(code || ''))) throw ApiError.notFound('This booking link is not valid.');
  const row = await prisma.officeAvailability.findUnique({ where: { publicCode: String(code) } });
  if (!row || !row.enabled || !row.allowExternal) throw ApiError.notFound('This booking link is not open. Please contact the person directly.');
  const user = await prisma.user.findFirst({ where: { id: row.userId, isActive: true }, select: { id: true, firstName: true, lastName: true, email: true, jobTitle: true, companyId: true, company: { select: { name: true } } } });
  if (!user) throw ApiError.notFound('This booking link is no longer valid.');
  // The company's E-Office, or its appointments, switched off: the link stops working too.
  if (user.companyId && ((await getModuleVisibility(user.companyId)).documents === false || !(await featureOn(user.companyId, 'appointments')))) throw ApiError.notFound('This booking link is not open. Please contact the person directly.');
  return { s: { ...DEFAULTS, ...row, blocked: Array.isArray(row.blocked) ? row.blocked : [] }, user };
}

export async function publicInfo(code) {
  const { s, user } = await byCode(code);
  return { host: { name: personName(user), jobTitle: user.jobTitle || null }, company: user.company?.name || null, slotMinutes: s.slotMinutes, location: s.location, note: s.note, timezone: s.timezone, maxDaysAhead: s.maxDaysAhead };
}

export async function publicSlots(code, query = {}) {
  const { s } = await byCode(code);
  return { days: await freeSlots(s, query) };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function publicBook(code, body = {}) {
  const { s, user } = await byCode(code);
  const visitorName = text(body.name, 120, 'Your name');
  const email = text(body.email, 200, 'Your email').toLowerCase();
  const phone = text(body.phone, 40, 'Your phone');
  const subject = text(body.subject, 200, 'The subject');
  if (!visitorName) throw bad('Write your name.');
  if (!email || !EMAIL.test(email)) throw bad('Write a valid email address: your confirmation is sent there.');
  if (!subject) throw bad('Say what the visit is about.');
  if (body.website) throw bad('Could not book.'); // a field people cannot see: only bots fill it
  const waiting = await prisma.officeAppointment.count({ where: { hostId: user.id, external: true, visitorEmail: email, status: { in: ['PENDING', 'PROPOSED'] } } });
  if (waiting >= 3) throw new ApiError(429, 'You already have requests waiting for an answer. Please wait for a reply.');
  const companyId = user.companyId || s.companyId;
  const token = crypto.randomBytes(24).toString('base64url');
  const appt = await prisma.$transaction((tx) => createBooking(tx, s, {
    companyId,
    data: {
      external: true, visitorName, visitorOrg: text(body.organisation, 160, 'Your organisation') || null, visitorEmail: email, visitorPhone: phone || null,
      subject, purpose: text(body.purpose, 2000, 'The details') || null, mode: MODES.includes(body.mode) ? body.mode : 'IN_PERSON', start: parseStart(body.start),
      manageTokenHash: hash(token),
    },
  }));
  await notify({ userId: user.id, type: 'APPOINTMENT', title: `Visitor appointment request: ${visitorName}`, message: `${subject}${appt.visitorOrg ? ` (${appt.visitorOrg})` : ''} — ${fmt(appt.start, s.timezone)}`, link: LINK(appt.id), email: true, severity: 'ACTION_REQUIRED' }).catch(() => null);
  visitorEmail(appt, { title: 'Your appointment request was received', body: `Thank you. ${personName(user)} will confirm your appointment or suggest another time. We will email you.`, token });
  return { number: appt.number, start: appt.start, end: appt.end, status: appt.status, manageToken: token };
}

async function byToken(token) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(String(token || ''))) throw ApiError.notFound('This link is not valid.');
  const a = await prisma.officeAppointment.findUnique({ where: { manageTokenHash: hash(token) } });
  if (!a) throw ApiError.notFound('This link is not valid any more. Use the link in the latest email you received.');
  return a;
}

export async function publicAppointment(token) {
  const a = await byToken(token);
  const host = await prisma.user.findUnique({ where: { id: a.hostId }, select: { firstName: true, lastName: true, email: true, jobTitle: true, company: { select: { name: true } } } });
  const future = new Date(a.start) > new Date();
  return {
    number: a.number, subject: a.subject, status: a.status, start: a.start, end: a.end, mode: a.mode, location: a.location,
    meetingLink: a.status === 'ACCEPTED' ? a.meetingLink : null, proposedStart: a.proposedStart, proposedEnd: a.proposedEnd, responseNote: a.responseNote,
    visitorName: a.visitorName, host: { name: personName(host), jobTitle: host?.jobTitle || null }, company: host?.company?.name || null,
    can: { cancel: LIVE.includes(a.status) && future, answerProposal: a.status === 'PROPOSED' },
  };
}

export async function publicCancel(token, { reason } = {}) {
  const a = await byToken(token);
  if (!LIVE.includes(a.status) || new Date(a.start) <= new Date()) throw bad('This appointment can no longer be cancelled here.');
  const why = text(reason, 500, 'The reason') || null;
  await prisma.officeAppointment.update({ where: { id: a.id }, data: { status: 'CANCELLED', cancelReason: why } });
  await notify({ userId: a.hostId, type: 'APPOINTMENT', title: `Visitor cancelled: ${a.visitorName}`, message: `${a.subject} — ${fmt(a.start)}.${why ? ` ${why}` : ''}`, link: LINK(a.id) }).catch(() => null);
  return publicAppointment(token);
}

export async function publicAnswer(token, { accept } = {}) {
  const a = await byToken(token);
  const out = await applyProposalAnswer(a, !!accept);
  await notify({ userId: a.hostId, type: 'APPOINTMENT', title: accept ? `Visitor accepted the new time: ${a.visitorName}` : `Visitor declined the new time: ${a.visitorName}`, message: `${a.subject}${accept ? ` — ${fmt(out.start)}` : ''}`, link: LINK(a.id), email: true }).catch(() => null);
  return publicAppointment(token);
}

/* ── Reminders (scheduler, every 15 minutes) ──────────────────────────── */

export async function runAppointmentReminders(now = new Date()) {
  // An hour before an accepted appointment: remind both sides once.
  const soon = await prisma.officeAppointment.findMany({ where: { status: 'ACCEPTED', reminderSentAt: null, start: { gt: now, lte: new Date(now.getTime() + 75 * 60000) } }, take: 1000 });
  const people = await peopleById(soon.flatMap((a) => [a.hostId, a.requesterId]));
  for (const a of soon) {
    const claimed = await prisma.officeAppointment.updateMany({ where: { id: a.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!claimed.count) continue; // another server sent it
    const other = a.external ? `${a.visitorName}${a.visitorOrg ? ` (${a.visitorOrg})` : ''}` : people.get(a.requesterId)?.name || 'your visitor';
    await notify({ userId: a.hostId, type: 'APPOINTMENT', title: 'Appointment soon', message: `${a.subject} with ${other} at ${fmt(a.start)}${a.location ? `, ${a.location}` : ''}.`, link: LINK(a.id) }).catch(() => null);
    if (a.external) {
      const token = await freshToken(a.id);
      visitorEmail(a, { title: 'Reminder: your appointment is soon', body: `${a.subject} with ${people.get(a.hostId)?.name || 'your host'}.`, token });
    } else if (a.requesterId) {
      await notify({ userId: a.requesterId, type: 'APPOINTMENT', title: 'Appointment soon', message: `${a.subject} with ${people.get(a.hostId)?.name || 'your host'} at ${fmt(a.start)}${a.location ? `, ${a.location}` : ''}.`, link: LINK(a.id) }).catch(() => null);
    }
  }
  // Requests nobody answered before their time: close them and tell the person who asked.
  const stale = await prisma.officeAppointment.findMany({ where: { status: { in: ['PENDING', 'PROPOSED'] }, start: { lte: now } }, take: 1000 });
  for (const a of stale) {
    const claimed = await prisma.officeAppointment.updateMany({ where: { id: a.id, status: a.status }, data: { status: 'EXPIRED' } });
    if (!claimed.count) continue;
    await tellRequester(a, { title: 'Appointment request expired', message: `${a.subject} — ${fmt(a.start)} was not confirmed in time. Please book another time.` });
  }
  return { reminded: soon.length, expired: stale.length };
}
