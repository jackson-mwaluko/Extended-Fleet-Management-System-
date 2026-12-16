/*
 * Treasury pays a payment request line by line (payment requests phase 3).
 *
 * A request raised on the Payment Requests page has beneficiary lines. Once
 * it is approved and verified by Finance, each unpaid line waits in the
 * Treasury queue on its own (sources.js PAYMENT_REQUEST_LINE), so a bulk
 * request is paid beneficiary by beneficiary: one failed line never holds the
 * others back. A request without lines (raised from a compliance document,
 * an ICT renewal…) is still paid as one item (PAYMENT_REQUEST).
 *
 *   A payment line   paid through the request's own payment (recordPayment):
 *                    the cash leaving the account, the posting, the request's
 *                    paid and outstanding amounts and its status; the line is
 *                    marked paid in the same transaction, with the bank
 *                    reference and the proof of payment.
 *   A funding line   money moved from the paying account into the company's
 *                    own account being funded: a transfer between own
 *                    accounts (posted as a transfer, never an expense), and
 *                    the request's paid amount and status as above.
 *   A failed line    goes back to the queue; the requester is told why.
 *   A reversal       of a line's payment puts the line back to be paid.
 */
import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { recordCashMovement } from '../../controllers/finance/cashController.js';
import { addHistory, recordPayment, requesterIds } from './paymentRequest.service.js';

