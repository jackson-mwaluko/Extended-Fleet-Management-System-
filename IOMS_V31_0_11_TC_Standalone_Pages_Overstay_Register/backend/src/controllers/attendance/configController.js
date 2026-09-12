import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';

const ok = (res, data) => res.json({ success: true, data });
const companyOf = (req, fb) => req.actingCompanyId || req.body?.companyId || req.query?.companyId || fb;
const scoped = (req) => ({ OR: [{ companyId: companyOf(req) }, { companyId: null }] });

/* ── Work schedules + work days ───────────────────────── */
export const schedules = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.workSchedule.findMany({ where: scoped(req), include: { workDays: { orderBy: { weekday: 'asc' } } }, orderBy: { name: 'asc' } }))),
  create: asyncHandler(async (req, res) => {
    const { workDays = [], ...rest } = req.body;
    const s = await prisma.workSchedule.create({ data: { ...rest, companyId: companyOf(req, rest.companyId ?? null), createdById: req.user.id, workDays: { create: workDays.map((w) => ({ weekday: w.weekday, isWorking: w.isWorking !== false, startTime: w.startTime || null, endTime: w.endTime || null, breakMinutes: w.breakMinutes || 0, shiftId: w.shiftId || null })) } }, include: { workDays: true } });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'WorkSchedule', entityId: s.id });
    ok(res, s);
  }),
  update: asyncHandler(async (req, res) => {
    const { workDays, ...rest } = req.body;
    if (workDays) { await prisma.workDay.deleteMany({ where: { scheduleId: req.params.id } }); await prisma.workDay.createMany({ data: workDays.map((w) => ({ scheduleId: req.params.id, weekday: w.weekday, isWorking: w.isWorking !== false, startTime: w.startTime || null, endTime: w.endTime || null, breakMinutes: w.breakMinutes || 0, shiftId: w.shiftId || null })) }); }
    ok(res, await prisma.workSchedule.update({ where: { id: req.params.id }, data: rest, include: { workDays: true } }));
  }),
};

/* ── Shifts ───────────────────────────────────────────── */
export const shifts = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.shift.findMany({ where: scoped(req), orderBy: { startTime: 'asc' } }))),
  create: asyncHandler(async (req, res) => {
    const s = await prisma.shift.create({ data: { ...req.body, companyId: companyOf(req, req.body.companyId ?? null) } });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Shift', entityId: s.id, metadata: { name: s.name } });
    ok(res, s);
  }),
  update: asyncHandler(async (req, res) => ok(res, await prisma.shift.update({ where: { id: req.params.id }, data: req.body }))),
};

/* ── Shift assignments (supports rotating) ────────────── */
export const assignments = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.shiftAssignment.findMany({ where: { ...(companyOf(req) ? { companyId: companyOf(req) } : {}), ...(req.query.employeeId ? { employeeId: req.query.employeeId } : {}) }, include: { shift: true, employee: { select: { firstName: true, lastName: true, employeeNo: true } } }, orderBy: { startDate: 'desc' } }))),
  create: asyncHandler(async (req, res) => {
    const emp = await prisma.employee.findUnique({ where: { id: req.body.employeeId } });
    if (!emp) throw ApiError.notFound('Employee not found');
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
export const locations = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.attendanceLocation.findMany({ where: scoped(req), orderBy: { name: 'asc' } }))),
  create: asyncHandler(async (req, res) => ok(res, await prisma.attendanceLocation.create({ data: { ...req.body, companyId: companyOf(req, req.body.companyId ?? null) } }))),
  update: asyncHandler(async (req, res) => ok(res, await prisma.attendanceLocation.update({ where: { id: req.params.id }, data: req.body }))),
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
