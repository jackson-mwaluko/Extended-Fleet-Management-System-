/*
 * Who approves leave. A request's manager step goes to the employee's line
 * manager, who may hold any role (Transport Manager, Finance Manager …), not
 * only a Department Manager. So approving is not a role: anyone who has
 * people reporting to them, heads a department, is a leave policy's final
 * approver, stands in for an approver, or has a step waiting for them is an
 * approver, as well as the roles that hold the permission.
 */
import prisma from '../config/prisma.js';
import { roleHasPermission } from '../config/permissions.js';

export const APPROVER_PERMISSIONS = ['leave.team.approve', 'leave.hr.manage'];

/** Does this user's role approve leave on its own (pure)? */
export const roleApprovesLeave = (role) => APPROVER_PERMISSIONS.some((p) => roleHasPermission(role, p));

/** Is this user a leave approver (by role, or by being someone's manager or approver)? */
export async function isLeaveApprover(user, db = prisma) {
  if (!user?.id) return false;
  if (roleApprovesLeave(user.role)) return true;
  const now = new Date();
  const counts = await Promise.all([
    db.employee.count({ where: { deletedAt: null, manager: { userId: user.id } } }),
    db.department.count({ where: { managerId: user.id } }),
    db.leavePolicy.count({ where: { finalApproverId: user.id, isActive: true, deletedAt: null } }),
    db.leaveDelegation.count({ where: { delegateId: user.id, isActive: true, startDate: { lte: now }, endDate: { gte: now } } }),
    db.leaveApproval.count({ where: { approverId: user.id, status: 'PENDING' } }),
  ].map((p) => p.catch(() => 0)));
  return counts.some((n) => n > 0);
}

/**
 * The user's HR permissions with "approve team leave" added when they approve
 * leave by being someone's manager or approver, so the web menu and the phone
 * show them their approvals.
 */
export async function withLeaveApproval(user, permissions) {
  if (permissions.includes('leave.team.approve') || !(await isLeaveApprover(user))) return permissions;
  return [...permissions, 'leave.team.approve'];
}

/** Route guard: leave approvers only (the controller checks each step). */
export const requireLeaveApprover = async (req, _res, next) => {
  try {
    if (await isLeaveApprover(req.user)) return next();
    const { default: ApiError } = await import('../utils/ApiError.js');
    return next(ApiError.forbidden('You do not have permission to perform this action'));
  } catch (e) { return next(e); }
};

/** The user who approves an employee's manager step: their line manager, else their department's manager. */
export async function managerStepApprover(employee, db = prisma) {
  if (employee?.managerId) {
    const mgr = await db.employee.findUnique({ where: { id: employee.managerId }, select: { userId: true } });
    if (mgr?.userId && mgr.userId !== employee.userId) return mgr.userId;
  }
  if (employee?.departmentId) {
    const dept = await db.department.findUnique({ where: { id: employee.departmentId }, select: { managerId: true } });
    if (dept?.managerId && dept.managerId !== employee.userId) return dept.managerId;
  }
  return null;
}

/* ── Salary advances: the Manager step belongs to the employee's line manager ── */

export const ADVANCE_STAGE_PERMISSION = { MANAGER: 'advance.team.review', HR: 'advance.hr.review', FINANCE: 'advance.finance.review', FINAL: 'advance.final.approve' };
const ADVANCE_PERMISSIONS = Object.values(ADVANCE_STAGE_PERMISSION);

/** Does this user have people reporting to them, or head a department? */
export async function managesPeople(user, db = prisma) {
  if (!user?.id) return false;
  const [reports, departments] = await Promise.all([
    db.employee.count({ where: { deletedAt: null, manager: { userId: user.id } } }).catch(() => 0),
    db.department.count({ where: { managerId: user.id } }).catch(() => 0),
  ]);
  return reports + departments > 0;
}

/** Employees whose Manager step this user takes: their direct reports and their department's people. */
export const teamWhere = (userId) => ({ OR: [{ manager: { userId } }, { department: { managerId: userId } }] });

/** May this user decide this stage of this employee's advance? The role's permission, or (Manager step) being their manager. */
export async function canDecideAdvanceStage(user, stage, employee, db = prisma) {
  const permission = ADVANCE_STAGE_PERMISSION[stage];
  if (!permission) return false;
  if (roleHasPermission(user.role, permission)) return true;
  if (stage !== 'MANAGER' || !employee?.id) return false;
  return (await db.employee.count({ where: { id: employee.id, ...teamWhere(user.id) } })) > 0;
}

/** The user's HR permissions with the advance Manager step added for line managers. */
export async function withAdvanceReview(user, permissions) {
  if (permissions.includes('advance.team.review') || !(await managesPeople(user))) return permissions;
  return [...permissions, 'advance.team.review'];
}

/** Route guard: anyone who decides some advance step (the controller checks the step). */
export const requireAdvanceReviewer = async (req, _res, next) => {
  try {
    if (ADVANCE_PERMISSIONS.some((p) => roleHasPermission(req.user?.role, p)) || await managesPeople(req.user)) return next();
    const { default: ApiError } = await import('../utils/ApiError.js');
    return next(ApiError.forbidden('You do not have permission to perform this action'));
  } catch (e) { return next(e); }
};
