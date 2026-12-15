import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { notify } from '../services/notification.service.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import { roleHasPermission } from '../config/permissions.js';
import { computeNextStatus, statusForStage, isSelfApproval } from '../services/leaveWorkflow.service.js';
import { notifyPendingApprover } from '../services/leaveNotify.service.js';
import { recomputeBalance, leaveYearOf } from '../services/leaveBalance.service.js';
import { leaveCompanyScopeWhere, leaveRequestScopeWhere } from '../utils/leaveScope.js';
import { requestInclude } from './leaveRequestController.js';
import { syncDriverLeaveSoon } from '../services/hr/leaveFleetSync.service.js';
import { createLeaveHandoverDraft } from '../services/fleet/handover.service.js';

// Can this user act on this pending approval for this request?
async function canActOnApproval(user, approval, request) {
  // Never approve your own leave.
  if (isSelfApproval(user.id, request.employee.userId)) return false;
  // Assigned approver.
  if (approval.approverId && approval.approverId === user.id) return true;
  // Active delegate for the assigned approver.
  if (approval.approverId) {
    const del = await prisma.leaveDelegation.findFirst({
      where: { delegatorId: approval.approverId, delegateId: user.id, isActive: true, startDate: { lte: new Date() }, endDate: { gte: new Date() } },
    });
    if (del) return true;
  }
  // HR stage → any HR-permission holder.
  if (approval.stage === 'HR' && roleHasPermission(user.role, 'leave.hr.manage')) return true;
  // Manager step with nobody to send it to (no line manager or department head) → HR.
  if (approval.stage === 'MANAGER' && !approval.approverId && roleHasPermission(user.role, 'leave.hr.manage')) return true;
  // Final stage with no designated approver → admins.
  if (approval.stage === 'FINAL_APPROVAL' && !approval.approverId && ROLE_RANK[user.role] >= ROLE_RANK.ICT_ADMIN) return true;
  // Admin acting as the configured alternative approver (covers self-manager cases).
  if (ROLE_RANK[user.role] >= ROLE_RANK.ICT_ADMIN && roleHasPermission(user.role, 'leave.team.approve')) return true;
  return false;
}

async function loadCurrentApproval(requestId) {
  const request = await prisma.leaveRequest.findFirst({ where: { id: requestId, deletedAt: null }, include: requestInclude });
  if (!request) throw ApiError.notFound('Leave request not found');
  const current = request.approvals.find((a) => a.status === 'PENDING');
  return { request, current };
}

// GET /api/leave/approvals  — the caller's pending approval queue
export const myApprovals = asyncHandler(async (req, res) => {
  // Company only: being the step's approver is what lets someone see a request.
  // (The old role scope hid every team request from line managers who are not
  // Department Managers, e.g. a Transport or Finance Manager.)
  const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
  const isHr = roleHasPermission(req.user.role, 'leave.hr.manage');
  // Delegators this user currently stands in for.
  const delegations = await prisma.leaveDelegation.findMany({
    where: { delegateId: req.user.id, isActive: true, startDate: { lte: new Date() }, endDate: { gte: new Date() } },
    select: { delegatorId: true },
  });
  const delegatorIds = delegations.map((d) => d.delegatorId);

  const approverConds = [{ approverId: req.user.id }];
  if (delegatorIds.length) approverConds.push({ approverId: { in: delegatorIds } });
  if (isHr) {
    approverConds.push({ stage: 'HR', approverId: null });
    // Steps nobody was assigned to: no line manager, or no designated final approver.
    approverConds.push({ stage: 'MANAGER', approverId: null }, { stage: 'FINAL_APPROVAL', approverId: null });
  }

  const where = {
    AND: [
      { status: { in: ['PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINAL_APPROVAL'] }, deletedAt: null },
      scope,
      { approvals: { some: { status: 'PENDING', OR: approverConds } } },
      { employee: { userId: { not: req.user.id } } }, // never your own
    ],
  };
  const items = await prisma.leaveRequest.findMany({ where, include: requestInclude, orderBy: { submittedAt: 'asc' } });
  res.json({ success: true, data: items });
});

