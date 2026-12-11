import multer from 'multer';
import ExcelJS from 'exceljs';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { buildListWorkbook, firstCompanyName, sendWorkbook } from '../../utils/exporter.js';
import { computeAndUpsert, startOfDay, resolveShift } from '../../services/attendance/attendance.service.js';
import { roleHasPermission } from '../../config/permissions.js';
import * as corr from '../../services/attendance/correction.service.js';
import {
  GUARDED_PUNCHES, ClockRefused, checkSelfie, checkLocation, checkLiveness, companyLocations, locationNetworks, networkLocation, normalizeIp,
} from '../../services/attendance/clockGuard.service.js';
import { storePrivateFile, readPrivateFile } from '../../services/storage.service.js';
import { syncAttendanceToPayroll, buildTimesheet } from '../../services/attendance/payrollSync.service.js';

export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
export const selfieUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024, files: 1 } });
const ok = (res, data, meta) => res.json({ success: true, data, ...(meta ? { meta } : {}) });
const num = (v) => (v == null ? 0 : Number(v));
const companyOf = (req, fallback) => req.actingCompanyId || req.body?.companyId || req.query?.companyId || fallback;
async function selfEmployee(req) {
  const e = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null } });
  if (!e) throw ApiError.badRequest('Your user is not linked to an employee record.');
  return e;
}
const recInclude = {
  employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true, departmentId: true } },
  shift: { select: { name: true, code: true } }, device: { select: { name: true } }, location: { select: { name: true } },
};

/* ── Self-service ─────────────────────────────────────── */
export const myRecords = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const where = { companyId: emp.companyId, employeeId: emp.id };
  if (req.query.from || req.query.to) where.workDate = { ...(req.query.from ? { gte: startOfDay(req.query.from) } : {}), ...(req.query.to ? { lte: startOfDay(req.query.to) } : {}) };
  ok(res, await prisma.attendanceRecord.findMany({ where, include: recInclude, orderBy: { workDate: 'desc' }, take: 200 }));
});

export const myTimesheet = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  ok(res, await prisma.timesheet.findMany({ where: { companyId: emp.companyId, employeeId: emp.id }, include: { entries: { orderBy: { workDate: 'asc' } } }, orderBy: { periodStart: 'desc' } }));
});

/* ── My month: working days, export and my correction requests ── */
const EAT_MS = 3 * 3600000;
const eatTime = (t) => (t ? new Date(new Date(t).getTime() + EAT_MS).toISOString().slice(11, 16) : '');
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "2026-12" (or this month in East Africa) → its first and last day. */
export function monthRange(month, now = new Date()) {
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') ? month : new Date(now.getTime() + EAT_MS).toISOString().slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  return { month: m, from: new Date(Date.UTC(y, mo - 1, 1)), to: new Date(Date.UTC(y, mo, 0)) };
}

/** Working days in a month: days on the working weekdays (Mon=1..Sun=7) that are not public holidays. */
export function workingDaysInMonth(month, workingWeekdays = [1, 2, 3, 4, 5], holidays = []) {
  const { from, to } = monthRange(month);
  let count = 0;
  for (let d = new Date(from); d <= to; d = new Date(d.getTime() + 86400000)) {
    const wd = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
    if (!workingWeekdays.includes(wd)) continue;
    const holiday = holidays.some((h) => {
      const hd = new Date(h.date);
      return h.isRecurring
        ? hd.getUTCMonth() === d.getUTCMonth() && hd.getUTCDate() === d.getUTCDate()
        : startOfDay(hd).getTime() === d.getTime();
    });
    if (!holiday) count += 1;
  }
  return count;
}

// GET /attendance/mine/summary?month=YYYY-MM
export const mySummary = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const { month, from } = monthRange(req.query.month);
  const assignment = await resolveShift(emp.companyId, emp.id, from);
  let weekdays = assignment?.schedule?.workDays?.length ? assignment.schedule.workDays.filter((d) => d.isWorking).map((d) => d.weekday) : null;
  if (!weekdays) {
    const cal = await prisma.workCalendar.findFirst({ where: { OR: [{ companyId: emp.companyId }, { companyId: null }], isActive: true }, orderBy: { isDefault: 'desc' } });
    weekdays = cal?.workingDays?.length ? cal.workingDays : [1, 2, 3, 4, 5];
  }
  const holidays = await prisma.holiday.findMany({ where: { isActive: true, OR: [{ companyId: emp.companyId }, { companyId: null }] }, select: { date: true, isRecurring: true } });
  ok(res, { month, workingDays: workingDaysInMonth(month, weekdays, holidays) });
});

