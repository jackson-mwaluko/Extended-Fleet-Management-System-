import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import { nextPaymentNumber, nextReversalNumber } from './reference.js';
import { startApproval } from './approval.service.js';
import notifyT from './notify.js';

const D = (n) => new Decimal(n || 0);
const money = (d) => d.toFixed(2);

/** Compute totals from header amounts (never trust the client's total). */
function computeTotals({ amountBeforeTax = 0, taxAmount = 0, exchangeRate = 1 }) {
  const before = D(amountBeforeTax);
  const tax = D(taxAmount);
  const total = before.plus(tax);
  const base = total.times(D(exchangeRate || 1));
  return {
    amountBeforeTax: money(before),
    taxAmount: money(tax),
    totalAmount: money(total),
    baseAmount: money(base),
    outstandingAmount: money(total),
  };
}

export async function createRequest(data, actor) {
  const number = await nextPaymentNumber();
  const totals = computeTotals(data);
  const pr = await prisma.paymentRequest.create({
    data: {
      number,
      companyId: data.companyId,
      branchId: data.branchId || null,
      siteId: data.siteId || null,
      departmentId: data.departmentId || null,
      costCentreId: data.costCentreId || null,
      projectId: data.projectId || null,
      sourceModule: data.sourceModule || 'TREASURY',
      sourceRecordType: data.sourceRecordType || null,
      sourceRecordId: data.sourceRecordId || null,
      idempotencyKey: data.idempotencyKey || null,
      requesterId: data.requesterId || actor?.id || null,
      categoryId: data.categoryId || null,
      beneficiaryId: data.beneficiaryId || null,
      beneficiaryType: data.beneficiaryType || null,
      beneficiaryBankAccountId: data.beneficiaryBankAccountId || null,
      description: data.description,
      businessJustification: data.businessJustification || null,
      currency: data.currency || 'TZS',
      baseCurrency: data.baseCurrency || data.currency || 'TZS',
      exchangeRate: data.exchangeRate || 1,
      exchangeRateDate: data.exchangeRateDate ? new Date(data.exchangeRateDate) : null,
      exchangeRateSource: data.exchangeRateSource || null,
      paymentMethod: data.paymentMethod || 'BANK_TRANSFER',
      bankAccountId: data.bankAccountId || null,
      mobileMoneyNumber: data.mobileMoneyNumber || null,
      dueDate: data.dueDate ? new Date(data.dueDate) : null,
      priority: data.priority || 'NORMAL',
      budgetReference: data.budgetReference || null,
      invoiceNumber: data.invoiceNumber || null,
      invoiceDate: data.invoiceDate ? new Date(data.invoiceDate) : null,
      purchaseOrderNumber: data.purchaseOrderNumber || null,
      contractReference: data.contractReference || null,
      payrollReference: data.payrollReference || null,
      status: 'DRAFT',
      createdById: actor?.id || null,
      ...totals,
      items: data.items?.length
        ? { create: data.items.map((it) => ({
            companyId: data.companyId,
            description: it.description,
            quantity: it.quantity ?? 1,
            unitPrice: money(D(it.unitPrice)),
            taxAmount: money(D(it.taxAmount)),
            amount: money(D(it.amount ?? D(it.unitPrice).times(it.quantity ?? 1))),
            costCentreId: it.costCentreId || null,
            projectId: it.projectId || null,
          })) }
        : undefined,
    },
    include: { items: true },
  });
  await prisma.paymentStatusHistory.create({
    data: { companyId: pr.companyId, requestId: pr.id, newStatus: 'DRAFT', action: 'CREATE', userId: actor?.id, userRole: actor?.role },
  });
  return pr;
}

export async function updateRequest(id, data, actor) {
  const pr = await prisma.paymentRequest.findUnique({ where: { id } });
  if (!pr) throw Object.assign(new Error('Payment request not found'), { status: 404 });
  const editable = ['DRAFT', 'RETURNED_BY_FINANCE', 'RETURNED_BY_GM', 'RETURNED_BY_FINAL_APPROVER', 'RETURNED'];
  if (!editable.includes(pr.status)) throw Object.assign(new Error('Only draft or returned requests can be edited'), { status: 400 });
  const totals = computeTotals({
    amountBeforeTax: data.amountBeforeTax ?? pr.amountBeforeTax,
    taxAmount: data.taxAmount ?? pr.taxAmount,
    exchangeRate: data.exchangeRate ?? pr.exchangeRate,
  });
  const updated = await prisma.paymentRequest.update({
    where: { id },
    data: {
      description: data.description ?? pr.description,
      businessJustification: data.businessJustification ?? pr.businessJustification,
      categoryId: data.categoryId ?? pr.categoryId,
      beneficiaryId: data.beneficiaryId ?? pr.beneficiaryId,
      paymentMethod: data.paymentMethod ?? pr.paymentMethod,
      bankAccountId: data.bankAccountId ?? pr.bankAccountId,
      dueDate: data.dueDate ? new Date(data.dueDate) : pr.dueDate,
      priority: data.priority ?? pr.priority,
      invoiceNumber: data.invoiceNumber ?? pr.invoiceNumber,
      updatedById: actor?.id,
      ...totals,
    },
  });
  return updated;
}

