import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import * as svc from '../../services/attendance/overtime.service.js';

const ok = (res, data) => res.json({ success: true, data });
const companyOf = (req, fb) => req.actingCompanyId || req.body?.companyId || req.query?.companyId || fb;
async function selfEmployee(req) {
  const e = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null } });
  if (!e) throw ApiError.badRequest('Your user is not linked to an employee record.');
  return e;
}
const otInclude = { employee: { select: { firstName: true, lastName: true, employeeNo: true, userId: true } }, approvals: { orderBy: { sequence: 'asc' } } };

export const mine = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  ok(res, await prisma.overtimeRequest.findMany({ where: { employeeId: emp.id }, include: otInclude, orderBy: { createdAt: 'desc' } }));
});

export const create = asyncHandler(async (req, res) => {
  const emp = req.body.employeeId ? await prisma.employee.findUnique({ where: { id: req.body.employeeId } }) : await selfEmployee(req);
  if (!emp) throw ApiError.notFound('Employee not found');
  const ot = await svc.createOvertime(emp.companyId, emp.id, req.body, req.user.id);
  if (req.body.submit) await svc.submitOvertime(ot.id);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'OvertimeRequest', entityId: ot.id, metadata: { hours: req.body.hours } });
  ok(res, ot);
});

export const submit = asyncHandler(async (req, res) => { const ot = await svc.submitOvertime(req.params.id); await logActivity({ userId: req.user.id, action: 'SUBMIT', entity: 'OvertimeRequest', entityId: req.params.id }); ok(res, ot); });

export const queue = asyncHandler(async (req, res) => {
  const stage = (req.query.stage || 'MANAGER').toUpperCase();
  const status = stage === 'HR' ? 'PENDING_HR' : 'PENDING_MANAGER';
  ok(res, await prisma.overtimeRequest.findMany({ where: { status, ...(companyOf(req) ? { companyId: companyOf(req) } : {}) }, include: otInclude, orderBy: { submittedAt: 'asc' } }));
});

export const decide = asyncHandler(async (req, res) => {
  const { stage, decision, comment } = req.body;
  const result = await svc.decideOvertime(req.params.id, stage, req.user.id, decision, comment);
  await logActivity({ userId: req.user.id, action: `OVERTIME_${decision}`, entity: 'OvertimeRequest', entityId: req.params.id, metadata: { stage } });
  const ot = await prisma.overtimeRequest.findUnique({ where: { id: req.params.id }, include: { employee: { select: { userId: true } } } });
  if (ot?.employee?.userId) await notify({ userId: ot.employee.userId, type: 'OVERTIME', title: `Overtime ${result.status}`, message: `Your overtime request is ${result.status}.`, link: '/attendance/overtime' });
  ok(res, result);
});

export const list = asyncHandler(async (req, res) => ok(res, await prisma.overtimeRequest.findMany({ where: { ...(companyOf(req) ? { companyId: companyOf(req) } : {}), ...(req.query.status ? { status: req.query.status } : {}) }, include: otInclude, orderBy: { createdAt: 'desc' }, take: 500 })));
