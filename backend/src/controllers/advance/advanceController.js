import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { buildListWorkbook, firstCompanyName, sendWorkbook } from '../../utils/exporter.js';
import * as svc from '../../services/advance/advance.service.js';
import * as privacy from '../../services/advance/salaryPrivacy.service.js';
import { ADVANCE_STAGE_PERMISSION, canDecideAdvanceStage, teamWhere } from '../../services/leaveApprover.service.js';
import { roleHasPermission } from '../../config/permissions.js';
import { treasuryOn } from '../../services/treasury/access.js';

const ok = (res, data, meta) => res.json({ success: true, data, ...(meta ? { meta } : {}) });
const num = (v) => (v == null ? 0 : Number(v));

async function selfEmployee(req) {
  const e = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null } });
  if (!e) throw ApiError.badRequest('Your user is not linked to an employee record.');
  return e;
}
const companyOf = (req, fallback) => req.actingCompanyId || req.body?.companyId || req.query?.companyId || fallback;

const requestInclude = {
  employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true, departmentId: true, userId: true, companyId: true } },
  approvals: { orderBy: { sequence: 'asc' } },
  disbursement: true,
  recoveries: { orderBy: { createdAt: 'desc' } },
  documents: true,
};

/* ── Policy configuration ─────────────────────────────── */
export const policy = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.salaryAdvancePolicy.findMany({ where: { OR: [{ companyId: companyOf(req) }, { companyId: null }] }, orderBy: { effectiveFrom: 'desc' } }))),
  get: asyncHandler(async (req, res) => { const p = await prisma.salaryAdvancePolicy.findUnique({ where: { id: req.params.id } }); if (!p) throw ApiError.notFound('Policy not found'); ok(res, p); }),
  create: asyncHandler(async (req, res) => {
    const p = await prisma.salaryAdvancePolicy.create({ data: { ...req.body, companyId: companyOf(req, req.body.companyId ?? null), createdById: req.user.id } });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'SalaryAdvancePolicy', entityId: p.id, metadata: { name: p.name } });
    ok(res, p);
  }),
  update: asyncHandler(async (req, res) => {
    const p = await prisma.salaryAdvancePolicy.update({ where: { id: req.params.id }, data: req.body });
    await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'SalaryAdvancePolicy', entityId: p.id });
    ok(res, p);
  }),
};

/* ── Self-service ─────────────────────────────────────── */
export const preview = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const result = await svc.previewAdvance(emp.companyId, emp.id, req.body);
  ok(res, privacy.maskPreview(result, privacy.isRevealed(req)));
});

export const myRequests = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const rows = await prisma.salaryAdvanceRequest.findMany({ where: { employeeId: emp.id }, include: requestInclude, orderBy: { createdAt: 'desc' } });
  const revealed = privacy.isRevealed(req);
  ok(res, rows.map((r) => privacy.maskRequest(r, revealed)));
});

/* ── Salary privacy: PIN or app password ──────────────── */
export const privacyStatus = asyncHandler(async (req, res) => {
  ok(res, { hasPin: await privacy.hasPin(req.user.id), revealed: privacy.isRevealed(req), revealMinutes: privacy.REVEAL_MINUTES });
});

export const revealSalary = asyncHandler(async (req, res) => {
  const { pin, password } = req.body || {};
  const out = await privacy.reveal(req.user.id, { pin, password });
  await logActivity({ userId: req.user.id, action: 'SALARY_REVEAL', entity: 'User', entityId: req.user.id, metadata: { method: pin ? 'PIN' : 'PASSWORD' } });
  ok(res, out);
});

export const setSalaryPin = asyncHandler(async (req, res) => {
  await privacy.setPin(req.user.id, req.body || {});
  await logActivity({ userId: req.user.id, action: 'SALARY_PIN_SET', entity: 'User', entityId: req.user.id });
  ok(res, { hasPin: true });
});

export const removeSalaryPin = asyncHandler(async (req, res) => {
  await privacy.removePin(req.user.id, req.body || {});
  await logActivity({ userId: req.user.id, action: 'SALARY_PIN_REMOVED', entity: 'User', entityId: req.user.id });
  ok(res, { hasPin: false });
});

