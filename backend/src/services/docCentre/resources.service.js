/*
 * E-Office resource booking: meeting rooms, boardrooms, training rooms,
 * projectors, presentation and shared equipment, pool vehicles and anything
 * else a company registers. Each resource has a place, capacity, facilities,
 * opening hours, a responsible administrator, maintenance / unavailable
 * periods and, when set, needs the administrator's approval.
 *
 * Double bookings are prevented in the database transaction: the resource is
 * locked (advisory lock) while the overlap check and the insert run, so two
 * people booking the same slot at the same moment cannot both win.
 *
 * Pool vehicles are not copied: a VEHICLE resource points at Fleet's own
 * vehicle, and Fleet's status and open trips decide whether it is free.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { ownRole, personName } from './stamps.service.js';
import { OFFICE_TZ, bad, nextNumber, peopleById, zonedDay, zonedInstant } from './office.shared.js';
import { series, REPEATS } from './meetings.service.js';
import { actingFor, canActFor, notifyWithDelegates } from './delegation.service.js';
import { getModuleVisibility } from '../moduleVisibility.service.js';

export const KINDS = ['MEETING_ROOM', 'BOARDROOM', 'TRAINING_ROOM', 'PROJECTOR', 'PRESENTATION', 'EQUIPMENT', 'VEHICLE', 'OTHER'];
export const RESOURCE_ADMINS = ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER', 'HR_MANAGER', 'ICT_ADMIN'];
const HOLDING = ['PENDING', 'CONFIRMED'];
const TRIP_FREE = ['DRAFT', 'DECLINED', 'COMPLETED', 'CLOSED', 'CANCELLED'];
const LINK = (id) => `/doc-centre/reservations?open=${id}`;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const fmt = (d) => new Date(d).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: OFFICE_TZ });

const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long (at most ${max} characters).`);
  return s;
};
const when = (v, label) => {
  const d = new Date(v);
  if (!v || Number.isNaN(d.getTime())) throw bad(`Choose ${label}.`);
  return d;
};

export const isResourceAdmin = (user) => RESOURCE_ADMINS.includes(ownRole(user));

/** May this user configure the resource (company resource admins, or its own administrator)? */
export async function manages(user, r) {
  if (!r) return false;
  if (r.adminId === user.id) return true;
  return isResourceAdmin(user) && await canAccessCompany(user, r.companyId);
}

/** May this user approve its bookings (its administrator or their delegate; company admins when it has none)? */
export async function approves(user, r) {
  if (r.adminId && await canActFor(user, r.adminId, 'RESOURCES')) return true;
  return isResourceAdmin(user) && await canAccessCompany(user, r.companyId);
}

async function loadResource(user, id) {
  const r = await prisma.officeResource.findUnique({ where: { id: String(id) }, include: { blackouts: { where: { endsAt: { gt: new Date() } }, orderBy: { startsAt: 'asc' } } } });
  if (!r || !(await canAccessCompany(user, r.companyId))) throw ApiError.notFound('That resource was not found.');
  return r;
}

/* ── Resources ────────────────────────────────────────────────────────── */

