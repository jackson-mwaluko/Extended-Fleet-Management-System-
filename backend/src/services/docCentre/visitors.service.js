/*
 * E-Office visitor management, at reception. Extends appointments: an
 * outside visitor's accepted appointment shows at reception and becomes a
 * visit in one step; employees pre-register their own visitors; reception
 * registers walk-ins.
 *
 *   EXPECTED → ARRIVED (host told) → WAITING → CHECKED_IN (pass issued)
 *            → CHECKED_OUT;  or CANCELLED / NO_SHOW (not come by the end of the day)
 *
 * Reception and security staff (the reception roles, and the people a company
 * names in its visitor settings) see the desk. Visitors' contact details are
 * seen only by reception and the host; ID numbers only by reception. Details
 * are removed after the company's retention period.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { ownRole, personName } from './stamps.service.js';
import { OFFICE_TZ, USER_SELECT, bad, nextNumber, peopleById, zonedDay, zonedInstant } from './office.shared.js';
import { actingFor, notifyWithDelegates } from './delegation.service.js';

export const STATUSES = ['EXPECTED', 'ARRIVED', 'WAITING', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW'];
export const RECEPTION_ROLES = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'HR_MANAGER', 'HR_OFFICER', 'HR_ASSISTANT', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'SHEQ_ASSISTANT'];
const SETTINGS_ROLES = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'HR_MANAGER'];
const ON_SITE = ['ARRIVED', 'WAITING', 'CHECKED_IN'];
const OPEN = ['EXPECTED', ...ON_SITE];
const NEXT = {
  EXPECTED: ['ARRIVED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW'],
  ARRIVED: ['WAITING', 'CHECKED_IN', 'CHECKED_OUT'],
  WAITING: ['CHECKED_IN', 'CHECKED_OUT'],
  CHECKED_IN: ['CHECKED_OUT'],
};
const LINK = (id) => `/doc-centre/visitors?open=${id}`;
const fmt = (d) => new Date(d).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: OFFICE_TZ });

const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long (at most ${max} characters).`);
  return s;
};

/** Allowed next statuses (pure). */
export const canMove = (from, to) => (NEXT[from] || []).includes(to);

async function settingsOf(companyId) {
  const row = companyId ? await prisma.officeVisitorSetting.findUnique({ where: { companyId } }) : null;
  return { retentionDays: row?.retentionDays ?? 90, receptionIds: Array.isArray(row?.receptionIds) ? row.receptionIds : [] };
}

/** Does this user work reception for the company? */
export async function isReception(user, companyId) {
  if (companyId && !(await canAccessCompany(user, companyId))) return false;
  if (RECEPTION_ROLES.includes(ownRole(user))) return true;
  const s = await settingsOf(companyId || user.companyId);
  return s.receptionIds.includes(user.id);
}

/** Visitor as this user may see it: contacts for reception and the host, ID number for reception only (pure). */
export function shapeVisitor(v, { reception, hostSide }, people = new Map()) {
  const out = {
    id: v.id, number: v.number, companyId: v.companyId, name: v.name, organization: v.organization, purpose: v.purpose,
    host: people.get(v.hostId) || { id: v.hostId }, hostId: v.hostId, appointmentId: v.appointmentId,
    expectedAt: v.expectedAt, arrivedAt: v.arrivedAt, checkedInAt: v.checkedInAt, checkedOutAt: v.checkedOutAt,
    passNumber: v.passNumber, status: v.status, anonymized: !!v.anonymizedAt, createdAt: v.createdAt,
    registeredBy: people.get(v.registeredById) || null,
  };
  if (reception || hostSide) Object.assign(out, { phone: v.phone, email: v.email, notes: v.notes });
  if (reception) out.idNumber = v.idNumber;
  out.can = {
    arrive: reception && canMove(v.status, 'ARRIVED'), wait: reception && canMove(v.status, 'WAITING'),
    checkIn: reception && canMove(v.status, 'CHECKED_IN'), checkOut: reception && canMove(v.status, 'CHECKED_OUT'),
    noShow: reception && canMove(v.status, 'NO_SHOW'),
    cancel: (reception || hostSide) && canMove(v.status, 'CANCELLED'),
    edit: (reception || hostSide) && v.status === 'EXPECTED',
    coming: hostSide && ['ARRIVED', 'WAITING'].includes(v.status),
  };
  return out;
}