/* ── HR: a percentage of salary per employee ──────────── */
export const employeeLimits = {
  list: asyncHandler(async (req, res) => {
    const map = await privacy.allEmployeeLimits();
    const ids = Object.keys(map);
    const company = companyOf(req);
    const people = ids.length ? await prisma.employee.findMany({
      where: { id: { in: ids }, deletedAt: null, ...(company ? { companyId: company } : {}) },
      select: { id: true, employeeNo: true, firstName: true, lastName: true, department: { select: { name: true } } },
    }) : [];
    ok(res, people.map((e) => ({ employeeId: e.id, employeeNo: e.employeeNo, name: `${e.firstName || ''} ${e.lastName || ''}`.trim(), department: e.department?.name || null, ...map[e.id] }))
      .sort((a, b) => a.name.localeCompare(b.name)));
  }),
  save: asyncHandler(async (req, res) => {
    const company = companyOf(req);
    const emp = await prisma.employee.findFirst({ where: { id: req.params.employeeId, deletedAt: null, ...(company ? { companyId: company } : {}) }, select: { id: true } });
    if (!emp) throw ApiError.notFound('Employee not found');
    const limit = await privacy.saveEmployeeLimit(emp.id, { percent: req.body?.percent, note: req.body?.note }, req.user.id);
    await logActivity({ userId: req.user.id, action: limit ? 'ADVANCE_LIMIT_SET' : 'ADVANCE_LIMIT_REMOVED', entity: 'Employee', entityId: emp.id, metadata: limit ? { percent: limit.percent } : {} });
    ok(res, limit);
  }),
  remove: asyncHandler(async (req, res) => {
    await privacy.saveEmployeeLimit(req.params.employeeId, { percent: null }, req.user.id);
    await logActivity({ userId: req.user.id, action: 'ADVANCE_LIMIT_REMOVED', entity: 'Employee', entityId: req.params.employeeId });
    ok(res, null);
  }),
};

export const getRequest = asyncHandler(async (req, res) => {
  const r = await prisma.salaryAdvanceRequest.findUnique({ where: { id: req.params.id }, include: requestInclude });
  if (!r) throw ApiError.notFound('Request not found');
  // Pay details: the employee, the reviewers and Treasury, or the employee's own manager.
  const mine = r.employee?.userId === req.user.id;
  const reviewer = [...Object.values(ADVANCE_STAGE_PERMISSION), 'advance.disburse'].some((p) => roleHasPermission(req.user.role, p));
  if (!mine && !reviewer && !(await canDecideAdvanceStage(req.user, 'MANAGER', r.employee))) throw ApiError.notFound('Request not found');
  ok(res, r);
});

export const createRequest = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const r = await svc.createRequest(emp.companyId, emp.id, req.body, req.user.id);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'SalaryAdvanceRequest', entityId: r.id, metadata: { amount: req.body.amount } });
  ok(res, r);
});

export const submitRequest = asyncHandler(async (req, res) => {
  const r = await svc.submitRequest(req.params.id, req.user.id);
  await logActivity({ userId: req.user.id, action: 'SUBMIT', entity: 'SalaryAdvanceRequest', entityId: r.id });
  // Notify the first approver group is handled by queue polling; notify applicant's manager if resolvable is out of scope here.
  ok(res, r);
});

// Still waiting on someone: the applicant can withdraw it.
export const SELF_CANCELLABLE = ['DRAFT', 'SUBMITTED', 'RETURNED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINANCE', 'PENDING_FINAL_APPROVAL'];

export const cancelRequest = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  const found = await prisma.salaryAdvanceRequest.findUnique({ where: { id: req.params.id }, select: { id: true, employeeId: true, status: true } });
  if (!found || found.employeeId !== emp.id) throw ApiError.notFound('Request not found');
  if (!SELF_CANCELLABLE.includes(found.status)) throw ApiError.badRequest('This request can no longer be cancelled.');
  const r = await prisma.salaryAdvanceRequest.update({ where: { id: found.id }, data: { status: 'CANCELLED' } });
  await logActivity({ userId: req.user.id, action: 'CANCEL', entity: 'SalaryAdvanceRequest', entityId: r.id });
  ok(res, r);
});

export const addDocument = asyncHandler(async (req, res) => {
  const d = await prisma.salaryAdvanceDocument.create({ data: { requestId: req.params.id, name: req.body.name, url: req.body.url, docType: req.body.docType, uploadedById: req.user.id } });
  ok(res, d);
});

/* ── Approver queues + decisions ──────────────────────── */
const STAGE_STATUS = { MANAGER: 'PENDING_MANAGER', HR: 'PENDING_HR', FINANCE: 'PENDING_FINANCE', FINAL: 'PENDING_FINAL_APPROVAL' };

