import prisma from '../config/prisma.js';

export const STAGE_STATUS = {
  MANAGER: 'PENDING_MANAGER',
  HR: 'PENDING_HR',
  FINAL_APPROVAL: 'PENDING_FINAL_APPROVAL',
};

/**
 * PURE: build the ordered approval stages a policy requires. An empty chain
 * means the request auto-approves on submission.
 */
export function buildApprovalChain(policy) {
  const stages = [];
  if (!policy || policy.requiresManagerApproval !== false) stages.push('MANAGER');
  if (policy?.requiresHrApproval) stages.push('HR');
  if (policy?.requiresFinalApproval) stages.push('FINAL_APPROVAL');
  return stages.map((stage, sequence) => ({ stage, sequence }));
}

/** PURE: the LeaveStatus a request should hold while a given stage is pending. */
export const statusForStage = (stage) => STAGE_STATUS[stage] || 'SUBMITTED';

/**
 * PURE: given the full approvals list (each with { sequence, status }), decide
 * the request's next status after a decision. Returns 'APPROVED' when every
 * step is approved/skipped, or the pending stage's status otherwise.
 */
export function computeNextStatus(approvals) {
  const ordered = [...approvals].sort((a, b) => a.sequence - b.sequence);
  const next = ordered.find((a) => a.status === 'PENDING');
  if (!next) return 'APPROVED';
  return statusForStage(next.stage);
}

/** PURE: a manager may not approve their own request unless an alternative exists. */
export function isSelfApproval(approverUserId, requesterUserId) {
  return !!approverUserId && approverUserId === requesterUserId;
}

// ── DB-backed approver resolution ─────────────────────

/** The user id of an employee's line manager (via manager → user link). */
export async function managerApproverUserId(employee) {
  if (!employee?.managerId) return null;
  const mgr = await prisma.employee.findUnique({ where: { id: employee.managerId }, select: { userId: true } });
  return mgr?.userId || null;
}

/**
 * Find an active delegate for an approver at a point in time. Delegations can be
 * optionally scoped to a leave type or department.
 */
export async function activeDelegateUserId(delegatorUserId, { companyId, date = new Date(), leaveTypeId, departmentId } = {}) {
  if (!delegatorUserId) return null;
  const d = await prisma.leaveDelegation.findFirst({
    where: {
      delegatorId: delegatorUserId,
      isActive: true,
      startDate: { lte: date },
      endDate: { gte: date },
      ...(companyId ? { companyId } : {}),
      AND: [
        { OR: [{ leaveTypeId: null }, { leaveTypeId: leaveTypeId ?? undefined }] },
        { OR: [{ departmentId: null }, { departmentId: departmentId ?? undefined }] },
      ],
    },
    orderBy: { createdAt: 'desc' },
  });
  return d?.delegateId || null;
}

export default {
  buildApprovalChain, statusForStage, computeNextStatus, isSelfApproval,
  managerApproverUserId, activeDelegateUserId, STAGE_STATUS,
};