export const PAYABLE_REQUEST = ['READY_FOR_PAYMENT', 'PARTIALLY_PAID'];
const OPEN_ITEM = ['PENDING', 'PROCESSING'];
const LIVE_BATCH = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'];
const ACCOUNT_METHODS = ['BANK_TRANSFER', 'MOBILE_MONEY', 'INTERNATIONAL_TRANSFER'];
const TREASURY_METHOD = { BANK_TRANSFER: 'BANK_TRANSFER', MOBILE_MONEY: 'MOBILE_MONEY', CHEQUE: 'CHEQUE', CASH: 'CASH', INTERNAL_TRANSFER: 'INTERNAL_TRANSFER', INTERNATIONAL_TRANSFER: 'BANK_TRANSFER', CORPORATE_CARD: 'OTHER' };
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const money = (n, c) => `${c || 'TZS'} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const metaOf = (r) => (r?.riskFlags && typeof r.riskFlags === 'object' && !Array.isArray(r.riskFlags) ? r.riskFlags : {});
const isFunding = (r) => metaOf(r).category === 'ACCOUNT_FUNDING';
const left = (l) => round2(Number(l.amount) - Number(l.paidAmount || 0));

/** A line as a Treasury queue item (pure). */
export function lineShape(l, r) {
  const m = metaOf(r);
  const funding = isFunding(r);
  const open = PAYABLE_REQUEST.includes(r.status) && !r.deletedAt && !['PAID', 'CANCELLED'].includes(l.status);
  return {
    sourceType: 'PAYMENT_REQUEST_LINE', sourceId: l.id, companyId: r.companyId, requestId: r.id, requestUpdatedAt: r.updatedAt, number: `${r.number} · ${l.sequence}`,
    description: [l.purpose || r.description, funding ? 'Account funding' : m.sourceLabel].filter(Boolean).join(' · '), department: m.department || null,
    beneficiary: l.beneficiaryName, approved: Number(l.amount), outstanding: open ? Math.max(0, left(l)) : 0, currency: r.currency,
    dueDate: r.dueDate, priority: m.emergency ? 'EMERGENCY' : (r.priority === 'HIGH' || r.priority === 'URGENT' || r.priority === 'CRITICAL' ? 'URGENT' : 'NORMAL'),
    paymentMethod: TREASURY_METHOD[l.paymentMethod] || 'OTHER', lineMethod: l.paymentMethod,
    bankName: l.bankName || (l.mobileNetwork ? l.mobileNetwork : null), accountNumber: l.accountNumber || l.iban || null, mobileMoneyNumber: l.mobileNumber || null,
    reference: l.reference || r.number,
    link: `/payment-requests?id=${r.id}`, wholeOnly: true,
    // A funding line is a transfer into an own account; cash, cheque and card need no account number.
    requiresAccount: !funding && ACCOUNT_METHODS.includes(l.paymentMethod), toAccountId: funding ? l.fundAccountId : null,
  };
}

/** Requests already in a Treasury payment as a whole (prepared before lines were paid one by one). */
async function wholeInFlight(requestIds) {
  if (!requestIds.length) return new Set();
  const rows = await prisma.paymentBatchItem.findMany({
    where: { sourceType: 'PAYMENT_REQUEST', sourceId: { in: requestIds }, status: { in: OPEN_ITEM }, batch: { status: { in: LIVE_BATCH } } }, select: { sourceId: true },
  }).catch(() => []);
  return new Set(rows.map((x) => x.sourceId));
}

/** Requests (of these) that have beneficiary lines: Treasury pays them line by line. */
export async function requestsWithLines(requestIds) {
  if (!requestIds.length) return new Set();
  const rows = await prisma.paymentRequestLine.findMany({ where: { requestId: { in: requestIds } }, select: { requestId: true } }).catch(() => []);
  return new Set(rows.map((x) => x.requestId));
}

/** The queue: every unpaid line of the approved, verified requests of these companies. */
export async function listLines(companyIds) {
  const requests = await prisma.paymentRequest.findMany({ where: { companyId: { in: companyIds }, status: { in: PAYABLE_REQUEST }, deletedAt: null }, take: 1000 });
  if (!requests.length) return [];
  const whole = await wholeInFlight(requests.map((r) => r.id));
  const byId = new Map(requests.filter((r) => !whole.has(r.id)).map((r) => [r.id, r]));
  if (!byId.size) return [];
  const lines = await prisma.paymentRequestLine.findMany({ where: { requestId: { in: [...byId.keys()] } }, orderBy: [{ requestId: 'asc' }, { sequence: 'asc' }] });
  return lines.map((l) => lineShape(l, byId.get(l.requestId))).filter((o) => o.outstanding > 0.005);
}

async function load(lineId) {
  const l = await prisma.paymentRequestLine.findUnique({ where: { id: String(lineId) } });
  if (!l) return null;
  const r = await prisma.paymentRequest.findUnique({ where: { id: l.requestId } });
  return r ? { l, r } : null;
}

export async function getLine(lineId) {
  const x = await load(lineId);
  if (!x || (await wholeInFlight([x.r.id])).has(x.r.id)) return null;
  const o = lineShape(x.l, x.r);
  return o.outstanding > 0.005 ? o : null;
}

export async function peekLine(lineId) {
  const x = await load(lineId);
  return x ? lineShape(x.l, x.r) : null;
}

const tell = (userIds, { title, message, severity = 'INFO', link }) => Promise.all([...new Set(userIds.filter(Boolean))]
  .map((userId) => notify({ userId, type: 'SYSTEM', severity, title, message, link }).catch(() => null)));

/**
 * Pay a line inside the Treasury confirmation. item: the PaymentBatchItem;
 * p: { user, number, accountId, paidAt, method, reference, bankCharges, receiptKey, receiptUrl, receiptName, finalize }.
 */
export async function payLine(item, user, p) {
  const x = await load(item.sourceId);
  if (!x) throw ApiError.notFound('Payment request line not found');
  const { l, r } = x;
  const amount = round2(item.amount);
  if (!PAYABLE_REQUEST.includes(r.status)) throw ApiError.conflict(`${r.number} is not awaiting payment.`);
  if (amount > left(l) + 0.005) throw ApiError.conflict(`Line ${l.sequence} of ${r.number} has only ${money(left(l), r.currency)} left to pay.`);
  const markLine = async (tx, executionId) => {
    const paid = round2(Number(l.paidAmount || 0) + amount);
    const claimed = await tx.paymentRequestLine.updateMany({ where: { id: l.id, paidAmount: l.paidAmount }, data: {
      paidAmount: paid, status: paid >= Number(l.amount) - 0.005 ? 'PAID' : 'PARTIALLY_PAID', paidAt: p.paidAt, paymentReference: p.reference || null,
    } });
    if (!claimed.count) throw ApiError.conflict('This line was paid by someone else just now.');
    // The proof goes with the line it pays.
    if (p.receiptKey || p.receiptUrl) {
      await tx.paymentSupportingDocument.updateMany({ where: { requestId: r.id, lineId: null, docType: 'PROOF_OF_PAYMENT', ...(p.receiptKey ? { fileKey: p.receiptKey } : { fileUrl: p.receiptUrl }) }, data: { lineId: l.id } });
    }
    await p.finalize?.(tx, executionId);
  };

  let executionId;
  if (isFunding(r)) {
    const to = await prisma.finAccount.findUnique({ where: { id: l.fundAccountId } });
    if (!to || to.companyId !== r.companyId || !to.isActive) throw ApiError.conflict(`${l.beneficiaryName} is no longer an open account of the company.`);
    if (to.id === p.accountId) throw ApiError.badRequest('Pay a funding request from another account than the one being funded.');
    executionId = await prisma.$transaction(async (tx) => {
      const paidNow = round2(Number(r.paidAmount || 0) + amount);
      const leftNow = round2(Number(r.totalAmount) - paidNow);
      const status = leftNow <= 0.005 ? 'PAID' : 'PARTIALLY_PAID';
      const ok = await tx.paymentRequest.updateMany({ where: { id: r.id, paidAmount: r.paidAmount, status: r.status }, data: { paidAmount: paidNow, outstandingAmount: Math.max(0, leftNow), status, paymentDate: p.paidAt, paymentReference: p.reference || r.paymentReference, updatedById: user.id } });
      if (!ok.count) throw ApiError.conflict('The request changed while it was being paid. Try again.');
      const group = crypto.randomUUID();
      const memo = `${r.number} · funding ${to.name} · Treasury ${p.number}`.slice(0, 250);
      const common = { companyId: r.companyId, amount, currency: r.currency, txnDate: p.paidAt, description: memo, reference: p.reference, sourceType: 'TRANSFER', transferGroup: group, userId: user.id };
      await recordCashMovement(tx, { ...common, accountId: p.accountId, direction: 'OUT' });
      await recordCashMovement(tx, { ...common, accountId: to.id, direction: 'IN' });
      // A record of the payment on the request (the journal leaves funding out: the transfer is the posting).
      const ex = await tx.paymentExecution.create({ data: {
        companyId: r.companyId, requestId: r.id, paymentDate: p.paidAt, paidAmount: amount, method: 'INTERNAL_TRANSFER', bankReference: p.reference || null,
        bankCharges: 0, status: 'SUCCESS', receiptKey: p.receiptKey || null, receiptUrl: p.receiptUrl || null, paidById: user.id, comment: `Transfer to ${to.name} · Treasury ${p.number}`,
      } });
      if (p.receiptKey || p.receiptUrl) await tx.paymentSupportingDocument.create({ data: { companyId: r.companyId, requestId: r.id, docType: 'PROOF_OF_PAYMENT', fileName: p.receiptName || 'Proof of transfer', fileKey: p.receiptKey || null, fileUrl: p.receiptUrl || null, status: 'VERIFIED', uploadedById: user.id } });
      await addHistory(tx, { ...r, status }, 'PAYMENT', { from: r.status, to: status, user, comment: `${money(amount, r.currency)} moved to ${to.name}${p.reference ? ` · ref ${p.reference}` : ''} · Treasury ${p.number}` });
      await markLine(tx, ex.id);
      return ex.id;
    });
    await tell(requesterIds(r), { title: `Funded: ${to.name}`, message: `${r.number} · ${money(amount, r.currency)} moved into ${to.name} by Treasury${p.reference ? ` (ref ${p.reference})` : ''}.`, link: `/payment-requests?id=${r.id}` });
  } else {
    const out = await recordPayment(r.id, user, {
      amount, accountId: p.accountId, paymentDate: p.paidAt, method: TREASURY_METHOD[l.paymentMethod] || p.method, reference: p.reference,
      bankCharges: p.bankCharges || 0, receiptKey: p.receiptKey, receiptUrl: p.receiptUrl, receiptName: p.receiptName,
      note: `Line ${l.sequence} · ${l.beneficiaryName} · Treasury ${p.number}`, viaTreasury: true,
    }, markLine);
    executionId = out.execution.id;
  }
  return { executionId };
}

/** The bank refused a line: the requester is told; the line waits in the queue again. */
export async function onLineFailed(item, reason) {
  const x = await load(item.sourceId);
  if (!x) return;
  await tell(requesterIds(x.r), {
    severity: 'WARNING', title: `Payment failed: ${x.r.number}, line ${x.l.sequence}`,
    message: `${x.l.beneficiaryName} · ${money(item.amount, x.r.currency)}: ${reason}. Treasury will try again; check the beneficiary's details if asked.`,
    link: `/payment-requests?id=${x.r.id}`,
  });
}