export const queue = asyncHandler(async (req, res) => {
  const stage = (req.query.stage || 'MANAGER').toUpperCase();
  const status = STAGE_STATUS[stage];
  if (!status) throw ApiError.badRequest('Unknown stage');
  const where = { status, ...(companyOf(req) ? { companyId: companyOf(req) } : {}) };
  // A stage's queue is for its approvers: the role's permission, or (Manager step) the employee's line manager.
  if (!roleHasPermission(req.user.role, ADVANCE_STAGE_PERMISSION[stage])) {
    if (stage !== 'MANAGER') return ok(res, []);
    where.employee = teamWhere(req.user.id);
  }
  where.NOT = { employee: { userId: req.user.id } };
  ok(res, await prisma.salaryAdvanceRequest.findMany({ where, include: requestInclude, orderBy: { submittedAt: 'asc' } }));
});

export const decide = asyncHandler(async (req, res) => {
  const { stage, decision, comment } = req.body;
  const found = await prisma.salaryAdvanceRequest.findUnique({ where: { id: req.params.id }, select: { employee: { select: { id: true } } } });
  if (!found) throw ApiError.notFound('Request not found');
  if (!(await canDecideAdvanceStage(req.user, String(stage || '').toUpperCase(), found.employee))) throw ApiError.forbidden('You do not approve this step of the advance');
  const result = await svc.decideAdvance(req.params.id, stage, req.user.id, decision, comment);
  await logActivity({ userId: req.user.id, action: `ADVANCE_${decision}`, entity: 'SalaryAdvanceRequest', entityId: req.params.id, metadata: { stage } });
  const r = await prisma.salaryAdvanceRequest.findUnique({ where: { id: req.params.id }, include: { employee: { select: { userId: true } } } });
  if (r?.employee?.userId) await notify({ userId: r.employee.userId, type: 'ADVANCE', title: `Advance ${result.status}`, message: `Your salary advance is now ${result.status}.`, link: `/advances/${r.id}` });
  ok(res, result);
});

export const disburse = asyncHandler(async (req, res) => {
  const advance = await prisma.salaryAdvanceRequest.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
  if (await treasuryOn(advance?.companyId)) throw Object.assign(new Error('Treasury pays this company\'s salary advances. The approved advance is waiting in the Treasury queue.'), { status: 409, statusCode: 409 });
  const result = await svc.disburseAdvance(req.params.id, req.user.id, req.body);
  await logActivity({ userId: req.user.id, action: 'ADVANCE_DISBURSE', entity: 'SalaryAdvanceRequest', entityId: req.params.id });
  const r = await prisma.salaryAdvanceRequest.findUnique({ where: { id: req.params.id }, include: { employee: { select: { userId: true } } } });
  if (r?.employee?.userId) await notify({ userId: r.employee.userId, type: 'ADVANCE', title: 'Advance disbursed', message: 'Your salary advance has been disbursed.', link: `/advances/${r.id}` });
  ok(res, result);
});

export const repay = asyncHandler(async (req, res) => {
  const result = await svc.recordAdvanceRepayment(req.params.id, req.user.id, req.body.amount);
  await logActivity({ userId: req.user.id, action: 'ADVANCE_MANUAL_REPAY', entity: 'SalaryAdvanceRequest', entityId: req.params.id, metadata: { amount: req.body.amount } });
  ok(res, result);
});

/* ── Reports ──────────────────────────────────────────── */
const scopeWhere = (req, extra = {}) => ({ ...(companyOf(req) ? { companyId: companyOf(req) } : {}), ...extra });