function cleanResource(body, current = {}) {
  const kind = body.kind !== undefined ? String(body.kind) : current.kind;
  if (!KINDS.includes(kind)) throw bad('Choose what kind of resource it is.');
  const openFrom = body.openFrom !== undefined ? String(body.openFrom) : current.openFrom || '07:00';
  const openTo = body.openTo !== undefined ? String(body.openTo) : current.openTo || '19:00';
  if (!HHMM.test(openFrom) || !HHMM.test(openTo) || openFrom >= openTo) throw bad('Choose the opening hours (from before to).');
  const days = body.openDays !== undefined ? (Array.isArray(body.openDays) ? body.openDays : []).map(Number).filter((d) => d >= 0 && d <= 6) : current.openDays || [1, 2, 3, 4, 5];
  if (!days.length) throw bad('Choose the days it can be booked.');
  const capacity = body.capacity !== undefined ? (body.capacity === '' || body.capacity == null ? null : Math.trunc(Number(body.capacity))) : current.capacity ?? null;
  if (capacity != null && (!Number.isFinite(capacity) || capacity < 1 || capacity > 5000)) throw bad('Capacity is a number of people (1–5000).');
  const maxHours = body.maxHours !== undefined ? Math.trunc(Number(body.maxHours)) : current.maxHours || 8;
  if (!Number.isFinite(maxHours) || maxHours < 1 || maxHours > 24 * 14) throw bad('The longest booking is 1 hour to 14 days.');
  return {
    kind,
    name: body.name !== undefined ? text(body.name, 120, 'The name', true) : current.name,
    location: body.location !== undefined ? text(body.location, 200, 'The location') || null : current.location ?? null,
    description: body.description !== undefined ? text(body.description, 1000, 'The description') || null : current.description ?? null,
    facilities: body.facilities !== undefined ? [...new Set((Array.isArray(body.facilities) ? body.facilities : []).map((f) => String(f).trim().slice(0, 60)).filter(Boolean))].slice(0, 20) : current.facilities || [],
    capacity, maxHours, openFrom, openTo, openDays: [...new Set(days)].sort(),
    needsApproval: body.needsApproval !== undefined ? body.needsApproval === true || body.needsApproval === 'true' : !!current.needsApproval,
    active: body.active !== undefined ? body.active !== false && body.active !== 'false' : current.active ?? true,
  };
}

async function checkAdmin(adminId, companyId) {
  if (!adminId) return null;
  const u = await prisma.user.findFirst({ where: { id: String(adminId), isActive: true, OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] }, select: { id: true } });
  if (!u) throw bad('Choose an active person of this company as the administrator.');
  return u.id;
}

// E-Office works without Fleet: when a company has Fleet switched off, a pool
// vehicle is an ordinary resource with no Fleet link.
async function fleetOn(companyId) {
  if (!companyId) return true;
  return (await getModuleVisibility(companyId).catch(() => ({}))).fleet !== false;
}

async function checkVehicle(vehicleId, companyId, resourceId = null) {
  if (!vehicleId) throw bad('Choose the Fleet vehicle this pool vehicle is.');
  const v = await prisma.vehicle.findFirst({ where: { id: String(vehicleId), companyId }, select: { id: true, registrationNumber: true, make: true, model: true } });
  if (!v) throw bad('That vehicle is not in this company\'s fleet.');
  const taken = await prisma.officeResource.findFirst({ where: { vehicleId: v.id, ...(resourceId ? { id: { not: resourceId } } : {}) }, select: { name: true } });
  if (taken) throw bad(`That vehicle is already bookable as "${taken.name}".`);
  return v;
}

export async function options(req) {
  const user = req.user;
  const admin = isResourceAdmin(user);
  const companyId = user.companyId || null;
  const fleet = await fleetOn(companyId);
  const vehicles = admin && companyId && fleet ? await prisma.vehicle.findMany({ where: { companyId, status: { notIn: ['RETIRED'] } }, select: { id: true, registrationNumber: true, make: true, model: true, status: true }, orderBy: { registrationNumber: 'asc' }, take: 500 }) : [];
  return { kinds: KINDS, repeats: REPEATS, canManage: admin, vehicles, fleetLinked: fleet };
}

export async function listResources(user, { kind, q, all, companyId } = {}) {
  const ids = await accessibleCompanyIds(user);
  const where = {
    ...(ids === 'ALL' ? (companyId ? { companyId: String(companyId) } : {}) : { companyId: { in: companyId && ids.includes(String(companyId)) ? [String(companyId)] : ids } }),
    ...(KINDS.includes(kind) ? { kind } : {}),
    ...(all === 'true' && isResourceAdmin(user) ? {} : { active: true }),
  };
  const search = String(q || '').trim();
  if (search) where.OR = [{ name: { contains: search, mode: 'insensitive' } }, { location: { contains: search, mode: 'insensitive' } }];
  const rows = await prisma.officeResource.findMany({ where, orderBy: [{ kind: 'asc' }, { name: 'asc' }], take: 300, include: { blackouts: { where: { endsAt: { gt: new Date() } }, orderBy: { startsAt: 'asc' }, take: 5 } } });
  const people = await peopleById(rows.map((r) => r.adminId));
  const vehicles = await vehicleStates(rows.filter((r) => r.vehicleId).map((r) => r.vehicleId));
  return Promise.all(rows.map((r) => shapeResource(r, people, vehicles, user)));
}