// GET /attendance/mine/export?month=YYYY-MM
export const myExport = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const { month, from, to } = monthRange(req.query.month);
  const rows = await prisma.attendanceRecord.findMany({ where: { companyId: emp.companyId, employeeId: emp.id, workDate: { gte: from, lte: to } }, orderBy: { workDate: 'asc' } });
  const wb = await buildListWorkbook({
    title: `My attendance ${month}`, subtitle: `${emp.firstName} ${emp.lastName}`.trim(), companyName: await firstCompanyName(),
    columns: ['Date', 'Day', 'Clock in', 'Break out', 'Break in', 'Clock out', 'Worked (h)', 'Overtime (h)', 'Status'],
    rows: rows.map((r) => [
      new Date(r.workDate).toISOString().slice(0, 10), WEEKDAY_NAMES[new Date(r.workDate).getUTCDay()],
      eatTime(r.clockIn), eatTime(r.breakStart), eatTime(r.breakEnd), eatTime(r.clockOut),
      num(r.workedHours), num(r.overtimeHours) + num(r.weekendOvertimeHours) + num(r.holidayOvertimeHours), r.status,
    ]),
  });
  await sendWorkbook(res, wb, `my-attendance-${month}.xlsx`);
});

// GET /attendance/corrections/mine
export const myCorrections = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  ok(res, await prisma.attendanceCorrectionRequest.findMany({
    where: { employeeId: emp.id },
    include: { record: { select: { workDate: true } }, approvals: { orderBy: { sequence: 'asc' } } },
    orderBy: { createdAt: 'desc' }, take: 100,
  }));
});

/**
 * Web / mobile check-in or check-out — records a punch then recomputes the day.
 * Clock in and clock out need a live selfie (multipart field "selfie") and a GPS
 * position inside an attendance location HR has set up; otherwise nothing is
 * recorded and the attempt is logged for HR.
 */
export const punch = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const { type, deviceId } = req.body;
  const source = ['WEB', 'MOBILE'].includes(req.body.source) ? req.body.source : 'WEB';
  if (!['CLOCK_IN', 'CLOCK_OUT', 'BREAK_START', 'BREAK_END'].includes(type)) throw ApiError.badRequest('Invalid punch type');
  const now = new Date();
  // A person clocks in for today only; the date is the server's, never the client's.
  const workDate = startOfDay(now);

  let guard = null;
  let selfieKey = null;
  if (GUARDED_PUNCHES.includes(type)) {
    try {
      const ext = checkSelfie(req.file);
      guard = await checkLocation(emp.companyId, req.body, { ip: req.ip });
      guard.liveness = checkLiveness(req.body.liveness);
      const stored = await storePrivateFile({ bucket: 'hr-document', buffer: req.file.buffer, originalName: `selfie-${emp.id}-${type.toLowerCase()}.${ext}`, mimeType: req.file.mimetype || `image/${ext === 'jpg' ? 'jpeg' : ext}` });
      selfieKey = stored.key;
    } catch (e) {
      if (!(e instanceof ClockRefused)) throw e;
      await logActivity({ userId: req.user.id, action: 'ATTENDANCE_PUNCH_REFUSED', entity: 'Employee', entityId: emp.id, metadata: { type, source, code: e.code, ...e.details } });
      throw new ApiError(e.code === 'OUTSIDE_LOCATION' || e.code === 'NO_LOCATIONS' ? 403 : 400, e.message, { code: e.code, ...e.details });
    }
  } else {
    const open = await prisma.attendanceRecord.findFirst({ where: { companyId: emp.companyId, employeeId: emp.id, workDate }, select: { clockIn: true, clockOut: true } });
    if (!open?.clockIn || open.clockOut) throw ApiError.badRequest('Clock in before taking a break.');
  }

  const gpsLat = guard ? guard.lat : null;
  const gpsLng = guard ? guard.lng : null;
  const locationId = guard?.location.id || null;
  await prisma.attendancePunch.create({
    data: {
      companyId: emp.companyId, employeeId: emp.id, workDate, type, timestamp: now, source, deviceId: deviceId || null, locationId, gpsLat, gpsLng,
      raw: guard ? {
        selfieKey, distanceMeters: guard.distance, accuracy: guard.accuracy, locationName: guard.location.name,
        faceScore: req.body.faceScore != null ? Number(req.body.faceScore) : null,
        method: guard.method, liveness: guard.liveness, ...(guard.method === 'NETWORK' ? { ip: normalizeIp(req.ip) } : {}),
      } : undefined,
    },
  });
  const { record, computed } = await computeAndUpsert(emp.companyId, emp.id, workDate, { source, gpsLat: gpsLat ?? undefined, gpsLng: gpsLng ?? undefined, deviceId, locationId: locationId ?? undefined }, req.user.id);
  await logActivity({ userId: req.user.id, action: `ATTENDANCE_${type}`, entity: 'AttendanceRecord', entityId: record.id, metadata: guard ? { location: guard.location.name, distance: guard.distance } : undefined });
  ok(res, { record, computed, location: guard ? { id: guard.location.id, name: guard.location.name, distance: guard.distance, method: guard.method } : null });
});