async function load(user, id) {
  const v = await prisma.officeVisitor.findUnique({ where: { id: String(id) } });
  if (!v || !(await canAccessCompany(user, v.companyId))) throw ApiError.notFound('That visit was not found.');
  const reception = await isReception(user, v.companyId);
  const acting = v.hostId === user.id ? [] : await actingFor(user.id, 'VISITORS');
  const hostSide = v.hostId === user.id || v.registeredById === user.id || acting.includes(v.hostId);
  if (!reception && !hostSide) throw ApiError.notFound('That visit was not found.');
  return { v, reception, hostSide };
}

async function shapeMany(rows, user) {
  const people = await peopleById(rows.flatMap((v) => [v.hostId, v.registeredById]));
  const acting = await actingFor(user.id, 'VISITORS');
  const receptionBy = new Map();
  const out = [];
  for (const v of rows) {
    if (!receptionBy.has(v.companyId)) receptionBy.set(v.companyId, await isReception(user, v.companyId));
    out.push(shapeVisitor(v, { reception: receptionBy.get(v.companyId), hostSide: v.hostId === user.id || v.registeredById === user.id || acting.includes(v.hostId) }, people));
  }
  return out;
}

async function checkHost(hostId, companyId) {
  const h = await prisma.user.findFirst({ where: { id: String(hostId || ''), isActive: true, OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] }, select: USER_SELECT });
  if (!h) throw bad('Choose who they are visiting (an active person of this company).');
  return h;
}

async function tellHost(v, title, message) {
  await notifyWithDelegates('VISITORS', { userId: v.hostId, type: 'APPOINTMENT', title, message, link: LINK(v.id), email: false, severity: 'ACTION_REQUIRED' });
}

/* ── Registering ──────────────────────────────────────────────────────── */