async function shapeResource(r, people, vehicles, user) {
  return {
    ...r, admin: people.get(r.adminId) || null, vehicle: r.vehicleId ? vehicles[r.vehicleId] || null : null,
    can: { manage: await manages(user, r) },
  };
}

async function vehicleStates(ids) {
  if (!ids.length) return {};
  const rows = await prisma.vehicle.findMany({ where: { id: { in: ids } }, select: { id: true, registrationNumber: true, make: true, model: true, status: true } });
  return Object.fromEntries(rows.map((v) => [v.id, v]));
}

export async function getResource(user, id) {
  const r = await loadResource(user, id);
  const people = await peopleById([r.adminId]);
  return shapeResource(r, people, await vehicleStates(r.vehicleId ? [r.vehicleId] : []), user);
}

export async function createResource(req, body = {}) {
  if (!isResourceAdmin(req.user)) throw ApiError.forbidden('Only the General Manager, HR Manager, ICT Manager, Group CEO or Super Admin can add resources.');
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const data = cleanResource(body);
  let vehicleId = null;
  if (data.kind === 'VEHICLE' && (body.vehicleId || await fleetOn(companyId))) {
    const v = await checkVehicle(body.vehicleId, companyId);
    vehicleId = v.id;
    if (!body.name) data.name = [v.registrationNumber, v.make, v.model].filter(Boolean).join(' ');
  }
  if (!data.name) throw bad('Give the resource a name.');
  return prisma.officeResource.create({ data: { ...data, companyId, vehicleId, adminId: await checkAdmin(body.adminId, companyId), createdById: req.user.id } });
}

export async function updateResource(req, id, body = {}) {
  const r = await loadResource(req.user, id);
  if (!(await manages(req.user, r))) throw ApiError.forbidden('You cannot change this resource.');
  const data = cleanResource(body, r);
  if (data.kind !== 'VEHICLE' && r.vehicleId) data.vehicleId = null;
  if (data.kind === 'VEHICLE' && (body.vehicleId || ((body.vehicleId !== undefined || !r.vehicleId) && await fleetOn(r.companyId)))) data.vehicleId = (await checkVehicle(body.vehicleId || r.vehicleId, r.companyId, r.id)).id;
  // Only company resource admins change who administers it.
  if (body.adminId !== undefined && isResourceAdmin(req.user)) data.adminId = await checkAdmin(body.adminId, r.companyId);
  return prisma.officeResource.update({ where: { id: r.id }, data });
}

/** Maintenance or other unavailable time. Bookings inside it are cancelled and their people told. */
export async function addBlackout(req, id, body = {}) {
  const r = await loadResource(req.user, id);
  if (!(await manages(req.user, r))) throw ApiError.forbidden('You cannot change this resource.');
  const startsAt = when(body.startsAt, 'when it starts');
  const endsAt = when(body.endsAt, 'when it ends');
  if (endsAt <= startsAt) throw bad('The end must be after the start.');
  const reason = text(body.reason, 300, 'The reason', true);
  const { blackout, cancelled } = await prisma.$transaction(async (tx) => {
    await lock(tx, r.id);
    const hit = await tx.officeReservation.findMany({ where: { resourceId: r.id, status: { in: HOLDING }, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } } });
    if (hit.length) await tx.officeReservation.updateMany({ where: { id: { in: hit.map((h) => h.id) } }, data: { status: 'CANCELLED', cancelledById: req.user.id, cancelReason: `${r.name} is unavailable: ${reason}` } });
    return { blackout: await tx.officeResourceBlackout.create({ data: { resourceId: r.id, startsAt, endsAt, reason, createdById: req.user.id } }), cancelled: hit };
  });
  for (const h of cancelled) {
    await notify({ userId: h.userId, type: 'MEETING', title: `${r.name} is unavailable: your booking is cancelled`, message: `${h.number}, ${fmt(h.startsAt)}: ${reason}. Please book another time or resource.`, link: LINK(h.id), email: true, severity: 'ACTION_REQUIRED' }).catch(() => null);
  }
  return { blackout, cancelled: cancelled.length };
}

