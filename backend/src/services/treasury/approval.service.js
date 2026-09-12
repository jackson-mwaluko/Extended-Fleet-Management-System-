import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';

// Status a request sits in while a given stage is pending.
export const STAGE_PENDING_STATUS = {
  FINANCE_MANAGER: 'PENDING_FINANCE_MANAGER',
  GENERAL_MANAGER: 'PENDING_GENERAL_MANAGER',
  FINAL_APPROVAL: 'PENDING_FINAL_APPROVAL',
  TREASURY_VERIFICATION: 'PENDING_TREASURY_VERIFICATION',
};

export const STAGE_RETURN_STATUS = {
  FINANCE_MANAGER: 'RETURNED_BY_FINANCE',
  GENERAL_MANAGER: 'RETURNED_BY_GM',
  FINAL_APPROVAL: 'RETURNED_BY_FINAL_APPROVER',
  TREASURY_VERIFICATION: 'RETURNED',
};

const DEFAULT_STAGES = ['FINANCE_MANAGER', 'GENERAL_MANAGER', 'FINAL_APPROVAL'];

/**
 * Resolve which approval stages a request must pass, honouring:
 *  - the most specific matching TreasuryApprovalRule (amount/category/module/dept),
 *  - else the company TreasuryConfiguration toggles,
 *  - else the platform default (FM → GM → FINAL_APPROVAL / ANY_ONE).
 * Thresholds are never hard-coded — they live on the rules per company.
 */
export async function resolveChain(pr) {
  const rules = await prisma.treasuryApprovalRule.findMany({
    where: { companyId: pr.companyId, isActive: true },
    orderBy: { priority: 'desc' },
  });
  const amount = new Decimal(pr.totalAmount || 0);
  const match = rules.find((r) => {
    if (r.minAmount != null && amount.lt(r.minAmount)) return false;
    if (r.maxAmount != null && amount.gt(r.maxAmount)) return false;
    if (r.categoryId && r.categoryId !== pr.categoryId) return false;
    if (r.sourceModule && r.sourceModule !== pr.sourceModule) return false;
    if (r.departmentId && r.departmentId !== pr.departmentId) return false;
    return true;
  });
  if (match) {
    const stages = Array.isArray(match.stages) ? match.stages : DEFAULT_STAGES;
    return { stages, finalMode: match.finalMode || 'ANY_ONE' };
  }

  const cfg = await prisma.treasuryConfiguration.findUnique({ where: { companyId: pr.companyId } });
  const stages = [];
  if (cfg?.requireFinanceManager !== false) stages.push('FINANCE_MANAGER');
  if (cfg?.requireGeneralManager !== false) stages.push('GENERAL_MANAGER');
  stages.push('FINAL_APPROVAL');
  return { stages, finalMode: cfg?.finalApprovalMode || 'ANY_ONE' };
}

/** Create approval rows and move the request into the first pending stage. */
export async function startApproval(requestId, actor) {
  const pr = await prisma.paymentRequest.findUnique({ where: { id: requestId } });
  if (!pr) throw Object.assign(new Error('Payment request not found'), { status: 404 });
  const { stages, finalMode } = await resolveChain(pr);

  await prisma.$transaction(async (tx) => {
    await tx.paymentApproval.deleteMany({ where: { requestId } });
    await tx.paymentApproval.createMany({
      data: stages.map((stage, i) => ({
        companyId: pr.companyId,
        requestId,
        stage,
        sequence: i,
        mode: stage === 'FINAL_APPROVAL' ? finalMode : 'ANY_ONE',
      })),
    });
    const first = stages[0];
    await tx.paymentRequest.update({
      where: { id: requestId },
      data: { status: STAGE_PENDING_STATUS[first], currentStage: first, updatedById: actor?.id },
    });
    await tx.paymentStatusHistory.create({
      data: {
        companyId: pr.companyId, requestId, previousStatus: pr.status, newStatus: STAGE_PENDING_STATUS[first],
        action: 'SUBMIT', userId: actor?.id, userRole: actor?.role, comment: 'Submitted for approval',
      },
    });
  });
  return { stages, finalMode };
}

/**
 * Segregation of duties. The same person cannot occupy incompatible roles on
 * one request. Emergency override is handled by the caller (recorded separately).
 */
function assertSeparation(cfg, pr, approvals, stage, userId) {
  if (cfg?.enforceSeparationOfDuties === false) return;
  if (pr.requesterId && pr.requesterId === userId && stage === 'FINAL_APPROVAL') {
    throw Object.assign(new Error('Separation of duties: the requester cannot give final approval on their own request.'), { status: 403 });
  }
  if (pr.createdById && pr.createdById === userId && stage === 'FINANCE_MANAGER') {
    throw Object.assign(new Error('Separation of duties: you cannot review a payment you created.'), { status: 403 });
  }
  const already = approvals.find((a) => a.decidedById === userId && a.stage !== stage && a.decision === 'APPROVED');
  if (already) {
    throw Object.assign(new Error('Separation of duties: you have already acted on another stage of this payment.'), { status: 403 });
  }
}

