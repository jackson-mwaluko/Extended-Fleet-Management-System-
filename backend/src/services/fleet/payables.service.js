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

export const PAYMENT_METHODS = ['CASH', 'CARD', 'MOBILE_MONEY', 'BANK', 'VOUCHER', 'COMPANY_ACCOUNT'];
// Trip expenses and driver earnings are paid to people on the road: a payment
// outside Treasury must say how (reference) and prove it (evidence).
const NEEDS_PROOF = new Set(['tripExpense', 'fleetEarning']);

/** What a driver earning still pays in cash: its amount less the advance already given on the trip. */
export const netPayable = (record) => Math.max(0, Math.round((Number(record.amount || 0) - Number(record.advanceDeducted || 0)) * 100) / 100);

/** Check and tidy a payment record: { reference, evidenceKey, paymentMethod, accountId, paidOn }. */
export function paymentProof(payment = {}) {
  const reference = String(payment.reference ?? payment.paymentReference ?? '').trim();
  const evidenceKey = String(payment.evidenceKey ?? payment.paymentEvidenceKey ?? '').trim();
  if (reference.length < 3) throw ApiError.badRequest('Enter the payment reference (receipt, transfer or mobile money number)');
  if (!evidenceKey) throw ApiError.badRequest('Attach the proof of payment (receipt, transfer slip or screenshot)');
  const paymentMethod = String(payment.paymentMethod || 'CASH').toUpperCase();
  if (!PAYMENT_METHODS.includes(paymentMethod)) throw ApiError.badRequest(`Payment method must be one of ${PAYMENT_METHODS.join(', ')}`);
  const paidAt = payment.paidOn ? new Date(payment.paidOn) : new Date();
  if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 864e5) throw ApiError.badRequest('Enter the date it was paid (not in the future)');
  return { reference, evidenceKey, paymentMethod, paidAt, accountId: payment.accountId ? String(payment.accountId) : null };
}

/**
 * Mark an approved fleet payable as paid outside Treasury. Trip expenses and
 * driver earnings need a payment record (reference + evidence); it is kept on
 * the row, and when an account is named the money leaves that account. The
 * books then clear what was owed (journal: FLEET_PAYABLE against the account,
 * or suspense until the bank line is matched).
 */
export async function markPayablePaid({ model, record, extra = null, fromStatuses = null }, actor, payment = null) {
  if (record.status !== 'APPROVED' && record.approvalStatus !== 'APPROVED' && record.approvalStatus !== 'SENT_TO_TREASURY') {
    throw ApiError.badRequest('Only an approved payable can be marked paid');
  }
  if (record.payrollExported && model === 'fleetEarning') throw ApiError.conflict('This earning is being paid through payroll');
  const proof = NEEDS_PROOF.has(model) ? paymentProof(payment || {}) : null;
  const statusField = 'approvalStatus' in record ? 'approvalStatus' : 'status';
  const amount = model === 'fleetEarning' ? netPayable(record) : Number(record.amount || 0);
  const data = {
    paymentRequestId: null,
    ...(model === 'fleetEarning' ? { payrollExported: false } : {}),
    ...(extra || {}),
    [statusField]: 'PAID',
    ...(proof ? {
      paidAt: proof.paidAt, paidById: actor?.id || null, paidVia: 'DIRECT', paymentReference: proof.reference,
      paymentEvidenceKey: proof.evidenceKey, paidAccountId: proof.accountId,
      ...(model === 'fleetEarning' ? { paymentMethod: proof.paymentMethod } : {}),
    } : {}),
  };
  // Conditional update: only a row still awaiting payment moves to PAID, so a
  // second click (or a stale record) cannot pay it twice.
  // fromStatuses: the status the caller read (it approves and pays in this one write), so two
  // concurrent payments cannot both pass: the second finds the row already changed.
  const where = { id: record.id, [statusField]: { in: fromStatuses || ['APPROVED', 'SENT_TO_TREASURY'] }, ...(model === 'fleetEarning' ? { payrollExported: false } : {}) };
  const run = async (db) => {
    const result = await db[model].updateMany({ where, data });
    if (result.count !== 1) throw ApiError.conflict('This payable has already been paid or changed. Refresh and try again.');
    if (proof?.accountId && amount > 0) {
      const { recordCashMovement } = await import('../../controllers/finance/cashController.js');
      await recordCashMovement(db, {
        companyId: record.companyId, accountId: proof.accountId, direction: 'OUT', amount, currency: record.currency || 'TZS', txnDate: proof.paidAt,
        description: `${model === 'fleetEarning' ? 'Driver earning' : 'Trip expense'} paid · ref ${proof.reference}`.slice(0, 250),
        reference: proof.reference, sourceType: 'FLEET_PAYMENT', sourceId: record.id, userId: actor?.id || null,
      });
    }
  };
  // Status, reference, proof and notes are one conditional write; with a cash movement,
  // both land together in one transaction or not at all.
  if (proof?.accountId) await prisma.$transaction((tx) => run(tx));
  else await run(prisma);
  return { paid: true, id: record.id, amount, markedBy: actor?.id || null, ...(proof ? { reference: proof.reference } : {}) };
}

export default { LADDER, assertTransition, markPayablePaid, paymentProof, netPayable };