export async function submitRequest(id, actor) {
  const pr = await prisma.paymentRequest.findUnique({ where: { id } });
  if (!pr) throw Object.assign(new Error('Payment request not found'), { status: 404 });
  const submittable = ['DRAFT', 'RETURNED_BY_FINANCE', 'RETURNED_BY_GM', 'RETURNED_BY_FINAL_APPROVER', 'RETURNED'];
  if (!submittable.includes(pr.status)) throw Object.assign(new Error('Request cannot be submitted from its current status'), { status: 400 });
  if (D(pr.totalAmount).lte(0)) throw Object.assign(new Error('Payment amount must be greater than zero'), { status: 400 });
  const res = await startApproval(id, actor);
  const fresh = await prisma.paymentRequest.findUnique({ where: { id } });
  await notifyT.notifyStage(fresh, fresh.currentStage);
  if (fresh.requesterId && fresh.requesterId !== actor.id) {
    await notifyT.notifyPayment(fresh.requesterId, { pr: fresh, title: 'Payment request submitted' });
  }
  return res;
}

// ── Treasury preparation & verification ──────────────────────────────────────
export async function prepare(id, data, actor) {
  const pr = await prisma.paymentRequest.findUnique({ where: { id } });
  if (!pr) throw Object.assign(new Error('Payment request not found'), { status: 404 });
  if (!['SENT_TO_TREASURY', 'IN_TREASURY_REVIEW'].includes(pr.status)) {
    throw Object.assign(new Error('Only approved payments in the treasury queue can be prepared'), { status: 400 });
  }
  const updated = await prisma.paymentRequest.update({
    where: { id },
    data: {
      status: 'PAYMENT_PREPARED',
      bankAccountId: data.bankAccountId ?? pr.bankAccountId,
      paymentMethod: data.paymentMethod ?? pr.paymentMethod,
      assignedTreasuryOfficerId: actor.id,
      updatedById: actor.id,
    },
  });
  await prisma.paymentStatusHistory.create({
    data: { companyId: pr.companyId, requestId: id, previousStatus: pr.status, newStatus: 'PAYMENT_PREPARED', action: 'PREPARE', userId: actor.id, userRole: actor.role, comment: data.comment },
  });
  await notifyT.notifyStage(updated, 'TREASURY_VERIFICATION');
  return updated;
}

export async function verify(id, decision, actor, comment) {
  const pr = await prisma.paymentRequest.findUnique({ where: { id } });
  if (!pr) throw Object.assign(new Error('Payment request not found'), { status: 404 });
  if (!['PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION'].includes(pr.status)) {
    throw Object.assign(new Error('Only a prepared payment can be verified'), { status: 400 });
  }
  // SoD: the officer who prepared cannot be the sole verifier.
  if (pr.assignedTreasuryOfficerId && pr.assignedTreasuryOfficerId === actor.id) {
    throw Object.assign(new Error('Separation of duties: the preparer cannot verify the same payment.'), { status: 403 });
  }
  if (decision === 'RETURN') {
    if (!String(comment || '').trim()) throw Object.assign(new Error('A comment is required to return a prepared payment.'), { status: 400 });
    const u = await prisma.paymentRequest.update({ where: { id }, data: { status: 'IN_TREASURY_REVIEW', updatedById: actor.id } });
    await prisma.paymentStatusHistory.create({ data: { companyId: pr.companyId, requestId: id, previousStatus: pr.status, newStatus: 'IN_TREASURY_REVIEW', action: 'VERIFY_RETURN', userId: actor.id, userRole: actor.role, comment } });
    return u;
  }
  const u = await prisma.paymentRequest.update({ where: { id }, data: { status: 'READY_FOR_PAYMENT', updatedById: actor.id } });
  await prisma.paymentStatusHistory.create({ data: { companyId: pr.companyId, requestId: id, previousStatus: pr.status, newStatus: 'READY_FOR_PAYMENT', action: 'VERIFY', userId: actor.id, userRole: actor.role, comment } });
  await notifyT.notifyPermissionHolders('treasury.payment.execute', pr.companyId, { pr: u, title: 'Payment ready for execution', email: true });
  return u;
}