export async function register(req, body = {}) {
  const user = req.user;
  const companyId = await resolveWriteCompanyId(user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const reception = await isReception(user, companyId);
  const hostId = body.hostId || user.id;
  if (hostId !== user.id && !reception) throw ApiError.forbidden('You can pre-register your own visitors. Reception registers visitors for others.');
  const host = await checkHost(hostId, companyId);
  const walkIn = reception && (body.walkIn === true || body.walkIn === 'true');
  const expectedAt = walkIn ? new Date() : new Date(body.expectedAt);
  if (Number.isNaN(expectedAt.getTime())) throw bad('Choose when they are expected.');
  if (!walkIn && expectedAt < new Date(Date.now() - 12 * 3600000)) throw bad('That time has passed.');
  let appointmentId = null;
  if (body.appointmentId) {
    const a = await prisma.officeAppointment.findFirst({ where: { id: String(body.appointmentId), hostId: host.id, status: { in: ['ACCEPTED', 'PENDING'] } }, select: { id: true } });
    if (!a) throw bad('That appointment is not with this host.');
    if (await prisma.officeVisitor.findUnique({ where: { appointmentId: a.id } })) throw bad('This appointment is already registered as a visit.');
    appointmentId = a.id;
  }
  const data = {
    companyId, hostId: host.id, appointmentId,
    name: text(body.name, 120, 'The visitor\'s name', true),
    organization: text(body.organization, 160, 'The organization') || null,
    phone: text(body.phone, 40, 'The phone') || null,
    email: text(body.email, 160, 'The email') || null,
    idNumber: reception ? text(body.idNumber, 60, 'The ID number') || null : null,
    purpose: text(body.purpose, 300, 'The purpose', true),
    notes: text(body.notes, 500, 'The notes') || null,
    expectedAt, registeredById: user.id,
    ...(walkIn ? { status: 'ARRIVED', arrivedAt: new Date() } : {}),
  };
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw bad('That email does not look right.');
  let v;
  for (let attempt = 0; ; attempt += 1) {
    try {
      v = await prisma.$transaction(async (tx) => tx.officeVisitor.create({ data: { ...data, number: await nextNumber(tx, 'officeVisitor', companyId, 'VIS') } }));
      break;
    } catch (e) {
      if (e.code === 'P2002' && attempt < 3) continue;
      throw e;
    }
  }
  if (walkIn) await tellHost(v, `Your visitor is at reception: ${v.name}`, `${v.name}${v.organization ? ` (${v.organization})` : ''} — ${v.purpose}.`);
  else if (host.id !== user.id) await notify({ userId: host.id, type: 'APPOINTMENT', title: `Visitor expected: ${v.name}`, message: `${fmt(v.expectedAt)} — ${v.purpose}. Registered by ${personName(user)}.`, link: LINK(v.id) }).catch(() => null);
  return (await shapeMany([v], user))[0];
}

/** Reception or the host: turns an appointment into a visit (the visitor's details come from it). */
export async function fromAppointment(req, appointmentId, { arrived } = {}) {
  const a = await prisma.officeAppointment.findUnique({ where: { id: String(appointmentId) } });
  if (!a || !(await canAccessCompany(req.user, a.companyId))) throw ApiError.notFound('That appointment was not found.');
  const reception = await isReception(req.user, a.companyId);
  if (!reception && a.hostId !== req.user.id) throw ApiError.forbidden('Only reception or the host can register this visit.');
  if (!['ACCEPTED', 'PENDING'].includes(a.status)) throw bad('This appointment is not accepted.');
  const existing = await prisma.officeVisitor.findUnique({ where: { appointmentId: a.id } });
  if (existing) return (await shapeMany([existing], req.user))[0];
  const requester = !a.external && a.requesterId ? await prisma.user.findUnique({ where: { id: a.requesterId }, select: USER_SELECT }) : null;
  return register({ ...req, actingCompanyId: a.companyId }, {
    companyId: a.companyId, hostId: a.hostId, appointmentId: a.id, expectedAt: a.start, walkIn: reception && (arrived === true || arrived === 'true'),
    name: a.visitorName || personName(requester) || 'Visitor', organization: a.visitorOrg || (requester ? 'Staff' : null),
    phone: a.visitorPhone, email: a.visitorEmail || requester?.email, purpose: a.subject,
  });
}

export async function update(req, id, body = {}) {
  const { v, reception } = await load(req.user, id);
  if (v.status !== 'EXPECTED') throw bad('Only an expected visit can be changed.');
  const data = {};
  for (const [k, max, label] of [['name', 120, 'The visitor\'s name'], ['organization', 160, 'The organization'], ['phone', 40, 'The phone'], ['email', 160, 'The email'], ['purpose', 300, 'The purpose'], ['notes', 500, 'The notes']]) {
    if (body[k] !== undefined) data[k] = text(body[k], max, label, ['name', 'purpose'].includes(k)) || null;
  }
  if (reception && body.idNumber !== undefined) data.idNumber = text(body.idNumber, 60, 'The ID number') || null;
  if (body.expectedAt !== undefined) {
    const d = new Date(body.expectedAt);
    if (Number.isNaN(d.getTime())) throw bad('Choose when they are expected.');
    data.expectedAt = d;
  }
  const out = await prisma.officeVisitor.update({ where: { id: v.id }, data });
  return (await shapeMany([out], req.user))[0];
}

/* ── At the desk ──────────────────────────────────────────────────────── */

async function nextPass(companyId, now) {
  const { date } = zonedDay(now);
  const from = zonedInstant(date, '00:00');
  const count = await prisma.officeVisitor.count({ where: { companyId, checkedInAt: { gte: from } } });
  return `V${date.slice(2).replace(/-/g, '')}-${String(count + 1).padStart(3, '0')}`;
}

/** Reception moves a visit on: ARRIVED, WAITING, CHECKED_IN (pass), CHECKED_OUT, NO_SHOW. Host or reception: CANCELLED. */
export async function move(req, id, { status, passNumber, idNumber, note } = {}) {
  const { v, reception, hostSide } = await load(req.user, id);
  const to = String(status || '');
  if (!STATUSES.includes(to)) throw bad('Choose what happened.');
  if (to === 'CANCELLED' ? !(reception || hostSide) : !reception) throw ApiError.forbidden('Only reception does this.');
  if (!canMove(v.status, to)) throw bad(`A visit that is ${v.status.toLowerCase().replace('_', ' ')} cannot become ${to.toLowerCase().replace('_', ' ')}.`);
  const now = new Date();
  const data = { status: to };
  if (to === 'ARRIVED') data.arrivedAt = now;
  if (to === 'CHECKED_IN') {
    data.checkedInAt = now;
    data.checkedInById = req.user.id;
    if (!v.arrivedAt) data.arrivedAt = now;
    data.passNumber = text(passNumber, 30, 'The pass number') || await nextPass(v.companyId, now);
    if (idNumber !== undefined) data.idNumber = text(idNumber, 60, 'The ID number') || v.idNumber;
  }
  if (to === 'CHECKED_OUT') { data.checkedOutAt = now; data.checkedOutById = req.user.id; }
  if (note) data.notes = [v.notes, text(note, 300, 'The note')].filter(Boolean).join('\n');
  const claimed = await prisma.officeVisitor.updateMany({ where: { id: v.id, status: v.status }, data });
  if (!claimed.count) throw bad('Someone else just updated this visit. Refresh and try again.');
  const after = { ...v, ...data };
  if (to === 'ARRIVED' || (to === 'CHECKED_IN' && !v.arrivedAt)) await tellHost(after, `Your visitor is at reception: ${v.name}`, `${v.name}${v.organization ? ` (${v.organization})` : ''} — ${v.purpose}.`);
  if (v.appointmentId && to === 'CHECKED_OUT') await prisma.officeAppointment.updateMany({ where: { id: v.appointmentId, status: 'ACCEPTED' }, data: { status: 'COMPLETED' } }).catch(() => null);
  if (v.appointmentId && to === 'NO_SHOW') await prisma.officeAppointment.updateMany({ where: { id: v.appointmentId, status: 'ACCEPTED' }, data: { status: 'NO_SHOW' } }).catch(() => null);
  return (await shapeMany([after], req.user))[0];
}

/** The host (or their delegate): "I'm coming" — reception is told. */
export async function coming(req, id, { message } = {}) {
  const { v, hostSide } = await load(req.user, id);
  if (!hostSide || !['ARRIVED', 'WAITING'].includes(v.status)) throw bad('Your visitor is not waiting at reception.');
  const msg = text(message, 200, 'The message') || 'On my way.';
  const desk = await receptionPeople(v.companyId);
  for (const uid of desk) {
    await notify({ userId: uid, type: 'APPOINTMENT', title: `${personName(req.user)} is coming for ${v.name}`, message: msg, link: LINK(v.id), groupKey: `visitor-coming:${v.id}` }).catch(() => null);
  }
  if (v.status === 'ARRIVED') await prisma.officeVisitor.updateMany({ where: { id: v.id, status: 'ARRIVED' }, data: { status: 'WAITING' } });
  return { told: desk.length };
}

async function receptionPeople(companyId) {
  const s = await settingsOf(companyId);
  const rows = await prisma.user.findMany({
    where: { isActive: true, OR: [{ id: { in: s.receptionIds } }, { role: { in: RECEPTION_ROLES.filter((r) => r !== 'SUPER_ADMIN' && r !== 'GENERAL_MANAGER') }, OR: [{ companyId }, { companies: { some: { id: companyId } } }] }] },
    select: { id: true }, take: 30,
  });
  return rows.map((r) => r.id);
}

/** Reception: find a booking by reference (appointment number, visit number or pass). */
export async function verify(req, { reference } = {}) {
  const ref = String(reference || '').trim();
  if (ref.length < 3) throw bad('Type the reference.');
  const ids = await accessibleCompanyIds(req.user);
  const scope = ids === 'ALL' ? {} : { companyId: { in: ids } };
  const [visit, appt] = await Promise.all([
    prisma.officeVisitor.findFirst({ where: { ...scope, OR: [{ number: { equals: ref, mode: 'insensitive' } }, { passNumber: { equals: ref, mode: 'insensitive' } }] } }),
    prisma.officeAppointment.findFirst({ where: { ...scope, number: { equals: ref, mode: 'insensitive' } } }),
  ]);
  if (visit) {
    if (!(await isReception(req.user, visit.companyId))) throw ApiError.forbidden('Only reception checks references.');
    return { visit: (await shapeMany([visit], req.user))[0] };
  }
  if (appt) {
    if (!(await isReception(req.user, appt.companyId))) throw ApiError.forbidden('Only reception checks references.');
    const registered = await prisma.officeVisitor.findUnique({ where: { appointmentId: appt.id } });
    if (registered) return { visit: (await shapeMany([registered], req.user))[0] };
    const host = await prisma.user.findUnique({ where: { id: appt.hostId }, select: USER_SELECT });
    return { appointment: { id: appt.id, number: appt.number, subject: appt.subject, start: appt.start, end: appt.end, status: appt.status, visitorName: appt.visitorName, visitorOrg: appt.visitorOrg, host: { id: host?.id, name: personName(host) }, valid: ['ACCEPTED'].includes(appt.status) } };
  }
  throw ApiError.notFound('No visit or appointment has that reference.');
}

/* ── Lists ────────────────────────────────────────────────────────────── */

/** Reception desk for a day: visits, accepted appointments not yet registered, totals. */
export async function desk(req, { date, status, q } = {}) {
  const companyId = req.actingCompanyId || req.user.companyId || null;
  const ids = await accessibleCompanyIds(req.user);
  const companies = ids === 'ALL' ? (companyId ? [companyId] : null) : ids;
  const allowed = [];
  for (const c of companies || [null]) if (await isReception(req.user, c)) allowed.push(c);
  if (!allowed.length) throw ApiError.forbidden('Only reception and security see the visitor desk.');
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : zonedDay(new Date()).date;
  const from = zonedInstant(day, '00:00');
  const to = new Date(from.getTime() + 86400000);
  const scope = allowed[0] === null ? {} : { companyId: { in: allowed } };
  const search = String(q || '').trim();
  const where = {
    ...scope,
    OR: [{ expectedAt: { gte: from, lt: to } }, { status: { in: ON_SITE } }],
    ...(STATUSES.includes(status) ? { status } : {}),
    ...(search ? { AND: [{ OR: [{ name: { contains: search, mode: 'insensitive' } }, { organization: { contains: search, mode: 'insensitive' } }, { number: { contains: search, mode: 'insensitive' } }, { passNumber: { contains: search, mode: 'insensitive' } }] }] } : {}),
  };
  const [rows, appts] = await Promise.all([
    prisma.officeVisitor.findMany({ where, orderBy: { expectedAt: 'asc' }, take: 300 }),
    prisma.officeAppointment.findMany({ where: { ...scope, status: 'ACCEPTED', mode: 'IN_PERSON', start: { gte: from, lt: to } }, orderBy: { start: 'asc' }, take: 200 }),
  ]);
  const registered = new Set((await prisma.officeVisitor.findMany({ where: { appointmentId: { in: appts.map((a) => a.id) } }, select: { appointmentId: true } })).map((r) => r.appointmentId));
  const people = await peopleById([...appts.map((a) => a.hostId), ...appts.map((a) => a.requesterId)]);
  const visits = await shapeMany(rows, req.user);
  const all = await prisma.officeVisitor.groupBy({ by: ['status'], where: { ...scope, OR: [{ expectedAt: { gte: from, lt: to } }, { status: { in: ON_SITE } }] }, _count: { _all: true } });
  const totals = Object.fromEntries(all.map((g) => [g.status, g._count._all]));
  return {
    date: day, visits,
    appointments: appts.filter((a) => !registered.has(a.id)).map((a) => ({ id: a.id, number: a.number, subject: a.subject, start: a.start, end: a.end, visitorName: a.visitorName || people.get(a.requesterId)?.name || 'Visitor', visitorOrg: a.visitorOrg, external: a.external, host: people.get(a.hostId) || null })),
    totals: { expected: totals.EXPECTED || 0, onSite: (totals.ARRIVED || 0) + (totals.WAITING || 0) + (totals.CHECKED_IN || 0), out: totals.CHECKED_OUT || 0, noShow: totals.NO_SHOW || 0, cancelled: totals.CANCELLED || 0 },
  };
}

/** The host's visits: box upcoming | past. */
export async function mine(user, { box = 'upcoming' } = {}) {
  const acting = await actingFor(user.id, 'VISITORS');
  const hosts = [user.id, ...acting];
  const now = new Date();
  const where = box === 'past'
    ? { OR: [{ hostId: { in: hosts } }, { registeredById: user.id }], status: { notIn: OPEN } }
    : { OR: [{ hostId: { in: hosts } }, { registeredById: user.id }], status: { in: OPEN }, expectedAt: { gt: new Date(now.getTime() - 24 * 3600000) } };
  const rows = await prisma.officeVisitor.findMany({ where, orderBy: { expectedAt: box === 'past' ? 'desc' : 'asc' }, take: 200 });
  const firstCompany = user.companyId || rows[0]?.companyId || null;
  return { rows: await shapeMany(rows, user), reception: await isReception(user, firstCompany) };
}

export async function detail(user, id) {
  const { v } = await load(user, id);
  return (await shapeMany([v], user))[0];
}

/* ── Settings and retention ──────────────────────────────────────────── */

export async function getSettings(req) {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) throw bad('Choose a company first.');
  const s = await settingsOf(companyId);
  const people = await peopleById(s.receptionIds);
  return { companyId, retentionDays: s.retentionDays, reception: s.receptionIds.map((x) => people.get(x)).filter(Boolean), canEdit: SETTINGS_ROLES.includes(ownRole(req.user)), receptionRoles: RECEPTION_ROLES };
}