const REQUIRES_COMMENT = new Set(['REJECTED', 'RETURNED', 'ON_HOLD']);

/**
 * Decide the current approval stage.
 * decision: APPROVED | REJECTED | RETURNED | ON_HOLD.
 * Returns { status } — the request's new status.
 */
export async function decide(requestId, stage, actor, decision, comment, meta = {}) {
  const pr = await prisma.paymentRequest.findUnique({ where: { id: requestId } });
  if (!pr) throw Object.assign(new Error('Payment request not found'), { status: 404 });
  if (REQUIRES_COMMENT.has(decision) && !String(comment || '').trim()) {
    throw Object.assign(new Error('A comment is required to reject, return or hold a payment.'), { status: 400 });
  }
  const cfg = await prisma.treasuryConfiguration.findUnique({ where: { companyId: pr.companyId } });
  const approvals = await prisma.paymentApproval.findMany({ where: { requestId }, orderBy: { sequence: 'asc' } });
  const current = approvals.find((a) => a.stage === stage);
  if (!current) throw Object.assign(new Error('Approval stage not active for this request'), { status: 400 });
  if (current.decision === 'APPROVED') throw Object.assign(new Error('This stage is already approved'), { status: 400 });
  if (pr.currentStage !== stage) throw Object.assign(new Error('This is not the current stage of the request'), { status: 400 });

  assertSeparation(cfg, pr, approvals, stage, actor.id);

  let result;
  await prisma.$transaction(async (tx) => {
    await tx.paymentApproval.update({
      where: { id: current.id },
      data: {
        decision, decidedById: actor.id, decidedByRole: actor.role, decidedAt: new Date(),
        comment, ipAddress: meta.ip, device: meta.device,
      },
    });

    const record = async (newStatus, action) => {
      await tx.paymentStatusHistory.create({
        data: {
          companyId: pr.companyId, requestId, previousStatus: pr.status, newStatus,
          action, userId: actor.id, userRole: actor.role, comment, ipAddress: meta.ip, device: meta.device,
        },
      });
    };

    if (decision === 'REJECTED') {
      await tx.paymentRequest.update({ where: { id: requestId }, data: { status: 'REJECTED', currentStage: null, isActive: true, updatedById: actor.id } });
      await record('REJECTED', 'REJECT');
      result = { status: 'REJECTED' };
      return;
    }
    if (decision === 'RETURNED') {
      const st = STAGE_RETURN_STATUS[stage] || 'RETURNED';
      await tx.paymentRequest.update({ where: { id: requestId }, data: { status: st, currentStage: null, updatedById: actor.id } });
      await record(st, 'RETURN');
      result = { status: st };
      return;
    }
    if (decision === 'ON_HOLD') {
      await record(pr.status, 'HOLD'); // stays in place, flagged via history + approval row
      result = { status: pr.status, onHold: true };
      return;
    }

    // APPROVED — for a FINAL_APPROVAL stage in a dual mode, a second distinct
    // approver may be required before advancing.
    if (stage === 'FINAL_APPROVAL' && ['BOTH_REQUIRED', 'GCFO_THEN_GCEO'].includes(current.mode)) {
      const finalApprovals = approvals.filter((a) => a.stage === 'FINAL_APPROVAL');
      const distinct = new Set(finalApprovals.filter((a) => a.decision === 'APPROVED').map((a) => a.decidedById));
      distinct.add(actor.id);
      if (distinct.size < 2) {
        // keep pending; record the partial approval
        await record('PENDING_FINAL_APPROVAL', 'APPROVE_PARTIAL');
        result = { status: 'PENDING_FINAL_APPROVAL', awaitingSecondApprover: true };
        return;
      }
    }

    const next = approvals.filter((a) => a.sequence > current.sequence && a.stage !== stage)[0];
    if (next && STAGE_PENDING_STATUS[next.stage] && next.stage !== 'TREASURY_VERIFICATION') {
      await tx.paymentRequest.update({ where: { id: requestId }, data: { status: STAGE_PENDING_STATUS[next.stage], currentStage: next.stage, updatedById: actor.id } });
      await record(STAGE_PENDING_STATUS[next.stage], 'APPROVE');
      result = { status: STAGE_PENDING_STATUS[next.stage], nextStage: next.stage };
      return;
    }

    // All approval stages cleared → APPROVED then straight into the Treasury queue.
    await tx.paymentRequest.update({ where: { id: requestId }, data: { status: 'SENT_TO_TREASURY', currentStage: null, updatedById: actor.id } });
    await record('APPROVED', 'APPROVE');
    await tx.paymentStatusHistory.create({
      data: { companyId: pr.companyId, requestId, previousStatus: 'APPROVED', newStatus: 'SENT_TO_TREASURY', action: 'SEND_TO_TREASURY', userId: actor.id, userRole: actor.role },
    });
    result = { status: 'SENT_TO_TREASURY', approved: true };
  });

  return result;
}

export default { resolveChain, startApproval, decide, STAGE_PENDING_STATUS, STAGE_RETURN_STATUS };