// GET /attendance/locations/mine — where I may clock in and out.
export const myLocations = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const all = await companyLocations(emp.companyId);
  // `network` says whether this connection is one of the office networks, so a computer without GPS can still clock in there.
  const onNetwork = networkLocation(all, await locationNetworks(), normalizeIp(req.ip));
  res.json({
    success: true,
    data: all.filter((l) => l.gpsLat != null && l.gpsLng != null),
    network: onNetwork ? { locationId: onNetwork.id, locationName: onNetwork.name } : null,
  });
});

// GET /attendance/network/mine — this connection's address, for HR to register an office network.
export const myNetwork = asyncHandler(async (req, res) => {
  ok(res, { ip: normalizeIp(req.ip) || null });
});

/* ── Punches and selfies (supervisors / HR) ───────────── */
// GET /attendance/:id/punches — the punches behind one day, with where and whether a selfie was taken.
export const recordPunches = asyncHandler(async (req, res) => {
  const record = await prisma.attendanceRecord.findUnique({ where: { id: req.params.id }, select: { companyId: true, employeeId: true, workDate: true } });
  if (!record || (companyOf(req) && record.companyId !== companyOf(req))) throw ApiError.notFound('Attendance record not found');
  const punches = await prisma.attendancePunch.findMany({ where: { employeeId: record.employeeId, workDate: record.workDate }, orderBy: { timestamp: 'asc' } });
  ok(res, punches.map(({ raw, ...p }) => ({
    ...p, hasSelfie: !!raw?.selfieKey, distanceMeters: raw?.distanceMeters ?? null, accuracy: raw?.accuracy ?? null, locationName: raw?.locationName ?? null,
    method: raw?.method ?? null, livenessPassed: raw?.liveness?.passed === true,
  })));
});

// GET /attendance/punches/:id/selfie
export const punchSelfie = asyncHandler(async (req, res) => {
  const p = await prisma.attendancePunch.findUnique({ where: { id: req.params.id } });
  if (!p || !p.raw?.selfieKey || (companyOf(req) && p.companyId !== companyOf(req))) throw ApiError.notFound('Selfie not found');
  const buf = await readPrivateFile(p.raw.selfieKey);
  if (!buf) throw ApiError.notFound('Selfie not found');
  const ext = String(p.raw.selfieKey).split('.').pop().toLowerCase();
  res.setHeader('Content-Type', ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buf);
});

/* ── Team / HR / supervisor entry ─────────────────────── */
export const dayView = asyncHandler(async (req, res) => {
  const date = startOfDay(req.query.date || new Date());
  const where = { workDate: date, ...(companyOf(req) ? { companyId: companyOf(req) } : {}) };
  if (req.query.departmentId) where.employee = { departmentId: req.query.departmentId };
  ok(res, await prisma.attendanceRecord.findMany({ where, include: recInclude, orderBy: { employee: { lastName: 'asc' } } }));
});

/** Supervisor/HR manual or corrected entry (compute from provided clock times). */
export const entry = asyncHandler(async (req, res) => {
  const { employeeId, workDate, clockIn, clockOut, breakStart, breakEnd, status, remarks, source = 'SUPERVISOR' } = req.body;
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw ApiError.notFound('Employee not found');
  const { record, computed } = await computeAndUpsert(emp.companyId, employeeId, workDate, {
    clockIn: clockIn ? new Date(clockIn) : null, clockOut: clockOut ? new Date(clockOut) : null,
    breakStart: breakStart ? new Date(breakStart) : null, breakEnd: breakEnd ? new Date(breakEnd) : null,
    dayTypeOverride: ['HOLIDAY', 'WEEKEND', 'OFF_DAY'].includes(status) ? status : undefined, remarks, source,
  }, req.user.id);
  await logActivity({ userId: req.user.id, action: 'ATTENDANCE_ENTRY', entity: 'AttendanceRecord', entityId: record.id, metadata: { employeeId, workDate } });
  ok(res, { record, computed });
});

