import prisma from '../../config/prisma.js';

async function nextNumber(prefix, model) {
  const year = new Date().getFullYear();
  const like = `${prefix}-${year}-`;
  const last = await prisma[model].findFirst({ where: { [model === 'sheqInvestigation' ? 'investigationNumber' : 'actionNumber']: { startsWith: like } }, orderBy: { [model === 'sheqInvestigation' ? 'investigationNumber' : 'actionNumber']: 'desc' }, select: { [model === 'sheqInvestigation' ? 'investigationNumber' : 'actionNumber']: true } });
  const key = model === 'sheqInvestigation' ? 'investigationNumber' : 'actionNumber';
  const n = last?.[key] ? (parseInt(last[key].split('-').pop(), 10) || 0) + 1 : 1;
  return `${like}${String(n).padStart(6, '0')}`;
}
export const nextInvestigationNumber = () => nextNumber('INV', 'sheqInvestigation');
export const nextActionNumber = () => nextNumber('CA', 'correctiveAction');

// CAPA workflow (spec §16). Kept explicit + safe.
const CA_NEXT = {
  PROPOSED: ['APPROVED', 'REJECTED', 'CLOSED'],
  APPROVED: ['ASSIGNED', 'IN_PROGRESS'],
  ASSIGNED: ['IN_PROGRESS'],
  IN_PROGRESS: ['AWAITING_EVIDENCE', 'PENDING_VERIFICATION', 'COMPLETED'],
  AWAITING_EVIDENCE: ['PENDING_VERIFICATION', 'COMPLETED'],
  COMPLETED: ['PENDING_VERIFICATION', 'CLOSED'],
  PENDING_VERIFICATION: ['VERIFIED', 'REJECTED'],
  VERIFIED: ['CLOSED'],
  REJECTED: ['IN_PROGRESS', 'CLOSED'],
  OVERDUE: ['IN_PROGRESS', 'PENDING_VERIFICATION', 'COMPLETED'],
  CLOSED: [],
};
export function canActionTransition(from, to) {
  return (CA_NEXT[from] || []).includes(to);
}

// Investigation workflow — three operational steps (no mandatory approval gate).
// Users pick the step from a dropdown; legacy approval statuses can move to
// IN_PROGRESS or CLOSED only.
export const INVESTIGATION_STEPS = ['DRAFT', 'IN_PROGRESS', 'CLOSED'];

export function canInvestigationTransition(from, to) {
  if (from === to) return false;
  if (to === 'CLOSED') return from !== 'CLOSED';
  if (from === 'CLOSED') return to === 'IN_PROGRESS';
  if (INVESTIGATION_STEPS.includes(from) && INVESTIGATION_STEPS.includes(to)) return true;
  if (['PENDING_APPROVAL', 'APPROVED', 'REJECTED'].includes(from)) {
    return to === 'IN_PROGRESS' || to === 'CLOSED';
  }
  return false;
}

// Separation of duties (spec §16): whoever created or completed an action may
// NOT verify it. Pure and unit-tested.
export function canVerifyAction(action, verifierUserId) {
  if (!action.verificationRequired) return { ok: false, reason: 'no-verification-required' };
  if (action.status !== 'PENDING_VERIFICATION') return { ok: false, reason: 'not-pending-verification' };
  if (verifierUserId && (verifierUserId === action.completedById || verifierUserId === action.createdById || verifierUserId === action.responsibleUserId)) {
    return { ok: false, reason: 'separation-of-duties' };
  }
  return { ok: true };
}

export default { nextInvestigationNumber, nextActionNumber, canActionTransition, canInvestigationTransition, canVerifyAction };