// GET /api/leave/approvals/history?from=&to= — requests this user decided in
// the period (approved, rejected or returned), with their own decision.
export const myDecisions = asyncHandler(async (req, res) => {
  const now = new Date();
  const from = req.query.from ? new Date(req.query.from) : new Date(now.getFullYear(), now.getMonth(), 1);
  const to = req.query.to ? new Date(req.query.to) : now;
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw ApiError.badRequest('Choose a valid period.');
  const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
  const mine = { decidedById: req.user.id, decidedAt: { gte: from, lte: to }, status: { in: ['APPROVED', 'REJECTED', 'RETURNED'] } };
  const items = await prisma.leaveRequest.findMany({
    where: { AND: [{ deletedAt: null }, scope, { approvals: { some: mine } }] },
    include: {
      leaveType: { select: { id: true, name: true, colorHex: true } },
      employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true } },
      approvals: { where: mine, orderBy: { decidedAt: 'desc' }, take: 1, select: { status: true, decidedAt: true, comment: true, stage: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 500,
  });
  const data = items.map(({ approvals, ...r }) => ({ ...r, myDecision: approvals[0] || null }));
  res.json({ success: true, data });
});

async function decide(req, res, decision) {
  const { request, current } = await loadCurrentApproval(req.params.id);
  if (!current) throw ApiError.badRequest('There is no pending approval on this request.');
  if (isSelfApproval(req.user.id, request.employee.userId)) throw ApiError.forbidden('You cannot approve your own leave request.');
  if (!(await canActOnApproval(req.user, current, request))) throw ApiError.forbidden('You are not an approver for this request.');

  const statusMap = { approve: 'APPROVED', reject: 'REJECTED', return: 'RETURNED' };
  const stepStatus = statusMap[decision];

  await prisma.leaveApproval.update({
    where: { id: current.id },
    data: { status: stepStatus, decidedById: req.user.id, decidedAt: new Date(), comment: req.body.comment || null, delegatedFromId: current.approverId && current.approverId !== req.user.id ? current.approverId : null },
  });

  let requestStatus;
  if (decision === 'reject') requestStatus = 'REJECTED';
  else if (decision === 'return') requestStatus = 'RETURNED';
  else {
    const approvals = request.approvals.map((a) => (a.id === current.id ? { ...a, status: 'APPROVED' } : a));
    requestStatus = computeNextStatus(approvals);
  }

  const nextStage = requestStatus.startsWith('PENDING_')
    ? request.approvals.find((a) => a.status === 'PENDING' && a.id !== current.id)?.stage || null
    : null;

  await prisma.leaveRequest.update({
    where: { id: request.id },
    data: { status: requestStatus, currentStage: nextStage, decidedAt: ['APPROVED', 'REJECTED'].includes(requestStatus) ? new Date() : null, updatedById: req.user.id },
  });

  if (requestStatus === 'APPROVED') {
    await recomputeBalance(prisma, { companyId: request.companyId, employeeId: request.employeeId, leaveTypeId: request.leaveTypeId, year: leaveYearOf(request.startDate) });
    // Fleet V6: approved leave for a Transport Coordinator automatically creates
    // a responsibility-handover draft (or an invitation when an acting TC was selected).
    await createLeaveHandoverDraft(request.id, req.user.id).catch(() => null);
    // Drivers: Fleet sees them ON_LEAVE while the leave runs.
    await syncDriverLeaveSoon(request.id);
  }

  // Notifications.
  const emp = request.employee;
  if (emp.userId) {
    const titles = { APPROVED: 'Leave approved', REJECTED: 'Leave rejected', RETURNED: 'Leave returned for correction' };
    if (titles[requestStatus]) {
      await notify({ userId: emp.userId, type: 'LEAVE', title: titles[requestStatus], message: `Your leave request ${request.number} is now ${requestStatus.replace(/_/g, ' ').toLowerCase()}.`, link: '/leave/my-requests', email: requestStatus !== 'RETURNED' });
    }
  }
  if (requestStatus.startsWith('PENDING_')) await notifyPendingApprover({ request, employee: emp, excludeUserId: req.user.id });

  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'LeaveRequest', entityId: request.id, metadata: { decision, requestStatus } });
  const fresh = await prisma.leaveRequest.findUnique({ where: { id: request.id }, include: requestInclude });
  res.json({ success: true, data: fresh });
}