export const reports = {
  requests: asyncHandler(async (req, res) => ok(res, await prisma.salaryAdvanceRequest.findMany({ where: scopeWhere(req), include: requestInclude, orderBy: { createdAt: 'desc' } }))),
  approved: asyncHandler(async (req, res) => ok(res, await prisma.salaryAdvanceRequest.findMany({ where: scopeWhere(req, { status: { in: ['APPROVED', 'DISBURSED', 'PARTIALLY_RECOVERED', 'FULLY_RECOVERED'] } }), include: requestInclude, orderBy: { createdAt: 'desc' } }))),
  outstanding: asyncHandler(async (req, res) => ok(res, await prisma.salaryAdvanceRequest.findMany({ where: scopeWhere(req, { status: { in: ['DISBURSED', 'PARTIALLY_RECOVERED'] }, outstanding: { gt: 0 } }), include: requestInclude, orderBy: { outstanding: 'desc' } }))),
  recovery: asyncHandler(async (req, res) => ok(res, await prisma.salaryAdvanceRecovery.findMany({ where: scopeWhere(req), orderBy: { createdAt: 'desc' }, take: 500 }))),
  byDepartment: asyncHandler(async (req, res) => {
    const rows = await prisma.salaryAdvanceRequest.findMany({ where: scopeWhere(req, { status: { in: ['DISBURSED', 'PARTIALLY_RECOVERED', 'FULLY_RECOVERED'] } }), include: { employee: { select: { departmentId: true, department: { select: { name: true } } } } } });
    const map = {};
    for (const r of rows) { const key = r.employee?.department?.name || 'Unassigned'; map[key] = map[key] || { department: key, count: 0, disbursed: 0, outstanding: 0 }; map[key].count += 1; map[key].disbursed += num(r.netDisbursed); map[key].outstanding += num(r.outstanding); }
    ok(res, Object.values(map));
  }),
  byCompany: asyncHandler(async (req, res) => {
    const rows = await prisma.salaryAdvanceRequest.groupBy({ by: ['companyId'], where: { status: { in: ['DISBURSED', 'PARTIALLY_RECOVERED', 'FULLY_RECOVERED'] } }, _count: { _all: true }, _sum: { netDisbursed: true, outstanding: true } });
    ok(res, rows.map((r) => ({ companyId: r.companyId, count: r._count._all, disbursed: num(r._sum.netDisbursed), outstanding: num(r._sum.outstanding) })));
  }),
};

export const exportRequests = asyncHandler(async (req, res) => {
  const rows = await prisma.salaryAdvanceRequest.findMany({ where: scopeWhere(req), include: requestInclude, orderBy: { createdAt: 'desc' } });
  const wb = await buildListWorkbook({
    title: 'Salary Advance Requests', companyName: await firstCompanyName(),
    columns: ['Reference', 'Employee', 'Requested', 'Approved', 'Installment', 'Outstanding', 'Status'],
    rows: rows.map((r) => [r.reference, `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim(), num(r.requestedAmount), num(r.approvedAmount), num(r.installment), num(r.outstanding), r.status]),
  });
  await sendWorkbook(res, wb, 'salary-advances.xlsx');
});

/* ── Dashboard summary (powers role dashboards) ───────── */
export const summary = asyncHandler(async (req, res) => {
  const where = companyOf(req) ? { companyId: companyOf(req) } : {};
  const [byStatus, outstanding, pendingStages, loanByStatus, loanOutstanding, overdue] = await Promise.all([
    prisma.salaryAdvanceRequest.groupBy({ by: ['status'], where, _count: { _all: true }, _sum: { approvedAmount: true } }),
    prisma.salaryAdvanceRequest.aggregate({ where: { ...where, status: { in: ['DISBURSED', 'PARTIALLY_RECOVERED'] } }, _sum: { outstanding: true } }),
    prisma.salaryAdvanceRequest.groupBy({ by: ['status'], where: { ...where, status: { in: ['PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINANCE', 'PENDING_FINAL_APPROVAL'] } }, _count: { _all: true } }),
    prisma.employeeLoan.groupBy({ by: ['status'], where, _count: { _all: true }, _sum: { principal: true } }),
    prisma.employeeLoan.aggregate({ where: { ...where, status: { in: ['ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID', 'RESCHEDULED'] } }, _sum: { outstanding: true } }),
    prisma.employeeLoanSchedule.count({ where: { status: { in: ['PENDING', 'PARTIAL'] }, period: { lt: (() => { const d = new Date(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; })() }, loan: where } }),
  ]);
  ok(res, {
    advances: {
      byStatus: byStatus.map((s) => ({ status: s.status, count: s._count._all, amount: num(s._sum.approvedAmount) })),
      outstanding: num(outstanding._sum.outstanding),
      pending: pendingStages.reduce((a, s) => a + s._count._all, 0),
      pendingByStage: pendingStages.map((s) => ({ status: s.status, count: s._count._all })),
    },
    loans: {
      byStatus: loanByStatus.map((s) => ({ status: s.status, count: s._count._all, principal: num(s._sum.principal) })),
      outstanding: num(loanOutstanding._sum.outstanding),
      overdue,
    },
  });
});

/* ── Audit ────────────────────────────────────────────── */
export const audit = asyncHandler(async (req, res) => {
  const [approvals, recoveries] = await Promise.all([
    prisma.salaryAdvanceApproval.findMany({ where: { requestId: req.params.id }, orderBy: { sequence: 'asc' } }),
    prisma.salaryAdvanceRecovery.findMany({ where: { requestId: req.params.id }, orderBy: { createdAt: 'asc' } }),
  ]);
  ok(res, { approvals, recoveries });
});
