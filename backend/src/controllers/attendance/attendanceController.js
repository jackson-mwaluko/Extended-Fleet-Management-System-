import multer from 'multer';
import ExcelJS from 'exceljs';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { buildListWorkbook, firstCompanyName, sendWorkbook } from '../../utils/exporter.js';
import { computeAndUpsert, startOfDay } from '../../services/attendance/attendance.service.js';
import * as corr from '../../services/attendance/correction.service.js';
import { syncAttendanceToPayroll, buildTimesheet } from '../../services/attendance/payrollSync.service.js';

export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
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

/** Web / mobile check-in or check-out — records a punch then recomputes the day. */
export const punch = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const { type, source = 'WEB', gpsLat, gpsLng, deviceId, locationId } = req.body;
  if (!['CLOCK_IN', 'CLOCK_OUT', 'BREAK_START', 'BREAK_END'].includes(type)) throw ApiError.badRequest('Invalid punch type');
  const now = new Date();
  const workDate = startOfDay(req.body.workDate || now);
  await prisma.attendancePunch.create({ data: { companyId: emp.companyId, employeeId: emp.id, workDate, type, timestamp: now, source, deviceId: deviceId || null, locationId: locationId || null, gpsLat: gpsLat ?? null, gpsLng: gpsLng ?? null } });
  const { record, computed } = await computeAndUpsert(emp.companyId, emp.id, workDate, { source, gpsLat, gpsLng, deviceId, locationId }, req.user.id);
  await logActivity({ userId: req.user.id, action: `ATTENDANCE_${type}`, entity: 'AttendanceRecord', entityId: record.id });
  ok(res, { record, computed });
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
export const createCorrection = asyncHandler(async (req, res) => {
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
