import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { locationNetworks, saveLocationNetworks, parseNetwork } from '../../services/attendance/clockGuard.service.js';

const ok = (res, data) => res.json({ success: true, data });
const companyOf = (req, fb) => req.actingCompanyId || req.body?.companyId || req.query?.companyId || fb;
const scoped = (req) => ({ OR: [{ companyId: companyOf(req) }, { companyId: null }] });

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const int = (v, min, max, label) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < min || n > max) throw ApiError.badRequest(`${label} must be between ${min} and ${max}.`);
  return n;
};
const time = (v, label) => { if (!HHMM.test(String(v || ''))) throw ApiError.badRequest(`${label} must be a time like 08:00.`); return String(v); };

/** Working hours (a shift): the fields HR may set, checked. */
export function shiftData(body, { partial = false } = {}) {
  const out = {};
  const has = (k) => body[k] !== undefined;
  if (!partial || has('name')) { if (!String(body.name || '').trim()) throw ApiError.badRequest('Give the working hours a name, e.g. Day shift.'); out.name = String(body.name).trim().slice(0, 80); }
  if (!partial || has('code')) out.code = String(body.code || body.name || '').trim().toUpperCase().replace(/\s+/g, '-').slice(0, 20);
  if (!partial || has('startTime')) out.startTime = time(body.startTime, 'Start time');
  if (!partial || has('endTime')) out.endTime = time(body.endTime, 'End time');
  if (has('breakMinutes') || !partial) out.breakMinutes = int(body.breakMinutes ?? 60, 0, 240, 'Break minutes');
  if (has('graceInMinutes') || !partial) out.graceInMinutes = int(body.graceInMinutes ?? 10, 0, 120, 'Late allowance');
  if (has('graceOutMinutes') || !partial) out.graceOutMinutes = int(body.graceOutMinutes ?? 10, 0, 120, 'Early leave allowance');
  if (has('isNight')) out.isNight = !!body.isNight;
  if (has('isActive')) out.isActive = !!body.isActive;
  if (out.startTime && out.endTime) out.crossesMidnight = has('crossesMidnight') ? !!body.crossesMidnight : out.endTime <= out.startTime;
  else if (has('crossesMidnight')) out.crossesMidnight = !!body.crossesMidnight;
  return out;
}

/** A work week (schedule): its name and days, checked. */
export function scheduleData(body, { partial = false } = {}) {
  const out = {};
  const has = (k) => body[k] !== undefined;
  if (!partial || has('name')) { if (!String(body.name || '').trim()) throw ApiError.badRequest('Give the work week a name, e.g. Monday to Friday.'); out.name = String(body.name).trim().slice(0, 80); }
  if (has('type')) { if (!['FIXED', 'FLEXIBLE', 'ROTATING', 'WEEKEND'].includes(body.type)) throw ApiError.badRequest('Unknown schedule type.'); out.type = body.type; }
  if (has('workType')) { if (!['OFFICE', 'WORKSHOP', 'DRIVER', 'FIELD'].includes(body.workType)) throw ApiError.badRequest('Unknown work type.'); out.workType = body.workType; }
  if (has('dailyHours')) out.dailyHours = int(body.dailyHours, 1, 24, 'Daily hours');
  if (has('breakMinutes')) out.breakMinutes = int(body.breakMinutes, 0, 240, 'Break minutes');
  if (has('isActive')) out.isActive = !!body.isActive;
  let workDays;
  if (body.workDays !== undefined) {
    if (!Array.isArray(body.workDays)) throw ApiError.badRequest('Choose the working days.');
    const seen = new Set();
    workDays = body.workDays.map((w) => {
      const weekday = int(w.weekday, 1, 7, 'Weekday');
      if (seen.has(weekday)) throw ApiError.badRequest('Each day can appear only once.');
      seen.add(weekday);
      const isWorking = w.isWorking !== false;
      return {
        weekday, isWorking,
        startTime: isWorking && w.startTime ? time(w.startTime, 'Start time') : null,
        endTime: isWorking && w.endTime ? time(w.endTime, 'End time') : null,
        breakMinutes: isWorking ? int(w.breakMinutes ?? 0, 0, 240, 'Break minutes') : 0,
        shiftId: w.shiftId || null,
      };
    });
    if (!workDays.some((w) => w.isWorking)) throw ApiError.badRequest('Pick at least one working day.');
    out.weeklyHours = workDays.filter((w) => w.isWorking).length * Number(out.dailyHours ?? body.dailyHours ?? 8);
  }
  return { data: out, workDays };
}