export const recompute = asyncHandler(async (req, res) => {
  const r = await prisma.attendanceRecord.findUnique({ where: { id: req.params.id } });
  if (!r) throw ApiError.notFound('Record not found');
  const { record, computed } = await computeAndUpsert(r.companyId, r.employeeId, r.workDate, { source: r.source }, req.user.id);
  ok(res, { record, computed });
});

/* ── Corrections ──────────────────────────────────────── */
const canManageAttendance = (user) => ['attendance.team.manage', 'attendance.hr.manage']
  .some((k) => roleHasPermission(user.role, k) || (user.hrPermissions || []).includes(k));

export const createCorrection = asyncHandler(async (req, res) => {
  if (!String(req.body?.reason || '').trim()) throw ApiError.badRequest('Give a reason for the correction.');
  const record = await prisma.attendanceRecord.findUnique({ where: { id: req.params.id }, select: { employeeId: true } });
  if (!record) throw ApiError.notFound('Attendance record not found');
  // Staff correct their own days; supervisors and HR may raise one for anyone.
  if (!canManageAttendance(req.user)) {
    const emp = await selfEmployee(req);
    if (emp.id !== record.employeeId) throw ApiError.forbidden('You can only ask to correct your own attendance.');
  }
  const c = await corr.createCorrection(req.params.id, req.user.id, req.body);
  await logActivity({ userId: req.user.id, action: 'ATTENDANCE_CORRECTION_REQUEST', entity: 'AttendanceCorrectionRequest', entityId: c.id });
  ok(res, c);
});
export const correctionQueue = asyncHandler(async (req, res) => {
  const stage = (req.query.stage || 'SUPERVISOR').toUpperCase();
  const status = stage === 'HR' ? 'PENDING_HR' : 'PENDING_SUPERVISOR';
  ok(res, await prisma.attendanceCorrectionRequest.findMany({ where: { status, ...(companyOf(req) ? { companyId: companyOf(req) } : {}) }, include: { record: true, employee: { select: { firstName: true, lastName: true } }, approvals: true }, orderBy: { createdAt: 'asc' } }));
});
export const decideCorrection = asyncHandler(async (req, res) => {
  const { stage, decision, comment } = req.body;
  const result = await corr.decideCorrection(req.params.id, stage, req.user.id, decision, comment);
  await logActivity({ userId: req.user.id, action: `ATTENDANCE_CORRECTION_${decision}`, entity: 'AttendanceCorrectionRequest', entityId: req.params.id, metadata: { stage } });
  ok(res, result);
});
export const correctionAudit = asyncHandler(async (req, res) => {
  const c = await prisma.attendanceCorrectionRequest.findUnique({ where: { id: req.params.id }, include: { approvals: { orderBy: { sequence: 'asc' } } } });
  if (!c) throw ApiError.notFound('Correction not found');
  ok(res, { original: { clockIn: c.originalClockIn, clockOut: c.originalClockOut, status: c.originalStatus }, requested: { clockIn: c.requestedClockIn, clockOut: c.requestedClockOut, status: c.requestedStatus }, reason: c.reason, approvals: c.approvals });
});

/* ── Exceptions ───────────────────────────────────────── */
export const exceptions = asyncHandler(async (req, res) => {
  const where = { resolved: req.query.resolved === 'true', ...(companyOf(req) ? { companyId: companyOf(req) } : {}) };
  ok(res, await prisma.attendanceException.findMany({ where, orderBy: { workDate: 'desc' }, take: 500 }));
});
export const resolveException = asyncHandler(async (req, res) => {
  ok(res, await prisma.attendanceException.update({ where: { id: req.params.id }, data: { resolved: true, resolvedById: req.user.id, resolvedAt: new Date() } }));
});

/* ── Timesheets ───────────────────────────────────────── */
export const buildMyTimesheet = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const ts = await buildTimesheet(emp.companyId, emp.id, req.body.periodStart, req.body.periodEnd, req.user.id);
  ok(res, ts);
});
export const submitTimesheet = asyncHandler(async (req, res) => ok(res, await prisma.timesheet.update({ where: { id: req.params.id }, data: { status: 'SUBMITTED', submittedAt: new Date() } })));
export const approveTimesheet = asyncHandler(async (req, res) => ok(res, await prisma.timesheet.update({ where: { id: req.params.id }, data: { status: 'APPROVED', approvedById: req.user.id, approvedAt: new Date() } })));