// ── Execution & confirmation (partial payments supported) ────────────────────
export async function execute(id, data, actor) {
  return prisma.$transaction(async (tx) => {
    const pr = await tx.paymentRequest.findUnique({ where: { id } });
    if (!pr) throw Object.assign(new Error('Payment request not found'), { status: 404 });
    if (!['READY_FOR_PAYMENT', 'PROCESSING_PAYMENT', 'PARTIALLY_PAID', 'PAYMENT_FAILED'].includes(pr.status)) {
      throw Object.assign(new Error('Payment is not ready for execution'), { status: 400 });
    }
    // SoD: a final approver cannot execute the payment.
    const finalApproved = await tx.paymentApproval.findFirst({ where: { requestId: id, stage: 'FINAL_APPROVAL', decidedById: actor.id, decision: 'APPROVED' } });
    if (finalApproved) throw Object.assign(new Error('Separation of duties: a final approver cannot execute the payment.'), { status: 403 });

    const failed = String(data.status || 'SUCCESS').toUpperCase() === 'FAILED';
    const amt = D(data.paidAmount);
    if (!failed) {
      if (amt.lte(0)) throw Object.assign(new Error('Paid amount must be greater than zero'), { status: 400 });
      const alreadyPaid = D(pr.paidAmount);
      const remaining = D(pr.totalAmount).minus(alreadyPaid);
      if (amt.gt(remaining)) throw Object.assign(new Error('Paid amount exceeds the outstanding balance'), { status: 400 });
    }

    const exec = await tx.paymentExecution.create({
      data: {
        companyId: pr.companyId, requestId: id,
        paymentDate: data.paymentDate ? new Date(data.paymentDate) : new Date(),
        paidAmount: money(failed ? D(0) : amt),
        method: data.method || pr.paymentMethod,
        bankReference: data.bankReference || null,
        transactionReference: data.transactionReference || null,
        mobileMoneyReference: data.mobileMoneyReference || null,
        chequeNumber: data.chequeNumber || null,
        bankCharges: money(D(data.bankCharges)),
        exchangeRate: data.exchangeRate || pr.exchangeRate,
        status: failed ? 'FAILED' : (data.status || 'SUCCESS'),
        receiptUrl: data.receiptUrl || null,
        paidById: actor.id,
        verifiedById: data.verifiedById || null,
        comment: data.comment || null,
      },
    });

    let newStatus;
    let paidTotal = D(pr.paidAmount);
    if (failed) {
      newStatus = 'PAYMENT_FAILED';
    } else {
      paidTotal = paidTotal.plus(amt);
      const fully = paidTotal.gte(D(pr.totalAmount));
      newStatus = fully ? 'PAID' : 'PARTIALLY_PAID';
    }
    const outstanding = D(pr.totalAmount).minus(paidTotal);

    const updated = await tx.paymentRequest.update({
      where: { id },
      data: {
        status: newStatus,
        paidAmount: money(paidTotal),
        outstandingAmount: money(outstanding.lt(0) ? D(0) : outstanding),
        paymentReference: data.bankReference || data.transactionReference || pr.paymentReference,
        paymentDate: failed ? pr.paymentDate : (data.paymentDate ? new Date(data.paymentDate) : new Date()),
        updatedById: actor.id,
      },
    });
    await tx.paymentStatusHistory.create({
      data: { companyId: pr.companyId, requestId: id, previousStatus: pr.status, newStatus, action: failed ? 'PAYMENT_FAILED' : 'EXECUTE', userId: actor.id, userRole: actor.role, comment: data.comment },
    });

    // Reflect payment back onto the source Fine so the fleet Fines board shows PAID.
    if (!failed && newStatus === 'PAID' && pr.sourceRecordType === 'Fine' && pr.sourceRecordId) {
      await tx.fine.update({ where: { id: pr.sourceRecordId }, data: { approvalStatus: 'PAID', status: 'PAID' } }).catch(() => {});
    }

    // Notify requester (no sensitive detail).
    if (updated.requesterId) {
      const title = failed ? 'Payment failed' : (newStatus === 'PAID' ? 'Payment paid' : 'Payment partially paid');
      await notifyT.notifyPayment(updated.requesterId, { pr: updated, title, email: true });
    }
    return { request: updated, execution: exec };
  });
}