export async function removeBlackout(req, id, blackoutId) {
  const r = await loadResource(req.user, id);
  if (!(await manages(req.user, r))) throw ApiError.forbidden('You cannot change this resource.');
  const b = await prisma.officeResourceBlackout.findFirst({ where: { id: String(blackoutId), resourceId: r.id } });
  if (!b) throw ApiError.notFound('Not found');
  await prisma.officeResourceBlackout.delete({ where: { id: b.id } });
  return { ok: true };
}

/* ── Availability ─────────────────────────────────────────────────────── */

/** Is this a time the resource can be booked at all (opening days and hours, length)? Pure. */
export function slotProblem(r, start, end, now = new Date()) {
  if (!(start < end)) return 'The end must be after the start.';
  if (start < new Date(now.getTime() - 5 * 60000)) return 'That time has passed.';
  if (end - start > (r.maxHours || 8) * 3600000) return `At most ${r.maxHours || 8} hours at a time for ${r.name}.`;
  const a = zonedDay(start, OFFICE_TZ);
  const b = zonedDay(new Date(end.getTime() - 1), OFFICE_TZ);
  const days = Array.isArray(r.openDays) ? r.openDays : [1, 2, 3, 4, 5];
  if (r.kind === 'VEHICLE' || (r.maxHours || 8) > 24) {
    if (!days.includes(a.weekday)) return `${r.name} cannot be collected on that day.`;
    return null;
  }
  if (a.date !== b.date) return 'A booking must start and end on the same day.';
  if (!days.includes(a.weekday)) return `${r.name} cannot be booked on that day.`;
  const endTime = zonedDay(end, OFFICE_TZ).time === '00:00' ? '24:00' : zonedDay(end, OFFICE_TZ).time;
  if (a.time < r.openFrom || endTime > r.openTo) return `${r.name} can be booked from ${r.openFrom} to ${r.openTo}.`;
  return null;
}

/** Fleet's view of a pool vehicle in that window (status now, open trips): a reason it is not free, or null. */
export async function vehicleProblem(vehicleId, start, end, now = new Date(), db = prisma) {
  if (!vehicleId) return null;
  const v = await db.vehicle.findUnique({ where: { id: vehicleId }, select: { status: true, registrationNumber: true } });
  if (!v) return 'This vehicle is no longer in the fleet.';
  if (['RETIRED', 'OUT_OF_SERVICE'].includes(v.status)) return `${v.registrationNumber} is ${v.status.toLowerCase().replace(/_/g, ' ')} in Fleet.`;
  if (v.status !== 'AVAILABLE' && start < new Date(now.getTime() + 48 * 3600000)) return `${v.registrationNumber} is ${v.status.toLowerCase().replace(/_/g, ' ')} in Fleet right now.`;
  const trip = await db.trip.findFirst({
    where: {
      vehicleId, status: { notIn: TRIP_FREE },
      AND: [
        { OR: [{ expectedDeparture: null }, { expectedDeparture: { lt: end } }] },
        { OR: [{ expectedArrival: null }, { expectedArrival: { gt: start } }] },
      ],
    },
    select: { id: true },
  });
  if (trip) return `${v.registrationNumber} is on a Fleet trip at that time.`;
  return null;
}