export const approveRequest = asyncHandler((req, res) => decide(req, res, 'approve'));
export const rejectRequest = asyncHandler((req, res) => decide(req, res, 'reject'));
export const returnRequest = asyncHandler((req, res) => decide(req, res, 'return'));

// POST /api/leave/requests/:id/recall  — recall an approved/ongoing leave
export const recallRequest = asyncHandler(async (req, res) => {
  const scope = await leaveRequestScopeWhere(req.user, req.actingCompanyId);
  const request = await prisma.leaveRequest.findFirst({ where: { AND: [scope, { id: req.params.id, deletedAt: null }] }, include: { employee: true } });
  if (!request) throw ApiError.notFound('Leave request not found');
  if (!['APPROVED', 'COMPLETED'].includes(request.status)) throw ApiError.badRequest('Only approved or completed leave can be recalled.');

  const refunded = req.body.daysRecalled ?? request.totalDays;
  await prisma.$transaction(async (tx) => {
    await tx.leaveRecall.create({ data: { companyId: request.companyId, leaveRequestId: request.id, reason: req.body.reason, recallDate: new Date(req.body.recallDate), daysRecalled: req.body.daysRecalled ?? null, refundedDays: refunded, recalledById: req.user.id } });
    await tx.leaveRequest.update({ where: { id: request.id }, data: { status: 'RECALLED', updatedById: req.user.id } });
  });
  await recomputeBalance(prisma, { companyId: request.companyId, employeeId: request.employeeId, leaveTypeId: request.leaveTypeId, year: leaveYearOf(request.startDate) });
  await syncDriverLeaveSoon(request.id); // a recalled driver is available to Fleet again
  if (request.employee.userId) await notify({ userId: request.employee.userId, type: 'LEAVE', title: 'Leave recalled', message: `You have been recalled from leave (${request.number}).`, link: '/leave/my-requests', email: true });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'LeaveRequest', entityId: request.id, metadata: { recalled: true } });
  const fresh = await prisma.leaveRequest.findUnique({ where: { id: request.id }, include: requestInclude });
  res.json({ success: true, data: fresh });
});

// POST /api/leave/approvals/escalate-overdue  — notify on SLA-breached approvals
export const escalateOverdue = asyncHandler(async (req, res) => {
  const overdue = await prisma.leaveApproval.findMany({
    where: { status: 'PENDING', dueAt: { lt: new Date() } },
    include: { leaveRequest: { include: { employee: { select: { firstName: true, lastName: true, companyId: true } } } } },
  });
  let escalated = 0;
  for (const a of overdue) {
    const req0 = a.leaveRequest;
    // Notify current approver + all HR holders in the company.
    if (a.approverId) await notify({ userId: a.approverId, type: 'LEAVE', title: 'Overdue leave approval', message: `A leave request from ${req0.employee.firstName} ${req0.employee.lastName} is overdue for your approval.`, link: '/leave/approvals', email: true });
    await prisma.leaveApproval.update({ where: { id: a.id }, data: { escalatedToId: a.approverId, dueAt: new Date(Date.now() + 24 * 3600000) } });
    escalated += 1;
  }
  res.json({ success: true, data: { escalated } });
});

// POST /api/leave/requests/complete-due  — mark finished approved leave COMPLETED
export const completeDueLeaves = asyncHandler(async (req, res) => {
  const due = await prisma.leaveRequest.findMany({ where: { status: 'APPROVED', endDate: { lt: new Date() }, deletedAt: null } });
  let completed = 0;
  for (const r of due) {
    await prisma.leaveRequest.update({ where: { id: r.id }, data: { status: 'COMPLETED' } });
    await recomputeBalance(prisma, { companyId: r.companyId, employeeId: r.employeeId, leaveTypeId: r.leaveTypeId, year: leaveYearOf(r.startDate) });
    completed += 1;
  }
  await syncDriverLeaveSoon(null); // sweep: return drivers whose leave has ended
  res.json({ success: true, data: { completed } });
});