// ── Reversal (paid transactions are never deleted) ───────────────────────────
export async function requestReversal(id, data, actor) {
  const pr = await prisma.paymentRequest.findUnique({ where: { id } });
  if (!pr) throw Object.assign(new Error('Payment request not found'), { status: 404 });
  if (!['PAID', 'PARTIALLY_PAID'].includes(pr.status)) throw Object.assign(new Error('Only a paid payment can be reversed'), { status: 400 });
  if (!String(data.reason || '').trim()) throw Object.assign(new Error('A reversal reason is required'), { status: 400 });
  const number = await nextReversalNumber();
  const amount = data.fullReversal === false ? D(data.amountToReverse) : D(pr.paidAmount);
  const rev = await prisma.paymentReversal.create({
    data: {
      companyId: pr.companyId, number, requestId: id,
      requestedById: actor.id, reason: data.reason, reasonCode: data.reasonCode || null,
      amountToReverse: money(amount), fullReversal: data.fullReversal !== false,
      status: 'REQUESTED',
    },
  });
  await prisma.paymentRequest.update({ where: { id }, data: { status: 'REVERSAL_REQUESTED', updatedById: actor.id } });
  await prisma.paymentStatusHistory.create({ data: { companyId: pr.companyId, requestId: id, previousStatus: pr.status, newStatus: 'REVERSAL_REQUESTED', action: 'REVERSAL_REQUEST', userId: actor.id, userRole: actor.role, comment: data.reason } });
  await notifyT.notifyPermissionHolders('treasury.payment.final.approve', pr.companyId, { pr, title: 'Reversal approval required', email: true });
  return rev;
}

export async function recordReversal(reversalId, data, actor) {
  return prisma.$transaction(async (tx) => {
    const rev = await tx.paymentReversal.findUnique({ where: { id: reversalId } });
    if (!rev) throw Object.assign(new Error('Reversal not found'), { status: 404 });
    const pr = await tx.paymentRequest.findUnique({ where: { id: rev.requestId } });
    // SoD: the person reversing must not be the original executor unless authorised.
    const executor = await tx.paymentExecution.findFirst({ where: { requestId: rev.requestId, paidById: actor.id } });
    if (executor && !data.overrideAuthorised) {
      throw Object.assign(new Error('Separation of duties: the original executor cannot record the reversal unless specially authorised.'), { status: 403 });
    }
    const paidTotal = D(pr.paidAmount).minus(D(rev.amountToReverse));
    const updatedRev = await tx.paymentReversal.update({
      where: { id: reversalId },
      data: { status: 'RECORDED', approvedById: data.approvedById || actor.id, approvedAt: new Date(), bankReference: data.bankReference, reversalDate: new Date(), recordedById: actor.id, comment: data.comment },
    });
    await tx.paymentRequest.update({
      where: { id: rev.requestId },
      data: {
        status: 'REVERSED',
        paidAmount: money(paidTotal.lt(0) ? D(0) : paidTotal),
        outstandingAmount: money(D(pr.totalAmount).minus(paidTotal.lt(0) ? D(0) : paidTotal)),
        updatedById: actor.id,
      },
    });
    await tx.paymentStatusHistory.create({ data: { companyId: pr.companyId, requestId: rev.requestId, previousStatus: pr.status, newStatus: 'REVERSED', action: 'REVERSAL_RECORD', userId: actor.id, userRole: actor.role, comment: rev.reason } });
    return updatedRev;
  });
}

export async function cancelRequest(id, actor, comment) {
  const pr = await prisma.paymentRequest.findUnique({ where: { id } });
  if (!pr) throw Object.assign(new Error('Payment request not found'), { status: 404 });
  if (['PAID', 'REVERSED', 'CLOSED'].includes(pr.status)) throw Object.assign(new Error('Paid, reversed or closed payments cannot be cancelled'), { status: 400 });
  if (!String(comment || '').trim()) throw Object.assign(new Error('A comment is required to cancel a payment.'), { status: 400 });
  const u = await prisma.paymentRequest.update({ where: { id }, data: { status: 'CANCELLED', currentStage: null, updatedById: actor.id } });
  await prisma.paymentStatusHistory.create({ data: { companyId: pr.companyId, requestId: id, previousStatus: pr.status, newStatus: 'CANCELLED', action: 'CANCEL', userId: actor.id, userRole: actor.role, comment } });
  return u;
}

export default {
  createRequest, updateRequest, submitRequest, prepare, verify, execute,
  requestReversal, recordReversal, cancelRequest, computeTotals,
};
