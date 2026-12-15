import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { roleHasPermission } from '../../config/permissions.js';
import { companyScopeWhere } from '../../utils/companyScope.js';
import * as svc from '../../services/attendance/overtime.service.js';

const ok = (res, data) => res.json({ success: true, data });
const has = (req, key) => roleHasPermission(req.user.role, key) || (req.user.hrPermissions || []).includes(key);
const scope = (req) => companyScopeWhere(req.user, 'companyId', req.actingCompanyId || req.query.companyId, { includeShared: false });
const canEnterForOthers = (req) => has(req, 'attendance.team.manage') || has(req, 'attendance.hr.manage');

async function scopedRequest(req) {
  const ot = await prisma.overtimeRequest.findFirst({
    where: { id: req.params.id, ...await scope(req) }, include: { employee: { select: { userId: true } } },
  });
  if (!ot) throw ApiError.notFound('Overtime not found.');
  return ot;
}

function checkStage(req, stage) {
  if (!['MANAGER', 'HR'].includes(stage)) throw ApiError.badRequest('Invalid overtime approval stage.');
  if (stage === 'HR' && !has(req, 'attendance.hr.manage')) throw ApiError.forbidden('HR attendance access is required for this stage.');
}

async function selfEmployee(req) {
  const e = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null, ...await scope(req) } });
  if (!e) throw ApiError.badRequest('Your user is not linked to an employee record.');
  return e;
}
const otInclude = { employee: { select: { firstName: true, lastName: true, employeeNo: true, userId: true } }, approvals: { orderBy: { sequence: 'asc' } } };

export const mine = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  ok(res, await prisma.overtimeRequest.findMany({ where: { employeeId: emp.id }, include: otInclude, orderBy: { createdAt: 'desc' } }));
});

export const create = asyncHandler(async (req, res) => {
  const emp = req.body.employeeId
    ? await prisma.employee.findFirst({ where: { id: req.body.employeeId, deletedAt: null, ...await scope(req) } })
    : await selfEmployee(req);
  if (!emp) throw ApiError.notFound('Employee not found');
  if (emp.userId !== req.user.id && !canEnterForOthers(req)) throw ApiError.forbidden('Attendance management access is required to request overtime for another employee.');
  const body = has(req, 'attendance.overtime.approve') && emp.userId !== req.user.id
    ? req.body : { ...req.body, hourlyRate: undefined, multiplier: undefined };
  let ot = await svc.createOvertime(emp.companyId, emp.id, body, req.user.id);
  if (req.body.submit) ot = await svc.submitOvertime(ot.id);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'OvertimeRequest', entityId: ot.id, metadata: { hours: req.body.hours } });
  ok(res, ot);
});

export const submit = asyncHandler(async (req, res) => {
  const request = await scopedRequest(req);
  if (request.employee.userId !== req.user.id && !canEnterForOthers(req)) throw ApiError.forbidden('This overtime belongs to another employee.');
  const ot = await svc.submitOvertime(request.id);
  await logActivity({ userId: req.user.id, action: 'SUBMIT', entity: 'OvertimeRequest', entityId: request.id });
  ok(res, ot);
});

export const queue = asyncHandler(async (req, res) => {
  const stage = String(req.query.stage || 'MANAGER').toUpperCase();
  checkStage(req, stage);
  const status = stage === 'HR' ? 'PENDING_HR' : 'PENDING_MANAGER';
  ok(res, await prisma.overtimeRequest.findMany({ where: { status, ...await scope(req) }, include: otInclude, orderBy: { submittedAt: 'asc' } }));
});

export const decide = asyncHandler(async (req, res) => {
  const { stage, decision, comment, hourlyRate } = req.body;
  checkStage(req, stage);
  const ot = await scopedRequest(req);
  const result = await svc.decideOvertime(ot.id, stage, req.user.id, decision, comment, hourlyRate);
  await logActivity({ userId: req.user.id, action: `OVERTIME_${decision}`, entity: 'OvertimeRequest', entityId: req.params.id, metadata: { stage } });
  if (ot?.employee?.userId) await notify({ userId: ot.employee.userId, type: 'OVERTIME', title: `Overtime ${result.status}`, message: `Your overtime request is ${result.status}.`, link: '/attendance/overtime' });
  ok(res, result);
});

export const list = asyncHandler(async (req, res) => ok(res, await prisma.overtimeRequest.findMany({ where: { ...await scope(req), ...(req.query.status ? { status: req.query.status } : {}) }, include: otInclude, orderBy: { createdAt: 'desc' }, take: 500 })));
