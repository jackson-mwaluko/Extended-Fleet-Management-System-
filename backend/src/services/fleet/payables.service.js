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
  const statusField = 'approvalStatus' in record ? 'approvalStatus' : 'status';
  await prisma[model].update({
    where: { id: record.id },
    data: {
      paymentRequestId: null,
      payrollExported: false,
      [statusField]: 'PAID',
      ...(statusField === 'status' ? {} : { status: 'PAID' }),
    },
  });
  return { paid: true, id: record.id, markedBy: actor?.id || null };
}

export default { LADDER, assertTransition, markPayablePaid };