/* ── Work schedules + work days ───────────────────────── */
export const schedules = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.workSchedule.findMany({ where: scoped(req), include: { workDays: { orderBy: { weekday: 'asc' } } }, orderBy: { name: 'asc' } }))),
  create: asyncHandler(async (req, res) => {
    const { data, workDays = [] } = scheduleData(req.body);
    const s = await prisma.workSchedule.create({ data: { ...data, companyId: companyOf(req, req.body.companyId ?? null), createdById: req.user.id, workDays: { create: workDays } }, include: { workDays: true } });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'WorkSchedule', entityId: s.id });
    ok(res, s);
  }),
  update: asyncHandler(async (req, res) => {
    const { data, workDays } = scheduleData(req.body, { partial: true });
    if (workDays) { await prisma.workDay.deleteMany({ where: { scheduleId: req.params.id } }); await prisma.workDay.createMany({ data: workDays.map((w) => ({ ...w, scheduleId: req.params.id })) }); }
    const s = await prisma.workSchedule.update({ where: { id: req.params.id }, data, include: { workDays: { orderBy: { weekday: 'asc' } } } });
    await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'WorkSchedule', entityId: s.id });
    ok(res, s);
  }),
};

/* ── Shifts ───────────────────────────────────────────── */
export const shifts = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.shift.findMany({ where: scoped(req), orderBy: { startTime: 'asc' } }))),
  create: asyncHandler(async (req, res) => {
    const s = await prisma.shift.create({ data: { ...shiftData(req.body), companyId: companyOf(req, req.body.companyId ?? null) } });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Shift', entityId: s.id, metadata: { name: s.name } });
    ok(res, s);
  }),
  update: asyncHandler(async (req, res) => ok(res, await prisma.shift.update({ where: { id: req.params.id }, data: shiftData(req.body, { partial: true }) }))),
};

/* ── Shift assignments (supports rotating) ────────────── */
export const assignments = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.shiftAssignment.findMany({ where: { ...(companyOf(req) ? { companyId: companyOf(req) } : {}), ...(req.query.employeeId ? { employeeId: req.query.employeeId } : {}) }, include: { shift: true, schedule: { select: { id: true, name: true } }, employee: { select: { firstName: true, lastName: true, employeeNo: true } } }, orderBy: [{ isActive: 'desc' }, { startDate: 'desc' }] }))),
  create: asyncHandler(async (req, res) => {
    const emp = await prisma.employee.findUnique({ where: { id: req.body.employeeId } });
    if (!emp) throw ApiError.notFound('Employee not found');
    if (!req.body.shiftId || !(await prisma.shift.findUnique({ where: { id: req.body.shiftId } }))) throw ApiError.badRequest('Choose the working hours.');
    if (!req.body.startDate || Number.isNaN(new Date(req.body.startDate).getTime())) throw ApiError.badRequest('Choose the date it starts.');
    if (req.body.endDate && new Date(req.body.endDate) < new Date(req.body.startDate)) throw ApiError.badRequest('The end date is before the start date.');
    const a = await prisma.shiftAssignment.create({ data: { companyId: emp.companyId, employeeId: emp.id, shiftId: req.body.shiftId, scheduleId: req.body.scheduleId || null, startDate: new Date(req.body.startDate), endDate: req.body.endDate ? new Date(req.body.endDate) : null, rotationIndex: req.body.rotationIndex ?? null, createdById: req.user.id } });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'ShiftAssignment', entityId: a.id });
    ok(res, a);
  }),
  remove: asyncHandler(async (req, res) => ok(res, await prisma.shiftAssignment.update({ where: { id: req.params.id }, data: { isActive: false, endDate: new Date() } }))),
};