/** A reversed payment: the line it paid is open again (called in the reversal's transaction). */
export async function reverseLinePayment(tx, { companyId, executionId, reversedAt, reason }) {
  const items = await tx.paymentBatchItem.findMany({ where: { companyId, sourceType: 'PAYMENT_REQUEST_LINE', executionId, status: 'PAID' } });
  for (const item of items) {
    await tx.paymentBatchItem.update({ where: { id: item.id }, data: { status: 'REVERSED', reversedAt, reversalReason: reason } });
    const l = await tx.paymentRequestLine.findUnique({ where: { id: item.sourceId } });
    if (!l) continue;
    const paid = Math.max(0, round2(Number(l.paidAmount || 0) - Number(item.amount)));
    await tx.paymentRequestLine.update({ where: { id: l.id }, data: { paidAmount: paid, status: paid > 0.005 ? 'PARTIALLY_PAID' : 'PENDING', paidAt: paid > 0.005 ? l.paidAt : null } });
  }
  return items.length;
}

/** Per line of a request: its Treasury state and the payments made against it (for the request page). */
export async function lineTracking(requestId) {
  const lines = await prisma.paymentRequestLine.findMany({ where: { requestId }, select: { id: true } });
  if (!lines.length) return new Map();
  const items = await prisma.paymentBatchItem.findMany({
    where: { sourceType: 'PAYMENT_REQUEST_LINE', sourceId: { in: lines.map((l) => l.id) } },
    include: { batch: { select: { id: true, number: true, status: true } } }, orderBy: { createdAt: 'asc' },
  }).catch(() => []);
  const out = new Map(lines.map((l) => [l.id, { treasury: null, payments: [], failures: [] }]));
  for (const i of items) {
    const t = out.get(i.sourceId);
    if (!t) continue;
    if (OPEN_ITEM.includes(i.status) && LIVE_BATCH.includes(i.batch?.status)) {
      t.treasury = { status: i.status === 'PROCESSING' || i.batch.status === 'SUBMITTED' ? 'PROCESSING' : 'SCHEDULED', payment: { id: i.batch.id, number: i.batch.number } };
    }
    if (['PAID', 'REVERSED'].includes(i.status)) t.payments.push({ amount: Number(i.amount), paidAt: i.paidAt, reference: i.reference, payment: i.batch?.number, reversed: i.status === 'REVERSED', reversalReason: i.reversalReason || null });
    if (i.status === 'FAILED') t.failures.push({ at: i.updatedAt || i.createdAt, reason: i.failureReason, payment: i.batch?.number });
  }
  return out;
}