/* ── Import (CSV / XLSX) ──────────────────────────────── */
export const importFile = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No file uploaded');
  const companyId = companyOf(req);
  if (!companyId) throw ApiError.badRequest('An acting company is required for import');
  const wb = new ExcelJS.Workbook();
  const isCsv = /\.csv$/i.test(req.file.originalname);
  if (isCsv) { const { Readable } = await import('stream'); await wb.csv.read(Readable.from(req.file.buffer.toString('utf8'))); }
  else await wb.xlsx.load(req.file.buffer);
  const ws = wb.worksheets[0];
  const rows = []; const errors = [];
  ws.eachRow((row, n) => {
    if (n === 1) return; // header: employeeNo, workDate, clockIn, clockOut
    const [employeeNo, workDate, clockIn, clockOut] = [row.getCell(1).value, row.getCell(2).value, row.getCell(3).value, row.getCell(4).value];
    if (!employeeNo || !workDate) { errors.push({ row: n, error: 'Missing employeeNo or workDate' }); return; }
    rows.push({ employeeNo: String(employeeNo).trim(), workDate, clockIn, clockOut });
  });
  const imp = await prisma.attendanceImport.create({ data: { companyId, fileName: req.file.originalname, format: isCsv ? 'CSV' : 'XLSX', rowCount: rows.length, status: 'PENDING', uploadedById: req.user.id } });
  let imported = 0;
  for (const r of rows) {
    // eslint-disable-next-line no-await-in-loop
    const emp = await prisma.employee.findFirst({ where: { companyId, employeeNo: r.employeeNo } });
    if (!emp) { errors.push({ employeeNo: r.employeeNo, error: 'Employee not found' }); continue; }
    const d = startOfDay(new Date(r.workDate));
    const mk = (t) => (t ? new Date(`${d.toISOString().slice(0, 10)}T${String(t).slice(11, 19) || String(t)}`) : null);
    // eslint-disable-next-line no-await-in-loop
    await computeAndUpsert(companyId, emp.id, d, { clockIn: r.clockIn ? new Date(r.clockIn) : mk(r.clockIn), clockOut: r.clockOut ? new Date(r.clockOut) : mk(r.clockOut), source: 'IMPORT' }, req.user.id).catch((e) => errors.push({ employeeNo: r.employeeNo, error: e.message }));
    imported += 1;
  }
  const updated = await prisma.attendanceImport.update({ where: { id: imp.id }, data: { importedCount: imported, errorCount: errors.length, status: errors.length ? (imported ? 'PARTIAL' : 'FAILED') : 'PROCESSED', errors } });
  await logActivity({ userId: req.user.id, action: 'ATTENDANCE_IMPORT', entity: 'AttendanceImport', entityId: imp.id, metadata: { imported, errors: errors.length } });
  ok(res, updated);
});

/* ── Payroll sync ─────────────────────────────────────── */
export const payrollSync = asyncHandler(async (req, res) => {
  const companyId = companyOf(req);
  if (!companyId) throw ApiError.badRequest('An acting company is required');
  const result = await syncAttendanceToPayroll(companyId, req.body.period, { markApproved: !!req.body.approve });
  await logActivity({ userId: req.user.id, action: 'ATTENDANCE_PAYROLL_SYNC', entity: 'PayrollAttendanceInput', entityId: companyId, metadata: result });
  ok(res, result);
});