/* ── Devices + locations ──────────────────────────────── */
export const devices = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.attendanceDevice.findMany({ where: { ...(companyOf(req) ? { companyId: companyOf(req) } : {}) }, include: { location: { select: { name: true } } }, orderBy: { name: 'asc' } }))),
  create: asyncHandler(async (req, res) => ok(res, await prisma.attendanceDevice.create({ data: { ...req.body, companyId: companyOf(req, req.body.companyId) } }))),
  update: asyncHandler(async (req, res) => ok(res, await prisma.attendanceDevice.update({ where: { id: req.params.id }, data: req.body }))),
};
/** The fields HR may set on an attendance location, checked. */
export function locationData(body, { partial = false } = {}) {
  const out = {};
  const has = (k) => body[k] !== undefined;
  if (!partial || has('name')) { if (!String(body.name || '').trim()) throw ApiError.badRequest('Give the location a name.'); out.name = String(body.name).trim().slice(0, 120); }
  if (!partial || has('code')) out.code = String(body.code || body.name || '').trim().toUpperCase().replace(/\s+/g, '-').slice(0, 30);
  if (has('address')) out.address = body.address ? String(body.address).slice(0, 300) : null;
  if (!partial || has('gpsLat') || has('gpsLng')) {
    const lat = Number(body.gpsLat); const lng = Number(body.gpsLng);
    if (body.gpsLat === '' || body.gpsLat == null || body.gpsLng === '' || body.gpsLng == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw ApiError.badRequest('Give the latitude and longitude of the location.');
    }
    out.gpsLat = lat; out.gpsLng = lng;
  }
  if (!partial || has('radiusMeters')) {
    const r = Math.round(Number(body.radiusMeters ?? 200));
    if (!Number.isFinite(r) || r < 20 || r > 5000) throw ApiError.badRequest('The radius must be between 20 m and 5,000 m.');
    out.radiusMeters = r;
  }
  if (has('isActive')) out.isActive = !!body.isActive;
  return out;
}
/** Office networks sent with a location, checked before anything is saved (undefined = leave as they are). */
function networksFrom(body) {
  if (body.networks === undefined) return undefined;
  const list = (Array.isArray(body.networks) ? body.networks : String(body.networks || '').split(/[\s,]+/)).map((x) => String(x).trim()).filter(Boolean);
  try { list.forEach(parseNetwork); } catch (e) { throw ApiError.badRequest(e.message); }
  if (list.length > 10) throw ApiError.badRequest('A location can have at most 10 networks.');
  return list;
}

export const locations = {
  list: asyncHandler(async (req, res) => {
    const [rows, networks] = await Promise.all([
      prisma.attendanceLocation.findMany({ where: scoped(req), orderBy: { name: 'asc' } }),
      locationNetworks(),
    ]);
    ok(res, rows.map((l) => ({ ...l, networks: networks[l.id] || [] })));
  }),
  create: asyncHandler(async (req, res) => {
    const nets = networksFrom(req.body);
    const l = await prisma.attendanceLocation.create({ data: { ...locationData(req.body), companyId: companyOf(req, req.body.companyId ?? null) } });
    const saved = nets ? await saveLocationNetworks(l.id, nets) : [];
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'AttendanceLocation', entityId: l.id, metadata: saved.length ? { networks: saved } : undefined });
    ok(res, { ...l, networks: saved });
  }),
  update: asyncHandler(async (req, res) => {
    const nets = networksFrom(req.body);
    const existing = await prisma.attendanceLocation.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
    if (!existing || (companyOf(req) && existing.companyId && existing.companyId !== companyOf(req))) throw ApiError.notFound('Location not found');
    const l = await prisma.attendanceLocation.update({ where: { id: req.params.id }, data: locationData(req.body, { partial: true }) });
    const saved = nets !== undefined ? await saveLocationNetworks(l.id, nets) : (await locationNetworks())[l.id] || [];
    await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'AttendanceLocation', entityId: l.id, metadata: nets !== undefined ? { networks: saved } : undefined });
    ok(res, { ...l, networks: saved });
  }),
};

/* ── Policies ─────────────────────────────────────────── */
export const policies = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.attendancePolicy.findMany({ where: scoped(req), orderBy: { createdAt: 'desc' } }))),
  create: asyncHandler(async (req, res) => {
    const p = await prisma.attendancePolicy.create({ data: { ...req.body, companyId: companyOf(req, req.body.companyId ?? null), createdById: req.user.id } });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'AttendancePolicy', entityId: p.id });
    ok(res, p);
  }),
  update: asyncHandler(async (req, res) => ok(res, await prisma.attendancePolicy.update({ where: { id: req.params.id }, data: req.body }))),
};
