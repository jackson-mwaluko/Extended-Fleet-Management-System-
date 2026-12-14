// Pure Workshop job-card lifecycle helpers (spec §24/§38). Unit-tested.
import { Decimal } from 'decimal.js';

// One straight Workshop path, no loops:
//   Reported → Diagnosis → (Waiting for parts ⇄) Under repair → Completed.
// "Completed" hands the truck to SHEQ for testing. Only SHEQ moves it on:
// RELEASED (back to Fleet) or back to UNDER_REPAIR on the same job card.
// An outside garage may hold the truck until it is paid: AWAITING_PAYMENT,
// then back to the repair or on to Completed.
// REVIEWED / ASSIGNED / AWAITING_APPROVAL / TESTING remain only so older job
// cards sitting in those statuses can still move forward.
const NEXT = {
  REPORTED: ['DIAGNOSIS', 'UNDER_REPAIR'],
  REVIEWED: ['DIAGNOSIS', 'UNDER_REPAIR'],
  ASSIGNED: ['DIAGNOSIS', 'UNDER_REPAIR'],
  DIAGNOSIS: ['WAITING_FOR_PARTS', 'UNDER_REPAIR', 'AWAITING_PAYMENT'],
  AWAITING_APPROVAL: ['WAITING_FOR_PARTS', 'UNDER_REPAIR'],
  WAITING_FOR_PARTS: ['UNDER_REPAIR', 'AWAITING_PAYMENT'],
  UNDER_REPAIR: ['WAITING_FOR_PARTS', 'AWAITING_PAYMENT', 'COMPLETED'],
  AWAITING_PAYMENT: ['UNDER_REPAIR', 'COMPLETED'],
  TESTING: ['COMPLETED', 'UNDER_REPAIR'],
  COMPLETED: [],
  RELEASED: [],
};
export function canJobTransition(from, to) {
  return (NEXT[from] || []).includes(to);
}
export const nextJobStatuses = (from) => NEXT[from] || [];

// Statuses in which SHEQ can test the truck and decide.
export const AWAITING_SHEQ_STATUSES = ['COMPLETED', 'TESTING'];

/** Can SHEQ release or send back this job? Returns { ok, reason }. */
export function sheqDecisionCheck(job, decision, comment) {
  if (!AWAITING_SHEQ_STATUSES.includes(job.status)) return { ok: false, reason: 'not-awaiting-sheq' };
  if (!['RELEASE', 'SEND_BACK'].includes(decision)) return { ok: false, reason: 'bad-decision' };
  if (decision === 'SEND_BACK' && !String(comment || '').trim()) return { ok: false, reason: 'reason-required' };
  return { ok: true };
}

// Default cost threshold (TZS) above which a second approver is required.
export const SECOND_APPROVER_COST_THRESHOLD = 1_000_000;

// A safety-critical job, or one above the cost threshold, needs a controlled
// release: a second, independent approver — not the mechanic who did the work.
export function requiresSecondApprover(job, threshold = SECOND_APPROVER_COST_THRESHOLD) {
  const total = new Decimal(job.totalCost ?? 0);
  return !!job.safetyCritical || total.greaterThanOrEqualTo(threshold);
}

// Can this actor release the job? Returns { ok, reason }.
export function releaseCheck(job, actorId, threshold = SECOND_APPROVER_COST_THRESHOLD) {
  if (!['COMPLETED', 'TESTING'].includes(job.status)) return { ok: false, reason: 'not-ready' };
  if (job.safetyCritical && !job.testPassed) return { ok: false, reason: 'test-not-passed' };
  if (requiresSecondApprover(job, threshold)) {
    // Independent approver: not the assigned mechanic, not whoever completed it.
    if (actorId && (actorId === job.assignedToId || actorId === job.completedById)) {
      return { ok: false, reason: 'second-approver-required' };
    }
  }
  return { ok: true };
}

// Recompute totals: parts total + labour.
export function computeTotals(labourCost, parts = []) {
  const partsTotal = parts.reduce((acc, p) => acc.plus(new Decimal(p.totalCost ?? new Decimal(p.unitCost ?? 0).times(p.quantity ?? 0))), new Decimal(0));
  const labour = new Decimal(labourCost ?? 0);
  return { partsCost: partsTotal.toNumber(), labourCost: labour.toNumber(), totalCost: partsTotal.plus(labour).toNumber() };
}

export default { canJobTransition, nextJobStatuses, sheqDecisionCheck, requiresSecondApprover, releaseCheck, computeTotals, SECOND_APPROVER_COST_THRESHOLD };
