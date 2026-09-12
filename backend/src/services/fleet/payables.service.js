import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { createFromSource } from '../treasury/integration.service.js';

// The shared driver-earnings / expenses / workshop approval ladder:
// Driver/creator SUBMIT → Coordinator → Transport Manager → Finance → APPROVED.
// Each step is permission-gated in the controller; this enforces legal order.
export const LADDER = ['DRAFT', 'SUBMITTED', 'COORDINATOR_APPROVED', 'MANAGER_APPROVED', 'FINANCE_APPROVED', 'APPROVED'];

const NEXT = {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['COORDINATOR_APPROVED', 'RETURNED', 'REJECTED'],
  COORDINATOR_APPROVED: ['MANAGER_APPROVED', 'RETURNED', 'REJECTED'],
  MANAGER_APPROVED: ['FINANCE_APPROVED', 'RETURNED', 'REJECTED'],
  FINANCE_APPROVED: ['APPROVED', 'RETURNED', 'REJECTED'],
  APPROVED: ['SENT_TO_TREASURY'],
  RETURNED: ['SUBMITTED'],
};

export function assertTransition(from, to) {
  if (!(NEXT[from] || []).includes(to)) throw ApiError.badRequest(`Cannot move ${from} → ${to}`);
}

// Push an APPROVED payable to Treasury exactly once (idempotent on the record id).
// Stores the resulting PaymentRequest id back on the record and marks SENT_TO_TREASURY.
export async function pushToTreasury({ model, record, sourceRecordType, description, amount, driverId, currency }, actor) {
  if (record.paymentRequestId) return { created: false, paymentRequestId: record.paymentRequestId };
  if (record.status !== 'APPROVED' && record.approvalStatus !== 'APPROVED') throw ApiError.badRequest('Only an approved payable can be sent to Treasury');
  const { request } = await createFromSource({
    companyId: record.companyId,
    sourceModule: 'FLEET',
    sourceRecordType,
    sourceRecordId: record.id,
    idempotencyKey: `FLEET-${sourceRecordType}-${record.id}`,
    amount,
    currency: currency || 'TZS',
    description,
    beneficiaryType: driverId ? 'EMPLOYEE' : 'SUPPLIER',
  }, actor, { skipApproval: true });

  const statusField = 'approvalStatus' in record ? 'approvalStatus' : 'status';
  await prisma[model].update({ where: { id: record.id }, data: { paymentRequestId: request.id, [statusField]: 'SENT_TO_TREASURY' } });
  return { created: true, paymentRequestId: request.id };
}

export default { LADDER, assertTransition, pushToTreasury };