export async function saveSettings(req, body = {}) {
  if (!SETTINGS_ROLES.includes(ownRole(req.user))) throw ApiError.forbidden('Only the General Manager, HR Manager or Super Admin change visitor settings.');
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const days = Math.trunc(Number(body.retentionDays));
  if (!Number.isFinite(days) || days < 7 || days > 3650) throw bad('Keep visitor details for 7 to 3650 days.');
  const want = [...new Set((Array.isArray(body.receptionIds) ? body.receptionIds : []).map(String))].slice(0, 50);
  const found = want.length ? await prisma.user.findMany({ where: { id: { in: want }, isActive: true, OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] }, select: { id: true } }) : [];
  if (found.length !== want.length) throw bad('Choose active people of this company for reception.');
  await prisma.officeVisitorSetting.upsert({ where: { companyId }, create: { companyId, retentionDays: days, receptionIds: want, updatedById: req.user.id }, update: { retentionDays: days, receptionIds: want, updatedById: req.user.id } });
  return getSettings({ ...req, actingCompanyId: companyId });
}

/** No-shows at the end of the day, and personal details removed after the retention period. */
export async function runVisitorJobs(now = new Date()) {
  const today = zonedInstant(zonedDay(now).date, '00:00');
  const missed = await prisma.officeVisitor.updateMany({ where: { status: 'EXPECTED', expectedAt: { lt: today } }, data: { status: 'NO_SHOW' } });
  const settings = await prisma.officeVisitorSetting.findMany();
  const byCompany = new Map(settings.map((s) => [s.companyId, s.retentionDays]));
  const done = await prisma.officeVisitor.findMany({ where: { anonymizedAt: null, status: { in: ['CHECKED_OUT', 'CANCELLED', 'NO_SHOW'] }, updatedAt: { lt: new Date(now.getTime() - 7 * 86400000) } }, select: { id: true, companyId: true, updatedAt: true, checkedOutAt: true, expectedAt: true }, take: 1000 });
  const expired = done.filter((v) => (v.checkedOutAt || v.expectedAt) < new Date(now.getTime() - (byCompany.get(v.companyId) ?? 90) * 86400000)).map((v) => v.id);
  if (expired.length) await prisma.officeVisitor.updateMany({ where: { id: { in: expired } }, data: { name: 'Visitor (details removed)', phone: null, email: null, idNumber: null, notes: null, anonymizedAt: now } });
  return { noShows: missed.count, anonymized: expired.length };
}