/* ── Reports & export ─────────────────────────────────── */
const scope = (req, extra = {}) => ({ ...(companyOf(req) ? { companyId: companyOf(req) } : {}), ...extra });
const dateRange = (req) => (req.query.from || req.query.to ? { workDate: { ...(req.query.from ? { gte: startOfDay(req.query.from) } : {}), ...(req.query.to ? { lte: startOfDay(req.query.to) } : {}) } } : {});
export const reports = {
  daily: asyncHandler(async (req, res) => ok(res, await prisma.attendanceRecord.findMany({ where: scope(req, { workDate: startOfDay(req.query.date || new Date()) }), include: recInclude, orderBy: { employee: { lastName: 'asc' } } }))),
  monthly: asyncHandler(async (req, res) => ok(res, await prisma.attendanceRecord.findMany({ where: scope(req, dateRange(req)), include: recInclude, orderBy: [{ employeeId: 'asc' }, { workDate: 'asc' }], take: 2000 }))),
  late: asyncHandler(async (req, res) => ok(res, await prisma.attendanceRecord.findMany({ where: scope(req, { ...dateRange(req), lateMinutes: { gt: 0 } }), include: recInclude, orderBy: { lateMinutes: 'desc' }, take: 500 }))),
  absenteeism: asyncHandler(async (req, res) => ok(res, await prisma.attendanceRecord.findMany({ where: scope(req, { ...dateRange(req), status: 'ABSENT' }), include: recInclude, orderBy: { workDate: 'desc' }, take: 500 }))),
  overtime: asyncHandler(async (req, res) => ok(res, await prisma.attendanceRecord.findMany({ where: scope(req, { ...dateRange(req), OR: [{ overtimeHours: { gt: 0 } }, { weekendOvertimeHours: { gt: 0 } }, { holidayOvertimeHours: { gt: 0 } }] }), include: recInclude, orderBy: { workDate: 'desc' }, take: 500 }))),
  missingPunches: asyncHandler(async (req, res) => ok(res, await prisma.attendanceException.findMany({ where: scope(req, { type: 'MISSING_PUNCH', resolved: false }), orderBy: { workDate: 'desc' }, take: 500 }))),
  byDepartment: asyncHandler(async (req, res) => {
    const rows = await prisma.attendanceRecord.findMany({ where: scope(req, dateRange(req)), include: { employee: { select: { department: { select: { name: true } } } } } });
    const map = {};
    for (const r of rows) { const k = r.employee?.department?.name || 'Unassigned'; map[k] = map[k] || { department: k, present: 0, absent: 0, late: 0, overtimeHours: 0 }; if (['PRESENT', 'LATE', 'EARLY_DEPARTURE'].includes(r.status)) map[k].present += 1; if (r.status === 'ABSENT') map[k].absent += 1; if (r.lateMinutes > 0) map[k].late += 1; map[k].overtimeHours += num(r.overtimeHours) + num(r.weekendOvertimeHours) + num(r.holidayOvertimeHours); }
    ok(res, Object.values(map));
  }),
  byCompany: asyncHandler(async (req, res) => {
    const rows = await prisma.attendanceRecord.groupBy({ by: ['companyId', 'status'], where: dateRange(req), _count: { _all: true } });
    ok(res, rows.map((r) => ({ companyId: r.companyId, status: r.status, count: r._count._all })));
  }),
  summary: asyncHandler(async (req, res) => {
    const where = scope(req, { workDate: startOfDay(req.query.date || new Date()) });
    const [byStatus, exCount, otAgg] = await Promise.all([
      prisma.attendanceRecord.groupBy({ by: ['status'], where, _count: { _all: true } }),
      prisma.attendanceException.count({ where: scope(req, { resolved: false }) }),
      prisma.attendanceRecord.aggregate({ where, _sum: { overtimeHours: true, weekendOvertimeHours: true, holidayOvertimeHours: true } }),
    ]);
    ok(res, { byStatus: byStatus.map((s) => ({ status: s.status, count: s._count._all })), openExceptions: exCount, overtimeHours: num(otAgg._sum.overtimeHours) + num(otAgg._sum.weekendOvertimeHours) + num(otAgg._sum.holidayOvertimeHours) });
  }),
};

export const exportMonthly = asyncHandler(async (req, res) => {
  const rows = await prisma.attendanceRecord.findMany({ where: scope(req, dateRange(req)), include: recInclude, orderBy: [{ employeeId: 'asc' }, { workDate: 'asc' }], take: 5000 });
  const wb = await buildListWorkbook({
    title: 'Attendance', companyName: await firstCompanyName(),
    columns: ['Date', 'Employee', 'Status', 'Clock in', 'Clock out', 'Worked', 'Late (min)', 'Overtime', 'Night'],
    rows: rows.map((r) => [new Date(r.workDate).toISOString().slice(0, 10), `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim(), r.status, r.clockIn ? new Date(r.clockIn).toISOString().slice(11, 16) : '', r.clockOut ? new Date(r.clockOut).toISOString().slice(11, 16) : '', num(r.workedHours), r.lateMinutes, num(r.overtimeHours) + num(r.weekendOvertimeHours) + num(r.holidayOvertimeHours), num(r.nightHours)]),
  });
  await sendWorkbook(res, wb, 'attendance.xlsx');
});
