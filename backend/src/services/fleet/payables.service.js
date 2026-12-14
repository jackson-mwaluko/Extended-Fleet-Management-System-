import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

// The shared driver-earnings / expenses / workshop approval ladder:
// Driver/creator SUBMIT → Coordinator → Transport Manager → Finance → APPROVED → PAID.
export const LADDER = ['DRAFT', 'SUBMITTED', 'COORDINATOR_APPROVED', 'MANAGER_APPROVED', 'FINANCE_APPROVED', 'APPROVED'];

const NEXT = {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['COORDINATOR_APPROVED', 'RETURNED', 'REJECTED'],
  COORDINATOR_APPROVED: ['MANAGER_APPROVED', 'RETURNED', 'REJECTED'],
  MANAGER_APPROVED: ['FINANCE_APPROVED', 'RETURNED', 'REJECTED'],
  FINANCE_APPROVED: ['APPROVED', 'RETURNED', 'REJECTED'],
  APPROVED: ['PAID', 'SENT_TO_TREASURY'],
  SENT_TO_TREASURY: ['PAID'],
  RETURNED: ['SUBMITTED'],
};

export function assertTransition(from, to) {
  if (!(NEXT[from] || []).includes(to)) throw ApiError.badRequest(`Cannot move ${from} → ${to}`);
}

/** Mark an approved fleet payable as paid locally (Treasury module removed). */
export async function markPayablePaid({ model, record }, actor) {
  if (record.status !== 'APPROVED' && record.approvalStatus !== 'APPROVED' && record.approvalStatus !== 'SENT_TO_TREASURY') {
    throw ApiError.badRequest('Only an approved payable can be marked paid');
  }
  if (record.payrollExported && model === 'fleetEarning') throw ApiError.conflict('This earning is being paid through payroll');
  const statusField = 'approvalStatus' in record ? 'approvalStatus' : 'status';
  // Conditional update: only a row still awaiting payment moves to PAID, so a
  // second click (or a stale record) cannot pay it twice.
  const result = await prisma[model].updateMany({
    where: { id: record.id, [statusField]: { in: ['APPROVED', 'SENT_TO_TREASURY'] }, ...(model === 'fleetEarning' ? { payrollExported: false } : {}) },
    // Only the fields each model has: payrollExported is a driver earning's alone, and a
    // workshop job's status is its repair stage (payment is its approvalStatus).
    data: {
      paymentRequestId: null,
      ...(model === 'fleetEarning' ? { payrollExported: false } : {}),
      [statusField]: 'PAID',
    },
  });
  if (result.count !== 1) throw ApiError.conflict('This payable has already been paid or changed. Refresh and try again.');
  return { paid: true, id: record.id, markedBy: actor?.id || null };
}

export default { LADDER, assertTransition, markPayablePaid };