async function lock(tx, resourceId) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`office-resource:${resourceId}`}))`;
}

/** What holds the resource between from and to: bookings and unavailable periods. */
async function busy(db, resourceId, from, to, ignoreIds = []) {
  const [bookings, blackouts] = await Promise.all([
    db.officeReservation.findMany({ where: { resourceId, status: { in: HOLDING }, startsAt: { lt: to }, endsAt: { gt: from }, ...(ignoreIds.length ? { id: { notIn: ignoreIds } } : {}) }, select: { id: true, number: true, title: true, startsAt: true, endsAt: true, status: true, userId: true } }),
    db.officeResourceBlackout.findMany({ where: { resourceId, startsAt: { lt: to }, endsAt: { gt: from } }, select: { id: true, startsAt: true, endsAt: true, reason: true } }),
  ]);
  return { bookings, blackouts };
}

/** A day (or range) of the resource: opening hours and what is taken. */
export async function availability(user, id, { date, days = 1 } = {}) {
  const r = await loadResource(user, id);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : zonedDay(new Date()).date;
  const n = Math.min(14, Math.max(1, Number(days) || 1));
  const from = zonedInstant(day, '00:00');
  const to = new Date(from.getTime() + n * 86400000);
  const { bookings, blackouts } = await busy(prisma, r.id, from, to);
  const people = await peopleById(bookings.map((b) => b.userId));
  const vehicle = r.vehicleId ? await vehicleProblem(r.vehicleId, from, to) : null;
  const manager = await manages(user, r);
  return {
    resource: { id: r.id, name: r.name, kind: r.kind, openFrom: r.openFrom, openTo: r.openTo, openDays: r.openDays, maxHours: r.maxHours, capacity: r.capacity },
    date: day, days: n, vehicle,
    taken: [
      ...bookings.map((b) => ({ kind: 'BOOKING', start: b.startsAt, end: b.endsAt, status: b.status, title: b.userId === user.id || manager ? b.title : 'Booked', by: people.get(b.userId)?.name || null, mine: b.userId === user.id })),
      ...blackouts.map((b) => ({ kind: 'UNAVAILABLE', start: b.startsAt, end: b.endsAt, title: b.reason })),
    ].sort((a, b) => new Date(a.start) - new Date(b.start)),
  };
}

/* ── Reservations ─────────────────────────────────────────────────────── */

async function loadReservation(user, id) {
  const b = await prisma.officeReservation.findUnique({ where: { id: String(id) }, include: { resource: true } });
  if (!b || !(await canAccessCompany(user, b.companyId))) throw ApiError.notFound('That booking was not found.');
  const mine = b.userId === user.id;
  const approver = await approves(user, b.resource);
  if (!mine && !approver && !(await manages(user, b.resource))) throw ApiError.notFound('That booking was not found.');
  return { b, mine, approver };
}

async function shapeReservations(rows, user) {
  const people = await peopleById(rows.flatMap((b) => [b.userId, b.decidedById, b.cancelledById, b.resource?.adminId]));
  const now = new Date();
  return Promise.all(rows.map(async (b) => {
    const approver = b.resource ? await approves(user, b.resource) : false;
    return {
      ...b, by: people.get(b.userId) || null, decidedBy: people.get(b.decidedById) || null, cancelledBy: people.get(b.cancelledById) || null,
      resource: b.resource ? { id: b.resource.id, name: b.resource.name, kind: b.resource.kind, location: b.resource.location, admin: people.get(b.resource.adminId) || null, vehicleId: b.resource.vehicleId } : null,
      can: {
        cancel: HOLDING.includes(b.status) && b.endsAt > now && (b.userId === user.id || approver),
        reschedule: HOLDING.includes(b.status) && b.startsAt > now && b.userId === user.id,
        decide: b.status === 'PENDING' && approver,
      },
    };
  }));
}

export async function reserve(req, body = {}) {
  const user = req.user;
  const r = await loadResource(user, body.resourceId);
  if (!r.active) throw bad(`${r.name} cannot be booked right now.`);
  const title = text(body.title, 200, 'What it is for', true);
  const notes = text(body.notes, 1000, 'The notes') || null;
  const attendees = body.attendees === undefined || body.attendees === '' || body.attendees == null ? null : Math.trunc(Number(body.attendees));
  if (attendees != null && (!Number.isFinite(attendees) || attendees < 1)) throw bad('The number of people must be a number.');
  if (attendees != null && r.capacity && attendees > r.capacity) throw bad(`${r.name} holds ${r.capacity} people.`);
  const start = when(body.startsAt, 'when it starts');
  const end = when(body.endsAt, 'when it ends');
  const repeat = body.repeat && body.repeat !== 'NONE' ? String(body.repeat) : null;
  if (repeat && !REPEATS.includes(repeat)) throw bad('Choose how often it repeats.');
  const slots = series(start, end, repeat, body.count);
  for (const s of slots) {
    const p = slotProblem(r, s.start, s.end);
    if (p) throw bad(slots.length > 1 ? `${fmt(s.start)}: ${p}` : p);
  }
  let meetingId = null;
  if (body.meetingId) {
    const m = await prisma.officeMeeting.findFirst({ where: { id: String(body.meetingId), organizerId: user.id }, select: { id: true } });
    if (!m) throw bad('You can only book for a meeting you organise.');
    meetingId = m.id;
  }
  const selfApproved = r.needsApproval ? await approves(user, r) : true;
  const status = r.needsApproval && !selfApproved ? 'PENDING' : 'CONFIRMED';
  const seriesId = slots.length > 1 ? `S${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}` : null;
  for (const s of slots) {
    const v = await vehicleProblem(r.vehicleId, s.start, s.end);
    if (v) throw bad(slots.length > 1 ? `${fmt(s.start)}: ${v}` : v);
  }
  const created = await prisma.$transaction(async (tx) => {
    await lock(tx, r.id);
    const out = [];
    for (const s of slots) {
      const { bookings, blackouts } = await busy(tx, r.id, s.start, s.end);
      if (blackouts.length) throw bad(`${r.name} is unavailable ${fmt(s.start)}: ${blackouts[0].reason}.`);
      if (bookings.length) throw bad(`${r.name} is already booked ${fmt(bookings[0].startsAt)} – ${fmt(bookings[0].endsAt)}. Choose another time.`);
      out.push(await tx.officeReservation.create({ data: {
        companyId: r.companyId, number: await nextNumber(tx, 'officeReservation', r.companyId, 'RES'), resourceId: r.id, userId: user.id,
        title, notes, attendees, startsAt: s.start, endsAt: s.end, status, seriesId, meetingId,
        ...(status === 'CONFIRMED' && r.needsApproval ? { decidedById: user.id, decidedAt: new Date() } : {}),
      } }));
    }
    return out;
  }, { timeout: 20000 });
  if (status === 'PENDING') {
    const to = r.adminId ? [r.adminId] : (await prisma.user.findMany({ where: { isActive: true, role: { in: RESOURCE_ADMINS.filter((x) => x !== 'SUPER_ADMIN') }, OR: [{ companyId: r.companyId }, { companies: { some: { id: r.companyId } } }] }, select: { id: true }, take: 10 })).map((u) => u.id);
    for (const id of to) {
      await notifyWithDelegates('RESOURCES', { userId: id, type: 'MEETING', title: `Booking to approve: ${r.name}`, message: `${personName(user)} asks for ${r.name}, ${fmt(start)}${created.length > 1 ? ` (and ${created.length - 1} more)` : ''}: ${title}.`, link: LINK(created[0].id), email: true, severity: 'ACTION_REQUIRED' });
    }
  }
  return { reservations: await shapeReservations(created.map((c) => ({ ...c, resource: r })), user), status };
}

export async function reschedule(req, id, body = {}) {
  const { b, mine } = await loadReservation(req.user, id);
  if (!mine) throw ApiError.forbidden('Only the person who booked can move it.');
  if (!HOLDING.includes(b.status) || b.startsAt <= new Date()) throw bad('This booking can no longer be moved.');
  const start = when(body.startsAt, 'when it starts');
  const end = when(body.endsAt, 'when it ends');
  const p = slotProblem(b.resource, start, end);
  if (p) throw bad(p);
  const v = await vehicleProblem(b.resource.vehicleId, start, end);
  if (v) throw bad(v);
  const approver = await approves(req.user, b.resource);
  const status = b.resource.needsApproval && !approver ? 'PENDING' : 'CONFIRMED';
  const updated = await prisma.$transaction(async (tx) => {
    await lock(tx, b.resourceId);
    const { bookings, blackouts } = await busy(tx, b.resourceId, start, end, [b.id]);
    if (blackouts.length) throw bad(`${b.resource.name} is unavailable then: ${blackouts[0].reason}.`);
    if (bookings.length) throw bad(`${b.resource.name} is already booked ${fmt(bookings[0].startsAt)} – ${fmt(bookings[0].endsAt)}.`);
    return tx.officeReservation.update({ where: { id: b.id }, data: { startsAt: start, endsAt: end, status, reminderSentAt: null, ...(status === 'PENDING' ? { decidedById: null, decidedAt: null, decisionNote: null } : {}) } });
  });
  if (status === 'PENDING' && b.resource.adminId) {
    await notifyWithDelegates('RESOURCES', { userId: b.resource.adminId, type: 'MEETING', title: `Moved booking to approve: ${b.resource.name}`, message: `${personName(req.user)} moved ${b.number} to ${fmt(start)}.`, link: LINK(b.id), email: true, severity: 'ACTION_REQUIRED' });
  }
  return (await shapeReservations([{ ...updated, resource: b.resource }], req.user))[0];
}

export async function cancel(req, id, { reason, wholeSeries } = {}) {
  const { b, mine, approver } = await loadReservation(req.user, id);
  if (!mine && !approver) throw ApiError.forbidden('You cannot cancel this booking.');
  if (!HOLDING.includes(b.status) || b.endsAt <= new Date()) throw bad('This booking can no longer be cancelled.');
  const why = text(reason, 300, 'The reason') || null;
  if (!mine && !why) throw bad('Say why you cancel someone else\'s booking.');
  const where = wholeSeries && b.seriesId ? { seriesId: b.seriesId, status: { in: HOLDING }, startsAt: { gte: b.startsAt } } : { id: b.id };
  const { count } = await prisma.officeReservation.updateMany({ where, data: { status: 'CANCELLED', cancelledById: req.user.id, cancelReason: why } });
  if (!mine) await notify({ userId: b.userId, type: 'MEETING', title: `Your booking of ${b.resource.name} was cancelled`, message: `${b.number}, ${fmt(b.startsAt)}: ${why}`, link: LINK(b.id), email: true }).catch(() => null);
  return { cancelled: count };
}

export async function decide(req, id, { approve, note, wholeSeries } = {}) {
  const { b, approver } = await loadReservation(req.user, id);
  if (!approver) throw ApiError.forbidden('Only the resource\'s administrator (or who acts for them) can approve bookings.');
  if (b.status !== 'PENDING') throw bad('This booking has already been decided.');
  const why = text(note, 500, 'The note') || null;
  if (!approve && !why) throw bad('Say why you turn it down.');
  const forId = b.resource.adminId && b.resource.adminId !== req.user.id ? b.resource.adminId : null;
  const where = wholeSeries && b.seriesId ? { seriesId: b.seriesId, status: 'PENDING' } : { id: b.id };
  const { count } = await prisma.officeReservation.updateMany({ where, data: { status: approve ? 'CONFIRMED' : 'REJECTED', decidedById: req.user.id, decidedForId: forId, decidedAt: new Date(), decisionNote: why } });
  await notify({
    userId: b.userId, type: 'MEETING', link: LINK(b.id), email: true,
    title: approve ? `Booked: ${b.resource.name}` : `Not booked: ${b.resource.name}`,
    message: `${b.number}, ${fmt(b.startsAt)}${count > 1 ? ` (and ${count - 1} more)` : ''}${why ? `: ${why}` : '.'}`,
  }).catch(() => null);
  return { decided: count, forUserId: forId };
}

/** box: upcoming | past | approve | resource (with resourceId: everything booked on it, for its managers). */
export async function listReservations(user, { box = 'upcoming', resourceId, from, to } = {}) {
  const now = new Date();
  let where;
  if (box === 'approve') {
    const acting = await actingFor(user.id, 'RESOURCES', now);
    const admin = isResourceAdmin(user);
    const ids = await accessibleCompanyIds(user);
    where = { status: 'PENDING', endsAt: { gt: now }, resource: { OR: [{ adminId: { in: [user.id, ...acting] } }, ...(admin ? [{ adminId: null, ...(ids === 'ALL' ? {} : { companyId: { in: ids } }) }] : [])] } };
  } else if (box === 'resource') {
    const r = await loadResource(user, resourceId);
    if (!(await manages(user, r)) && !(await approves(user, r))) throw ApiError.forbidden('You do not manage this resource.');
    const start = from ? new Date(from) : new Date(now.getTime() - 7 * 86400000);
    const end = to ? new Date(to) : new Date(now.getTime() + 60 * 86400000);
    where = { resourceId: r.id, startsAt: { lt: end }, endsAt: { gt: start } };
  } else if (box === 'past') {
    where = { userId: user.id, OR: [{ endsAt: { lte: now } }, { status: { in: ['CANCELLED', 'REJECTED'] } }] };
  } else {
    where = { userId: user.id, status: { in: HOLDING }, endsAt: { gt: now } };
  }
  const rows = await prisma.officeReservation.findMany({ where, include: { resource: true }, orderBy: { startsAt: box === 'past' ? 'desc' : 'asc' }, take: 200 });
  return { rows: await shapeReservations(rows, user) };
}

export async function getReservation(user, id) {
  const { b } = await loadReservation(user, id);
  return (await shapeReservations([b], user))[0];
}

/** For My Calendar: the user's held bookings in the window. */
export function reservationsBetween(userId, start, end) {
  return prisma.officeReservation.findMany({ where: { userId, status: { in: HOLDING }, startsAt: { lt: end }, endsAt: { gt: start } }, include: { resource: { select: { name: true, location: true, kind: true } } }, orderBy: { startsAt: 'asc' } });
}

/** Reminders an hour before; requests not decided before they start are closed. */
export async function runReservationJobs(now = new Date()) {
  const soon = await prisma.officeReservation.findMany({ where: { status: 'CONFIRMED', reminderSentAt: null, startsAt: { gt: now, lte: new Date(now.getTime() + 60 * 60000) } }, include: { resource: { select: { name: true, location: true } } }, take: 300 });
  for (const b of soon) {
    const claimed = await prisma.officeReservation.updateMany({ where: { id: b.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!claimed.count) continue;
    await notify({ userId: b.userId, type: 'MEETING', title: `Soon: ${b.resource.name}`, message: `${b.title}, ${fmt(b.startsAt)}${b.resource.location ? ` at ${b.resource.location}` : ''}.`, link: LINK(b.id) }).catch(() => null);
  }
  const stale = await prisma.officeReservation.findMany({ where: { status: 'PENDING', startsAt: { lte: now } }, include: { resource: { select: { name: true } } }, take: 300 });
  for (const b of stale) {
    const done = await prisma.officeReservation.updateMany({ where: { id: b.id, status: 'PENDING' }, data: { status: 'REJECTED', decidedAt: now, decisionNote: 'Not approved before it started.' } });
    if (done.count) await notify({ userId: b.userId, type: 'MEETING', title: `Not booked: ${b.resource.name}`, message: `${b.number} was not approved before it started.`, link: LINK(b.id) }).catch(() => null);
  }
  return { reminded: soon.length, expired: stale.length };
}

