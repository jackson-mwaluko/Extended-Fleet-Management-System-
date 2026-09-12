// Pure Workshop job-card lifecycle helpers (spec §24/§38). Unit-tested.
import { Decimal } from 'decimal.js';

// Validated status machine (replaces the old flat "is this a valid status?").
const NEXT = {
  REPORTED: ['REVIEWED', 'ASSIGNED'],
  REVIEWED: ['ASSIGNED', 'DIAGNOSIS'],
  ASSIGNED: ['DIAGNOSIS'],
  DIAGNOSIS: ['AWAITING_APPROVAL', 'WAITING_FOR_PARTS', 'UNDER_REPAIR'],
  AWAITING_APPROVAL: ['WAITING_FOR_PARTS', 'UNDER_REPAIR', 'REVIEWED'],
  WAITING_FOR_PARTS: ['UNDER_REPAIR'],
  UNDER_REPAIR: ['TESTING', 'WAITING_FOR_PARTS'],
  TESTING: ['COMPLETED', 'UNDER_REPAIR'],
  COMPLETED: ['RELEASED', 'TESTING'],
  RELEASED: [],
};
export function canJobTransition(from, to) {
  return (NEXT[from] || []).includes(to);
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

export default { canJobTransition, requiresSecondApprover, releaseCheck, computeTotals, SECOND_APPROVER_COST_THRESHOLD };
