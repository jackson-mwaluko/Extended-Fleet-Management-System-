/*
 * Payment requests: one queue to Finance for every department.
 *
 * A department (Compliance today; Insurance and others next) asks Finance to
 * pay something, from the record it is about (a compliance document, a
 * policy…). The request
 *   1. follows the company's approval chain for payment requests (the same
 *      engine as trip expenses: amount bands, levels, emergency approvers;
 *      approvals/chain.service.js), the department's own chain if it has one;
 *   2. once approved, waits in Finance's payment queue; Finance checks and
 *      schedules it, then pays it in one or more payments from a bank, cash or
 *      mobile money account (each payment is a cash movement on that account);
 *   3. is posted in the books by journal.service: on approval
 *      Dr <category account> / Cr <payable>, on each payment
 *      Dr <payable> / Cr <bank account>. One posting per document, so nothing
 *      is posted twice.
 *
 * Stored in the PaymentRequest tables (kept from the former Treasury module):
 *   PaymentRequest        the request, amounts paid and outstanding
 *   PaymentStatusHistory  every step (submit, each approval, return, schedule,
 *                         payment, renewal…): the timeline and the source of
 *                         the approval progress
 *   PaymentApproval       each approval decision, for audit
 *   PaymentExecution      each payment (partial payments allowed)
 *   PaymentReversal       a payment taken back
 *   PaymentComment        internal comments between the department and Finance
 *   PaymentSupportingDocument  quotations, invoices, proof of payment
 * `riskFlags` (Json) carries the request's details that have no column: the
 * department, payee, source label, emergency flag and the approval levels it
 * was submitted under.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds } from '../../utils/companyScope.js';
import { recordCashMovement } from '../../controllers/finance/cashController.js';
import { reverseTreasuryLine } from '../treasury/paymentLines.js';
import { assertPeriodOpen, withNumberRetry } from '../finance/guards.js';
import { FINANCE_APPROVE_ROLES, FINANCE_RECORD_ROLES, FINANCE_VERIFY_ROLES } from '../finance/constants.js';
import { assertAdvanceCanReverse, lockSupplierOrder } from '../procurement/paymentTerms.service.js';
import {
  companyUsers, emergencyPeople, escalate, getChain, isEmergency, levelLabel, levelPeople, levelsFor, nameOf,
} from '../approvals/chain.service.js';
import { categoryOf, categoryRow } from './categories.js';
import { TREASURY_OPERATORS, ownRole, treasuryOn } from '../treasury/access.js';

export const IN_APPROVAL = ['SUBMITTED'];
export const AWAITING_PAYMENT = ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID'];
export const POSTED = ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'];
const OPEN = [...IN_APPROVAL, 'RETURNED', ...AWAITING_PAYMENT];
const METHODS = ['BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'CASH', 'INTERNAL_TRANSFER', 'INTERNATIONAL_TRANSFER', 'CORPORATE_CARD', 'OTHER'];
const STEP_ACTIONS = ['APPROVE_STEP', 'APPROVE_EMERGENCY'];
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const money = (amount, currency) => `${currency || 'TZS'} ${Number(amount || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const metaOf = (r) => (r?.riskFlags && typeof r.riskFlags === 'object' && !Array.isArray(r.riskFlags) ? r.riskFlags : {});

/* ── Status, as each department sees it ─────────────────────────────────── */

export const STATUS_LABEL = {
  SUBMITTED: 'Pending approval',
  RETURNED: 'Returned',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  APPROVED: 'Approved – awaiting payment',
  READY_FOR_PAYMENT: 'Approved – payment scheduled',
  PARTIALLY_PAID: 'Partially paid',
  PAID: 'Payment completed',
};
export const RENEWAL_LABEL = {
  RENEWAL_IN_PROGRESS: 'Renewal in progress',
  PENDING_VERIFICATION: 'Pending document verification',
  DOCUMENT_REJECTED: 'Renewed document rejected',
  RENEWED: 'Renewed',
};

/**
 * Where a renewal stands after the money (pure). `history` oldest first;
 * `renewedDoc` the document recorded as the renewal, if any.
 */
export function renewalStage(request, history = [], renewedDoc = null) {
  if (renewedDoc) {
    if (renewedDoc.verificationStatus === 'VERIFIED') return 'RENEWED';
    if (renewedDoc.verificationStatus === 'REJECTED') return 'DOCUMENT_REJECTED';
    return 'PENDING_VERIFICATION';
  }
  if (history.some((h) => h.action === 'RENEWAL_STARTED')) return 'RENEWAL_IN_PROGRESS';
  return null;
}

/** The id of the document recorded as this request's renewal (from its history). */
export const renewedDocumentId = (history = []) => {
  const h = [...history].reverse().find((x) => x.action === 'RENEWAL_RECORDED');
  return h?.comment?.startsWith('document:') ? h.comment.slice('document:'.length) : null;
};

/** The one status to show: the renewal stage once there is one, else the approval / payment status. */
export function displayStatus(request, renewal = null) {
  if (renewal && !['REJECTED', 'CANCELLED'].includes(request.status)) return { code: renewal, label: RENEWAL_LABEL[renewal] };
  return { code: request.status, label: STATUS_LABEL[request.status] || request.status };
}

/** Who has to act next, in words: the approvers, Finance, or the department. */
export function pendingOwner(request, state, renewal = null) {
  if (request.status === 'SUBMITTED' && state?.waitingFor) return { who: state.waitingFor.label, people: state.waitingFor.people || [], action: 'approve' };
  if (request.status === 'RETURNED') return { who: 'Requester', people: [], action: 'fix and resubmit' };
  if (request.status === 'APPROVED') return { who: 'Finance', people: [], action: 'check and schedule' };
  if (['READY_FOR_PAYMENT', 'PARTIALLY_PAID'].includes(request.status)) return { who: 'Finance', people: [], action: 'pay' };
  if (request.status === 'PAID' && metaOf(request).sourceType === 'COMPLIANCE_DOCUMENT') {
    if (!renewal) return { who: 'Compliance', people: [], action: 'renew the document' };
    if (renewal === 'RENEWAL_IN_PROGRESS') return { who: 'Compliance', people: [], action: 'record the renewed document' };
    if (renewal === 'PENDING_VERIFICATION' || renewal === 'DOCUMENT_REJECTED') return { who: 'Compliance Manager', people: [], action: 'verify the renewed document' };
  }
  return null;
}

/* ── Approval progress (the shared chain engine, stored in the history) ── */

function lastSubmitIndex(history) {
  for (let i = history.length - 1; i >= 0; i -= 1) if (history[i].action === 'SUBMIT') return i;
  return -1;
}

/** Levels, approvals so far and who it waits for (pure, before people are looked up). */
export function approvalProgress(request, history = []) {
  const h = [...history].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const s = lastSubmitIndex(h);
  const levels = Array.isArray(metaOf(request).chain) ? metaOf(request).chain : [];
  const steps = (s >= 0 ? h.slice(s + 1) : []).filter((x) => STEP_ACTIONS.includes(x.action));
  const done = Math.min(steps.length, levels.length);
  const approvals = steps.map((x, i) => ({
    step: i + 1, level: levelLabel(levels[Math.min(i, levels.length - 1)] || {}),
    by: x.userId ? { id: x.userId, name: x.userName || null, role: x.userRole || null } : null,
    at: x.createdAt, emergency: x.action === 'APPROVE_EMERGENCY', note: x.comment || null,
  }));
  const current = request.status === 'SUBMITTED' && done < levels.length ? levels[done] : null;
  const submittedAt = s >= 0 ? h[s].createdAt : null;
  return {
    levels: levels.map((l, i) => ({ step: i + 1, label: levelLabel(l), roles: l.roles || [], userIds: l.userIds || [], done: i < done })),
    done, total: levels.length, approvals, submittedAt,
    current, waitingSince: current ? (approvals.length ? approvals[approvals.length - 1].at : submittedAt) : null,
  };
}

async function historyFor(ids) {
  if (!ids.length) return new Map();
  const rows = await prisma.paymentStatusHistory.findMany({ where: { requestId: { in: ids } }, orderBy: { createdAt: 'asc' } });
  const users = [...new Set(rows.map((r) => r.userId).filter(Boolean))];
  const people = users.length ? await prisma.user.findMany({ where: { id: { in: users } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const name = new Map(people.map((u) => [u.id, nameOf(u)]));
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.requestId)) out.set(r.requestId, []);
    out.get(r.requestId).push({ ...r, userName: name.get(r.userId) || null });
  }
  return out;
}

/** Approval states for many requests, with whose turn it is and whether `user` may act. */
export async function paymentStates(requests, user = null, historyMap = null) {
  const hist = historyMap || await historyFor(requests.map((r) => r.id));
  const chains = new Map();
  const chainOf = async (r) => {
    const k = `${r.companyId}|${metaOf(r).department || ''}`;
    if (!chains.has(k)) chains.set(k, await getChain(r.companyId, { kind: 'payment', department: metaOf(r).department || null }));
    return chains.get(k);
  };
  const peopleCache = new Map();
  const out = new Map();
  for (const r of requests) {
    const p = approvalProgress(r, hist.get(r.id) || []);
    const { current, ...st } = p;
    st.waitingFor = null;
    if (current) {
      const k = `${r.companyId}|${JSON.stringify(current)}`;
      if (!peopleCache.has(k)) peopleCache.set(k, await levelPeople(current, r.companyId));
      const people = peopleCache.get(k);
      st.waitingFor = { step: p.done + 1, label: levelLabel(current), people: people.map((u) => ({ id: u.id, name: nameOf(u), role: u.role })) };
      if (user) {
        const chain = await chainOf(r);
        const already = st.approvals.some((a) => a.by?.id === user.id);
        const own = r.createdById === user.id || r.requesterId === user.id;
        const emergency = isEmergency(user, chain) || user.role === 'SUPER_ADMIN';
        st.yourTurn = people.some((u) => u.id === user.id) && !already && !own;
        st.canAct = st.yourTurn || (emergency && (!own || user.role === 'SUPER_ADMIN'));
        st.actsAsEmergency = st.canAct && !st.yourTurn;
      }
    }
    out.set(r.id, st);
  }
  return out;
}

/* ── People to tell ─────────────────────────────────────────────────────── */

async function financeUsers(companyId, roles = FINANCE_RECORD_ROLES) {
  return companyUsers(companyId, roles.filter((r) => r !== 'SUPER_ADMIN')).catch(() => []);
}

const linkOf = (r) => `/finance/payment-requests?id=${r.id}`;
const titleOf = (r) => `${r.number} · ${money(r.totalAmount, r.currency)}`;
const whatOf = (r) => [r.description, metaOf(r).sourceLabel].filter(Boolean).join(' · ');

export async function tell(userIds, r, { title, message, severity = 'INFO', link = linkOf(r) }) {
  for (const userId of [...new Set(userIds.filter(Boolean))]) {
    await notify({ userId, type: 'SYSTEM', severity, title, message, link, groupKey: `payment-request:${r.id}` }).catch(() => null);
  }
}

export const requesterIds = (r) => [r.requesterId, r.createdById];

export async function notifyLevel(r, level, step, total) {
  const people = await levelPeople(level, r.companyId);
  await tell(people.map((u) => u.id).filter((id) => !requesterIds(r).includes(id)), r, {
    severity: 'ACTION_REQUIRED',
    title: `Your approval: payment request (step ${step} of ${total})`,
    message: `${titleOf(r)} · ${whatOf(r)} is waiting for you as ${levelLabel(level)}.`,
    link: '/approvals',
  });
}

/* ── Create, submit, resubmit ───────────────────────────────────────────── */

async function nextRequestNumber(client, date = new Date()) {
  const stem = `PR-${new Date(date).getUTCFullYear()}-`;
  const last = await client.paymentRequest.findFirst({ where: { number: { startsWith: stem } }, orderBy: { number: 'desc' }, select: { number: true } });
  const seq = last ? Number(last.number.slice(stem.length)) + 1 : 1;
  return `${stem}${String(Number.isFinite(seq) ? seq : 1).padStart(5, '0')}`;
}

const actorRole = (u) => u?.role || null;

export async function addHistory(client, r, action, { from = null, to = null, user = null, comment = null } = {}) {
  return client.paymentStatusHistory.create({ data: {
    companyId: r.companyId, requestId: r.id, previousStatus: from, newStatus: to || r.status, action, userId: user?.id || null, userRole: actorRole(user), comment,
  } });
}

/** Snapshot the levels that apply, store them on the request and alert the first level. */
export async function submitToChain(client, r, user) {
  const meta = metaOf(r);
  const chain = await getChain(r.companyId, { kind: 'payment', department: meta.department || null });
  const base = await levelsFor(chain, r.companyId, r.totalAmount, r.currency, new Date());
  const { levels, band } = meta.additional ? escalate(chain, base.band) : { ...base };
  const next = { ...meta, chain: levels, bandUpTo: band.upTo, chainCurrency: chain.currency, escalatedSteps: [] };
  const fresh = await client.paymentRequest.update({ where: { id: r.id }, data: { riskFlags: next, status: 'SUBMITTED' } });
  await addHistory(client, fresh, 'SUBMIT', { from: r.status === 'SUBMITTED' ? null : r.status, to: 'SUBMITTED', user, comment: meta.additional ? 'Additional funds: one approval band higher' : null });
  return { fresh, chain, levels };
}

/**
 * Raise a request from a department's record.
 *   source: { type, id, label, department? }  e.g. COMPLIANCE_DOCUMENT
 *   additional: an extra amount on a record that already had a request
 */
export async function createPaymentRequest({
  companyId, category, source = {}, description, justification = null, amount, currency = 'TZS', dueDate = null,
  payee = null, isEmergency: emergency = false, additional = false, documents = [], actor, idempotencyKey = null, purchaseOrderNumber = null,
  // From the Payment Requests page (services/payments/requestHub.service.js): validated beneficiary lines,
  // the request type, the preferred method, the allocation, a chosen priority, and whether to submit now or keep a draft.
  requestType = 'PAYMENT', lines = null, paymentMethod = null, departmentId = null, costCentreId = null, priority: chosenPriority = null, submit = true, fleetAssets,
}) {
  if (!companyId) throw ApiError.badRequest('Choose a company');
  const cat = categoryOf(category);
  const value = round2(amount);
  if (!(value > 0)) throw ApiError.badRequest('Enter the amount to pay');
  const text = String(description || '').trim();
  if (text.length < 3) throw ApiError.badRequest('Say what the payment is for');
  const due = dueDate ? new Date(dueDate) : null;
  if (due && Number.isNaN(due.getTime())) throw ApiError.badRequest('Enter a valid date it must be paid by');
  const ccy = String(currency || 'TZS').toUpperCase().slice(0, 3);
  const department = source.department || cat.department || 'GENERAL';
  const priority = emergency ? 'CRITICAL' : chosenPriority || (due && due.getTime() - Date.now() < 7 * 864e5 ? 'HIGH' : 'NORMAL');
  const categoryRec = await categoryRow(cat.code);
  const created = await withNumberRetry(() => prisma.$transaction(async (tx) => {
    let additionalFunds = additional;
    if (source.type === 'COMPLIANCE_DOCUMENT') {
      await tx.$queryRaw`SELECT id FROM "ComplianceDocument" WHERE id = ${source.id} AND "companyId" = ${companyId} FOR NO KEY UPDATE`;
      const document = await tx.complianceDocument.findUnique({ where: { id: source.id, companyId }, select: { isCurrent: true } });
      if (!document?.isCurrent) throw ApiError.conflict('Request the renewal payment on the current compliance document.');
      const open = await tx.paymentRequest.findFirst({
        where: { companyId, sourceRecordType: source.type, sourceRecordId: source.id, status: { in: [...OPEN, 'DRAFT', 'PENDING_FINANCE_MANAGER'] }, deletedAt: null },
        select: { number: true },
      });
      if (open && !additional) throw ApiError.conflict(`${open.number} is already open for this document. Request an additional amount if more money is needed.`);
      additionalFunds = Boolean(open);
    }
    const row = await tx.paymentRequest.create({ data: {
      number: await nextRequestNumber(tx), companyId, sourceModule: department === 'COMPLIANCE' ? 'FLEET' : department === 'ICT' ? 'ICT' : 'OTHER', requestType,
      ...(paymentMethod ? { paymentMethod } : {}), departmentId: departmentId || null, costCentreId: costCentreId || null,
      fleetAssets,
      sourceRecordType: source.type || null, sourceRecordId: source.id || null, idempotencyKey,
      requesterId: actor.id, categoryId: categoryRec?.id || null,
      beneficiaryType: department === 'COMPLIANCE' ? 'GOVERNMENT_AUTHORITY' : department === 'INSURANCE' ? 'INSURANCE_COMPANY' : department === 'ICT' || cat.code === 'SUPPLIER_ADVANCE' ? 'SUPPLIER' : 'OTHER',
      description: text.slice(0, 500), businessJustification: justification ? String(justification).slice(0, 2000) : null,
      currency: ccy, baseCurrency: ccy, amountBeforeTax: value, totalAmount: value, baseAmount: value, outstandingAmount: value,
      purchaseOrderNumber: purchaseOrderNumber ? String(purchaseOrderNumber).slice(0, 60) : null,
      dueDate: due, priority, status: 'DRAFT', documentStatus: documents.length ? 'UPLOADED' : 'MISSING',
      riskFlags: {
        department, category: cat.code, payee: payee ? String(payee).slice(0, 200) : null, sourceType: source.type || null,
        sourceLabel: source.label || null, emergency: !!emergency, additional: !!additionalFunds,
        ...(source.type === 'ICT_SUBSCRIPTION' && { ictExpiryBeforeRenewal: source.expiryBeforeRenewal ?? null }),
      },
      createdById: actor.id,
    } });
    await addHistory(tx, row, 'CREATE', { to: 'DRAFT', user: actor });
    const lineIds = await saveLines(tx, row, lines);
    for (const d of documents) {
      if (!d?.fileKey && !d?.fileUrl) continue;
      await tx.paymentSupportingDocument.create({ data: { companyId, requestId: row.id, lineId: d.line ? lineIds[Number(d.line) - 1] || null : null, docType: String(d.docType || 'QUOTATION').slice(0, 60), fileName: String(d.fileName || 'document').slice(0, 200), fileKey: d.fileKey || null, fileUrl: d.fileUrl || null, uploadedById: actor.id } });
    }
    if (!submit) return { fresh: row, chain: null, levels: [] };
    return submitToChain(tx, row, actor);
  }));
  const { fresh, chain, levels } = created;
  if (!submit) {
    await logActivity({ userId: actor.id, action: 'CREATE_DRAFT', entity: 'PaymentRequest', entityId: fresh.id, metadata: { number: fresh.number, amount: value, currency: ccy, type: requestType } }).catch(() => null);
    return fresh;
  }
  await logActivity({ userId: actor.id, action: 'CREATE', entity: 'PaymentRequest', entityId: fresh.id, metadata: { number: fresh.number, amount: value, currency: ccy, category: cat.code, source: source.type, sourceId: source.id, emergency: !!emergency } }).catch(() => null);
  await notifyLevel(fresh, levels[0], 1, levels.length).catch(() => null);
  if (emergency) {
    const people = [...await emergencyPeople(chain, companyId), ...await companyUsers(companyId, ['SUPER_ADMIN'])];
    await tell(people.map((u) => u.id).filter((id) => id !== actor.id), fresh, {
      severity: 'ACTION_REQUIRED', title: `Emergency payment request: ${fresh.number}`,
      message: `${titleOf(fresh)} · ${whatOf(fresh)} is marked emergency. As an emergency approver you can approve it now; that completes its approval.`,
      link: '/approvals',
    }).catch(() => null);
  }
  return fresh;
}

/** Store a request's beneficiary lines (validated by requestLines.validateLines); their ids in order. */
export async function saveLines(tx, r, lines) {
  if (!Array.isArray(lines) || !lines.length) return [];
  const ids = [];
  for (const l of lines) {
    const row = await tx.paymentRequestLine.create({ data: {
      companyId: r.companyId, requestId: r.id, sequence: l.sequence, beneficiaryId: l.beneficiaryId || null, beneficiaryBankAccountId: l.beneficiaryBankAccountId || null,
      beneficiaryName: l.beneficiaryName, beneficiaryType: l.beneficiaryType || null, fundAccountId: l.fundAccountId || null, paymentMethod: l.paymentMethod,
      bankName: l.bankName, branchName: l.branchName, accountName: l.accountName, accountNumber: l.accountNumber, swiftCode: l.swiftCode, iban: l.iban, country: l.country,
      mobileNetwork: l.mobileNetwork, mobileNumber: l.mobileNumber, chequePayee: l.chequePayee, cardReference: l.cardReference,
      amount: l.amount, charges: l.charges, purpose: l.purpose, reference: l.reference, duplicateOf: l.duplicateOf?.length ? l.duplicateOf : undefined,
    } });
    ids.push(row.id);
  }
  return ids;
}

/** Send a draft into its approval chain (the requester), and tell the first level. */
export async function submitDraftRequest(id, user) {
  const r = await loadRequest(id);
  if (r.status !== 'DRAFT') throw ApiError.conflict('Only a draft can be submitted');
  if (!requesterIds(r).includes(user.id) && user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the requester can submit it');
  const { fresh, levels } = await prisma.$transaction((tx) => submitToChain(tx, r, user));
  await logActivity({ userId: user.id, action: 'SUBMIT', entity: 'PaymentRequest', entityId: r.id, metadata: { number: r.number } }).catch(() => null);
  await notifyLevel(fresh, levels[0], 1, levels.length).catch(() => null);
  return fresh;
}

/** The requester fixes a returned request and sends it again (a fresh approval round). */
export async function resubmitPaymentRequest(id, user, changes = {}) {
  const r = await loadRequest(id);
  if (r.status !== 'RETURNED') throw ApiError.conflict('Only a returned request can be resubmitted');
  if (!requesterIds(r).includes(user.id) && user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the requester can resubmit it');
  const data = {};
  if (changes.amount != null) {
    if (r.sourceRecordType === 'PAYMENT_REQUEST_FORM') throw ApiError.badRequest('Payment request amounts come from the saved charges.');
    const v = round2(changes.amount);
    if (!(v > 0)) throw ApiError.badRequest('Enter the amount to pay');
    Object.assign(data, { totalAmount: v, amountBeforeTax: v, baseAmount: v, outstandingAmount: v });
  }
  if (changes.description) data.description = String(changes.description).trim().slice(0, 500);
  if (changes.dueDate) data.dueDate = new Date(changes.dueDate);
  const updated = Object.keys(data).length ? await prisma.paymentRequest.update({ where: { id: r.id }, data }) : r;
  const { fresh, levels } = await prisma.$transaction((tx) => submitToChain(tx, updated, user));
  await notifyLevel(fresh, levels[0], 1, levels.length).catch(() => null);
  return fresh;
}

export async function loadRequest(id, client = prisma) {
  const r = await client.paymentRequest.findUnique({ where: { id: String(id) } });
  if (!r || r.deletedAt) throw ApiError.notFound('Payment request not found');
  return r;
}

/* ── Approve, return, reject, cancel ────────────────────────────────────── */

async function assertCompanyOrNamed(user, r, st) {
  if (user.role === 'SUPER_ADMIN') return;
  const ids = await accessibleCompanyIds(user);
  if (ids === 'ALL' || ids.includes(r.companyId)) return;
  const named = st.waitingFor?.people.some((p) => p.id === user.id);
  const chain = await getChain(r.companyId, { kind: 'payment', department: metaOf(r).department || null });
  if (!named && !isEmergency(user, chain)) throw ApiError.forbidden('No access to this company');
}

export async function approvePaymentRequest(id, user, { note = null, ip = null } = {}) {
  const r = await loadRequest(id);
  if (r.status !== 'SUBMITTED') throw ApiError.conflict('This request is not waiting for approval');
  const st = (await paymentStates([r], user)).get(r.id);
  if (!st.waitingFor) throw ApiError.conflict('This request has passed every approval level');
  if (requesterIds(r).includes(user.id) && user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('You cannot approve a payment you requested yourself');
  await assertCompanyOrNamed(user, r, st);
  if (!st.canAct) {
    const already = st.approvals.some((a) => a.by?.id === user.id);
    throw ApiError.forbidden(already
      ? 'You have already approved an earlier level of this request; the next level needs someone else'
      : `This request is waiting for ${st.waitingFor.label}${st.waitingFor.people.length ? ` (${st.waitingFor.people.map((p) => p.name).join(', ')})` : ''}`);
  }
  const completesEmergency = !!metaOf(r).emergency && !!st.actsAsEmergency;
  const last = completesEmergency || st.done + 1 >= st.total;
  const to = last ? 'APPROVED' : 'SUBMITTED';
  // Guard on updatedAt: two approvers at the same level cannot both land.
  const res = await prisma.paymentRequest.updateMany({ where: { id: r.id, status: 'SUBMITTED', updatedAt: r.updatedAt }, data: { status: to, updatedById: user.id } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this request just now; refresh and try again');
  await addHistory(prisma, r, st.actsAsEmergency ? 'APPROVE_EMERGENCY' : 'APPROVE_STEP', { from: 'SUBMITTED', to, user, comment: note });
  await prisma.paymentApproval.create({ data: {
    companyId: r.companyId, requestId: r.id, stage: last ? 'FINAL_APPROVAL' : 'FINANCE_MANAGER', sequence: st.done + 1,
    decision: 'APPROVED', decidedById: user.id, decidedByRole: user.role, decidedAt: new Date(), comment: note || null, ipAddress: ip,
  } }).catch(() => null);
  if (last) await addHistory(prisma, { ...r, status: 'APPROVED' }, 'APPROVED', { from: 'SUBMITTED', to: 'APPROVED', user, comment: completesEmergency ? 'Approved as an emergency' : null });
  await logActivity({ userId: user.id, action: 'APPROVE', entity: 'PaymentRequest', entityId: r.id, metadata: { step: st.done + 1, of: st.total, to, emergency: !!st.actsAsEmergency }, ipAddress: ip }).catch(() => null);
  const fresh = await loadRequest(r.id);
  if (last) {
    await tell(requesterIds(fresh), fresh, { title: `Payment request approved: ${fresh.number}`, message: `${titleOf(fresh)} · ${whatOf(fresh)} ${completesEmergency ? 'was approved as an emergency' : 'passed every approval level'} and is with Finance for payment.` });
    await tell((await financeUsers(fresh.companyId)).map((u) => u.id), fresh, { severity: 'ACTION_REQUIRED', title: `To pay: ${fresh.number}`, message: `${titleOf(fresh)} · ${whatOf(fresh)}${fresh.dueDate ? ` · due ${fresh.dueDate.toISOString().slice(0, 10)}` : ''}${metaOf(fresh).emergency ? ' · EMERGENCY' : ''}` });
    if (completesEmergency) {
      const skipped = st.levels.slice(st.done); // the level it was waiting at and every one after
      for (const l of skipped) {
        const people = await levelPeople({ roles: l.roles, userIds: l.userIds }, fresh.companyId);
        await tell(people.map((u) => u.id).filter((x) => x !== user.id), fresh, { title: 'Emergency payment approved: for your review', message: `${titleOf(fresh)} · ${whatOf(fresh)} was approved as an emergency by ${user.firstName || 'an emergency approver'} before it reached ${l.label}.`, link: linkOf(fresh) });
      }
    }
  } else {
    const lvl = st.levels[st.done + 1];
    if (lvl) await notifyLevel(fresh, { roles: lvl.roles, userIds: lvl.userIds }, st.done + 2, st.total);
    // The requester follows each step: who approved, and where it goes next.
    await tell(requesterIds(fresh).filter((x) => x !== user.id), fresh, {
      title: `Approved at step ${st.done + 1} of ${st.total}: ${fresh.number}`,
      message: `${titleOf(fresh)} · approved by ${user.firstName || 'an approver'}${st.actsAsEmergency ? ' (emergency)' : ''}${lvl ? `; now with ${lvl.label}` : ''}.`,
    }).catch(() => null);
  }
  return fresh;
}

export async function returnPaymentRequest(id, user, { reject = false, reason = null, ip = null } = {}) {
  const r = await loadRequest(id);
  if (r.status !== 'SUBMITTED') throw ApiError.conflict('This request is not waiting for approval');
  const why = String(reason || '').trim() || null;
  if (reject && !why) throw ApiError.badRequest('Give a reason when rejecting a payment request');
  const st = (await paymentStates([r], user)).get(r.id);
  const chain = await getChain(r.companyId, { kind: 'payment', department: metaOf(r).department || null });
  const atLevel = st.waitingFor?.people.some((p) => p.id === user.id);
  if (!(atLevel || isEmergency(user, chain) || user.role === 'SUPER_ADMIN')) throw ApiError.forbidden(st.waitingFor ? `Only ${st.waitingFor.label} can return or reject it at this step` : 'Not allowed');
  const to = reject ? 'REJECTED' : 'RETURNED';
  const res = await prisma.paymentRequest.updateMany({ where: { id: r.id, status: 'SUBMITTED', updatedAt: r.updatedAt }, data: { status: to, updatedById: user.id } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this request just now; refresh and try again');
  await addHistory(prisma, r, reject ? 'REJECT' : 'RETURN', { from: 'SUBMITTED', to, user, comment: why });
  await prisma.paymentApproval.create({ data: { companyId: r.companyId, requestId: r.id, stage: 'FINANCE_MANAGER', sequence: st.done + 1, decision: reject ? 'REJECTED' : 'RETURNED', decidedById: user.id, decidedByRole: user.role, decidedAt: new Date(), comment: why, ipAddress: ip } }).catch(() => null);
  await logActivity({ userId: user.id, action: reject ? 'REJECT' : 'RETURN', entity: 'PaymentRequest', entityId: r.id, metadata: { reason: why }, ipAddress: ip }).catch(() => null);
  const fresh = await loadRequest(r.id);
  await tell(requesterIds(fresh), fresh, { severity: 'ACTION_REQUIRED', title: reject ? `Payment request rejected: ${fresh.number}` : `Payment request returned: ${fresh.number}`, message: `${titleOf(fresh)} · ${whatOf(fresh)}${why ? `: ${why}` : ''}` });
  return fresh;
}

/** Withdraw a request that has not been paid (by the requester, or Finance management). */
export async function cancelPaymentRequest(id, user, { reason = null } = {}) {
  const r = await loadRequest(id);
  if (!OPEN.includes(r.status)) throw ApiError.conflict('This request is already closed');
  if (Number(r.paidAmount) > 0) throw ApiError.conflict('Part of it is paid: reverse the payments first');
  const mayCancel = requesterIds(r).includes(user.id) || FINANCE_APPROVE_ROLES.includes(user.role);
  if (!mayCancel) throw ApiError.forbidden('Only the requester or Finance management can cancel it');
  const why = String(reason || '').trim();
  if (!why) throw ApiError.badRequest('Give a reason for cancelling');
  const res = await prisma.paymentRequest.updateMany({ where: { id: r.id, status: r.status, updatedAt: r.updatedAt }, data: { status: 'CANCELLED', outstandingAmount: 0, updatedById: user.id } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this request just now; refresh and try again');
  // Cancelling an approved request takes it back out of the payables (journal: CANCEL reverses the approval).
  await addHistory(prisma, r, 'CANCEL', { from: r.status, to: 'CANCELLED', user, comment: why });
  const fresh = await loadRequest(r.id);
  await tell([...requesterIds(fresh), ...(POSTED.includes(r.status) ? (await financeUsers(fresh.companyId)).map((u) => u.id) : [])].filter((x) => x !== user.id), fresh, { title: `Payment request cancelled: ${fresh.number}`, message: `${titleOf(fresh)} · ${why}` });
  return fresh;
}

/* ── Finance: check & schedule, pay, reverse ────────────────────────────── */

export async function schedulePaymentRequest(id, user, { payOn = null, paymentMethod = null, note = null } = {}) {
  if (!FINANCE_VERIFY_ROLES.includes(user.role)) throw ApiError.forbidden('Only Finance can check and schedule payments');
  const r = await loadRequest(id);
  if (!['APPROVED', 'READY_FOR_PAYMENT'].includes(r.status)) throw ApiError.conflict('Only an approved, unpaid request can be scheduled');
  const when = payOn ? new Date(payOn) : (r.dueDate || new Date());
  if (Number.isNaN(when.getTime())) throw ApiError.badRequest('Enter the date it will be paid');
  const method = paymentMethod ? String(paymentMethod).toUpperCase() : r.paymentMethod;
  if (!METHODS.includes(method)) throw ApiError.badRequest(`Payment method must be one of ${METHODS.join(', ')}`);
  const changed = await prisma.paymentRequest.updateMany({ where: { id: r.id, status: r.status, paidAmount: r.paidAmount }, data: { status: 'READY_FOR_PAYMENT', dueDate: when, paymentMethod: method, assignedTreasuryOfficerId: user.id, updatedById: user.id } });
  if (!changed.count) throw ApiError.conflict('The request changed while it was being scheduled. Refresh and try again.');
  await addHistory(prisma, r, 'SCHEDULE', { from: r.status, to: 'READY_FOR_PAYMENT', user, comment: [`Payment on ${when.toISOString().slice(0, 10)}`, note].filter(Boolean).join(' · ') });
  const fresh = await loadRequest(r.id);
  const viaTreasury = await treasuryOn(r.companyId);
  await tell(requesterIds(fresh), fresh, { title: `Payment scheduled: ${fresh.number}`, message: `${titleOf(fresh)} · ${viaTreasury ? 'Verified by Finance; Treasury will pay' : 'Finance will pay'} on ${when.toISOString().slice(0, 10)}.` });
  // Treasury: a verified payment is now in its queue.
  if (viaTreasury) {
    const officers = await companyUsers(r.companyId, TREASURY_OPERATORS.filter((x) => x !== 'SUPER_ADMIN')).catch(() => []);
    await tell(officers.map((u) => u.id), fresh, { title: `To pay: ${fresh.number}`, message: `${titleOf(fresh)} · ${whatOf(fresh)} is verified and waiting in the Treasury queue (pay by ${when.toISOString().slice(0, 10)}).`, link: '/treasury/queue' });
  }
  return fresh;
}

/**
 * Record a payment, whole or part. Writes the cash movement on the account it
 * was paid from; the request is Partially paid until nothing is outstanding.
 */
export async function recordPayment(id, user, { amount, accountId, paymentDate = null, method = null, reference = null, bankCharges = 0, receiptKey = null, receiptUrl = null, receiptName = null, note = null, viaTreasury = false }, finalizeTreasuryLine) {
  if (viaTreasury ? !TREASURY_OPERATORS.includes(ownRole(user)) : !FINANCE_RECORD_ROLES.includes(user.role)) throw ApiError.forbidden(viaTreasury ? 'Only Treasury executes payments' : 'Only Finance records payments');
  const r = await loadRequest(id);
  // With the Treasury module on, Finance verifies and Treasury pays (from its queue).
  if (!viaTreasury && await treasuryOn(r.companyId)) throw ApiError.conflict('Treasury pays this company\'s payments. Once verified and scheduled, the request waits in the Treasury queue.');
  if (!AWAITING_PAYMENT.includes(r.status)) throw ApiError.conflict(r.status === 'SUBMITTED' ? 'This request is still waiting for approval' : 'This request is not awaiting payment');
  // Funding an own account is a transfer between own accounts, not a payment to a payee.
  if (metaOf(r).category === 'ACCOUNT_FUNDING') throw ApiError.conflict('An account funding request is paid by Treasury as a transfer between the company\'s own accounts, not as a payment.');
  const value = round2(amount);
  const outstanding = round2(r.outstandingAmount);
  if (!(value > 0)) throw ApiError.badRequest('Enter the amount paid');
  if (value > outstanding + 0.005) throw ApiError.badRequest(`Only ${money(outstanding, r.currency)} is outstanding`);
  if (!accountId) throw ApiError.badRequest('Choose the bank, cash or mobile money account it was paid from');
  const when = paymentDate ? new Date(paymentDate) : new Date();
  if (Number.isNaN(when.getTime()) || when.getTime() > Date.now() + 864e5) throw ApiError.badRequest('Enter the date it was paid (not in the future)');
  const how = String(method || r.paymentMethod || 'BANK_TRANSFER').toUpperCase();
  if (!METHODS.includes(how)) throw ApiError.badRequest(`Payment method must be one of ${METHODS.join(', ')}`);
  const charges = round2(bankCharges);
  if (charges < 0) throw ApiError.badRequest('Bank charges cannot be negative');
  await assertPeriodOpen(r.companyId, when);
  const paid = round2(Number(r.paidAmount) + value);
  const left = round2(Number(r.totalAmount) - paid);
  const to = left <= 0.005 ? 'PAID' : 'PARTIALLY_PAID';
  const execution = await prisma.$transaction(async (tx) => {
    if (r.purchaseOrderNumber && metaOf(r).category === 'SUPPLIER_ADVANCE') await lockSupplierOrder(tx, r.companyId, r.purchaseOrderNumber);
    // Only if nothing was paid in between (two clerks paying at once).
    const ok = await tx.paymentRequest.updateMany({ where: { id: r.id, paidAmount: r.paidAmount, status: r.status }, data: { paidAmount: paid, outstandingAmount: Math.max(0, left), status: to, paymentDate: when, paymentReference: reference || r.paymentReference, updatedById: user.id } });
    if (!ok.count) throw ApiError.conflict('Someone recorded a payment on this request just now; refresh and try again');
    const ex = await tx.paymentExecution.create({ data: {
      companyId: r.companyId, requestId: r.id, paymentDate: when, paidAmount: value, method: how, bankReference: reference || null, bankCharges: charges,
      status: 'SUCCESS', receiptKey, receiptUrl, paidById: user.id, comment: note || null,
    } });
    await recordCashMovement(tx, { companyId: r.companyId, accountId, direction: 'OUT', amount: value, currency: r.currency, txnDate: when, description: `${r.number} · ${r.description}`.slice(0, 250), reference, sourceType: 'PAYMENT_REQUEST', sourceId: ex.id, userId: user.id });
    if (charges > 0) await recordCashMovement(tx, { companyId: r.companyId, accountId, direction: 'OUT', amount: charges, currency: r.currency, txnDate: when, description: `Bank charges · ${r.number}`, reference, sourceType: 'PAYMENT_REQUEST_CHARGES', sourceId: ex.id, userId: user.id });
    if (receiptKey || receiptUrl) await tx.paymentSupportingDocument.create({ data: { companyId: r.companyId, requestId: r.id, docType: 'PROOF_OF_PAYMENT', fileName: receiptName || 'Proof of payment', fileKey: receiptKey, fileUrl: receiptUrl, status: 'VERIFIED', uploadedById: user.id } });
    await addHistory(tx, { ...r, status: to }, 'PAYMENT', { from: r.status, to, user, comment: `${money(value, r.currency)} paid${reference ? ` · ref ${reference}` : ''}${note ? ` · ${note}` : ''}` });
    await finalizeTreasuryLine?.(tx, ex.id);
    return ex;
  });
  await logActivity({ userId: user.id, action: 'PAY', entity: 'PaymentRequest', entityId: r.id, metadata: { amount: value, accountId, executionId: execution.id, status: to } }).catch(() => null);
  const fresh = await loadRequest(r.id);
  // An ICT renewal paid in full moves its subscription on one billing cycle.
  if (to === 'PAID' && fresh.sourceRecordType === 'ICT_SUBSCRIPTION') await import('../ict/renewals.service.js').then((m) => m.onRenewalPaid(fresh)).catch(() => null);
  await tell(requesterIds(fresh), fresh, {
    title: to === 'PAID' ? `Paid: ${fresh.number}` : `Part paid: ${fresh.number}`,
    message: `${money(value, fresh.currency)} paid on ${when.toISOString().slice(0, 10)}${reference ? ` (ref ${reference})` : ''}. ${to === 'PAID' ? 'Payment completed.' : `${money(fresh.outstandingAmount, fresh.currency)} still to pay.`}${receiptKey || receiptUrl ? ' Proof of payment attached.' : ''}`,
  });
  return { request: fresh, execution };
}

/** Take a recorded payment back (wrong amount, bounced transfer). */
export async function reversePayment(executionId, user, { reason }) {
  if (!FINANCE_APPROVE_ROLES.includes(user.role)) throw ApiError.forbidden('Only Finance management can reverse a payment');
  const why = String(reason || '').trim();
  if (why.length < 3) throw ApiError.badRequest('Give the reason for reversing the payment');
  const ex = await prisma.paymentExecution.findUnique({ where: { id: String(executionId) } });
  if (!ex) throw ApiError.notFound('Payment not found');
  if (ex.status !== 'SUCCESS') throw ApiError.conflict('This payment is already reversed');
  const original = await loadRequest(ex.requestId);
  if (metaOf(original).category === 'ACCOUNT_FUNDING') throw ApiError.conflict('A funding payment was a transfer between the company\'s own accounts: move the money back with a transfer instead of reversing it.');
  const now = new Date();
  const previousStatus = await prisma.$transaction(async (tx) => {
    const orderNumber = metaOf(original).category === 'SUPPLIER_ADVANCE' ? original.purchaseOrderNumber : null;
    if (orderNumber) await lockSupplierOrder(tx, original.companyId, orderNumber);
    await tx.$queryRaw`SELECT id FROM "PaymentRequest" WHERE id = ${ex.requestId} FOR UPDATE`;
    const ok = await tx.paymentExecution.updateMany({ where: { id: ex.id, status: 'SUCCESS' }, data: { status: 'REVERSED', comment: [ex.comment, `Reversed: ${why}`].filter(Boolean).join(' · ') } });
    if (!ok.count) throw ApiError.conflict('This payment is already reversed');
    const r = await loadRequest(ex.requestId, tx);
    await assertPeriodOpen(r.companyId, now, tx);
    if (orderNumber) await assertAdvanceCanReverse(tx, r.companyId, orderNumber, ex.paidAmount);
    const movements = await tx.finCashTransaction.findMany({ where: { sourceId: ex.id, sourceType: { in: ['PAYMENT_REQUEST', 'PAYMENT_REQUEST_CHARGES'] } } });
    const paid = round2(Number(r.paidAmount) - Number(ex.paidAmount));
    const to = paid <= 0.005 ? (r.dueDate && r.status !== 'APPROVED' ? 'READY_FOR_PAYMENT' : 'APPROVED') : 'PARTIALLY_PAID';
    await tx.paymentRequest.update({ where: { id: r.id }, data: { paidAmount: Math.max(0, paid), outstandingAmount: round2(Number(r.totalAmount) - Math.max(0, paid)), status: to, updatedById: user.id } });
    await tx.paymentReversal.create({ data: { companyId: r.companyId, number: `${r.number}-R${ex.id.slice(-6).toUpperCase()}`, requestId: r.id, executionId: ex.id, requestedById: user.id, reason: why, amountToReverse: ex.paidAmount, fullReversal: true, status: 'RECORDED', approvedById: user.id, approvedAt: now, reversalDate: now, recordedById: user.id } });
    for (const m of movements) {
      await recordCashMovement(tx, { companyId: r.companyId, accountId: m.accountId, direction: 'IN', amount: m.amount, currency: m.currency, txnDate: now, description: `Reversal · ${m.description}`.slice(0, 250), reference: m.reference, sourceType: 'REVERSAL', sourceId: m.id, userId: user.id });
    }
    await reverseTreasuryLine(tx, { companyId: r.companyId, sourceType: 'PAYMENT_REQUEST', sourceId: r.id, executionId: ex.id, reversedAt: now, reason: why });
    // Paid line by line: the line this payment paid is open again.
    await (await import('./requestLinePayment.js')).reverseLinePayment(tx, { companyId: r.companyId, executionId: ex.id, reversedAt: now, reason: why });
    await addHistory(tx, { ...r, status: to }, 'PAYMENT_REVERSED', { from: r.status, to, user, comment: `${money(ex.paidAmount, r.currency)} reversed: ${why}` });
    return r.status;
  });
  const fresh = await loadRequest(ex.requestId);
  if (previousStatus === 'PAID' && fresh.sourceRecordType === 'ICT_SUBSCRIPTION') await import('../ict/renewals.service.js').then((m) => m.onRenewalPaymentReversed(fresh)).catch(() => null);
  await tell(requesterIds(fresh), fresh, { severity: 'WARNING', title: `Payment reversed: ${fresh.number}`, message: `${money(ex.paidAmount, fresh.currency)} was reversed: ${why}. ${money(fresh.outstandingAmount, fresh.currency)} is outstanding again.` });
  return fresh;
}

/* ── Comments and documents ─────────────────────────────────────────────── */

export async function addComment(id, user, { body }) {
  const r = await loadRequest(id);
  const text = String(body || '').trim();
  if (!text) throw ApiError.badRequest('Write a comment');
  const row = await prisma.paymentComment.create({ data: { companyId: r.companyId, requestId: r.id, userId: user.id, userRole: user.role, body: text.slice(0, 4000), isInternal: true } });
  // Tell the other side: Finance hears from the department and the department from Finance.
  const fromRequester = requesterIds(r).includes(user.id);
  const others = fromRequester ? (await financeUsers(r.companyId)).map((u) => u.id) : requesterIds(r);
  await tell(others.filter((x) => x !== user.id), r, { title: `Comment on ${r.number}`, message: `${user.firstName || 'Someone'}: ${text.slice(0, 160)}` });
  return row;
}

export async function addDocument(id, user, { docType = 'SUPPORTING', fileKey = null, fileUrl = null, fileName = null }) {
  const r = await loadRequest(id);
  if (!fileKey && !fileUrl) throw ApiError.badRequest('Upload the document first');
  const row = await prisma.paymentSupportingDocument.create({ data: { companyId: r.companyId, requestId: r.id, docType: String(docType).slice(0, 60), fileName: String(fileName || 'document').slice(0, 200), fileKey, fileUrl, uploadedById: user.id } });
  if (r.documentStatus === 'MISSING') await prisma.paymentRequest.update({ where: { id: r.id }, data: { documentStatus: 'UPLOADED' } }).catch(() => null);
  return row;
}

/* ── Renewal after payment (Compliance) ─────────────────────────────────── */

/** Compliance has sent the paid renewal to the authority. */
export async function markRenewalStarted(id, user, { note = null } = {}) {
  const r = await loadRequest(id);
  if (metaOf(r).sourceType !== 'COMPLIANCE_DOCUMENT') throw ApiError.badRequest('This request is not a document renewal');
  if (!['PARTIALLY_PAID', 'PAID', 'APPROVED', 'READY_FOR_PAYMENT'].includes(r.status)) throw ApiError.conflict('Start the renewal once the request is approved');
  await addHistory(prisma, r, 'RENEWAL_STARTED', { user, comment: note || 'Submitted to the authority' });
  return loadRequest(r.id);
}

/** A renewed document was recorded for `sourceId`: link it to the open renewal requests. */
export async function recordRenewal(sourceType, sourceId, newDocumentId, user) {
  if (!sourceId) return 0;
  const open = await prisma.paymentRequest.findMany({ where: { sourceRecordType: sourceType, sourceRecordId: String(sourceId), status: { in: [...POSTED, 'SUBMITTED'] }, deletedAt: null } }).catch(() => []);
  for (const r of open) {
    await addHistory(prisma, r, 'RENEWAL_RECORDED', { user, comment: `document:${newDocumentId}` }).catch(() => null);
    // Later requests (renewal fee top-ups) follow the renewed document.
    await prisma.paymentRequest.update({ where: { id: r.id }, data: { sourceRecordId: newDocumentId } }).catch(() => null);
  }
  if (open.length) {
    const finance = open[0] ? (await financeUsers(open[0].companyId)).map((u) => u.id) : [];
    for (const r of open) await tell([...requesterIds(r), ...finance].filter((x) => x !== user?.id), r, { title: `Renewed: ${r.number}`, message: `${whatOf(r)}: the renewed document is recorded and waits for verification.` });
  }
  return open.length;
}

/* ── Reading ────────────────────────────────────────────────────────────── */

/** Requests with their state, status to show, renewal stage and who acts next. */
export async function describeRequests(rows, user = null) {
  if (!rows.length) return [];
  const hist = await historyFor(rows.map((r) => r.id));
  const states = await paymentStates(rows, user, hist);
  const renewedIds = rows.map((r) => renewedDocumentId(hist.get(r.id) || [])).filter(Boolean);
  const renewed = renewedIds.length ? await prisma.complianceDocument.findMany({ where: { id: { in: renewedIds } }, select: { id: true, verificationStatus: true, expiryDate: true, number: true } }).catch(() => []) : [];
  const doc = new Map(renewed.map((d) => [d.id, d]));
  const people = [...new Set(rows.flatMap((r) => [r.requesterId, r.createdById]).filter(Boolean))];
  const users = people.length ? await prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const name = new Map(users.map((u) => [u.id, nameOf(u)]));
  return rows.map((r) => {
    const h = hist.get(r.id) || [];
    const renewedDoc = doc.get(renewedDocumentId(h)) || null;
    const renewal = renewalStage(r, h, renewedDoc);
    const st = states.get(r.id);
    const meta = metaOf(r);
    return {
      id: r.id, kind: 'PAYMENT_REQUEST', number: r.number, companyId: r.companyId, status: r.status,
      display: displayStatus(r, renewal), renewal, renewedDocument: renewedDoc,
      department: meta.department || null, category: meta.category || null, payee: meta.payee || null,
      source: { type: r.sourceRecordType, id: r.sourceRecordId, label: meta.sourceLabel || null },
      description: r.description, justification: r.businessJustification,
      amount: Number(r.totalAmount), paidAmount: Number(r.paidAmount), outstandingAmount: Number(r.outstandingAmount), currency: r.currency,
      dueDate: r.dueDate, priority: r.priority, isEmergency: !!meta.emergency, additional: !!meta.additional,
      paymentMethod: r.paymentMethod, paymentDate: r.paymentDate,
      createdAt: r.createdAt, createdBy: r.requesterId ? { id: r.requesterId, name: name.get(r.requesterId) || null } : null,
      overdue: !!r.dueDate && AWAITING_PAYMENT.includes(r.status) && new Date(r.dueDate) < new Date(),
      pendingOwner: pendingOwner(r, st, renewal),
      ...st,
    };
  });
}

/** One request with its timeline (history, comments, payments, documents). */
export async function requestDetail(id, user) {
  const r = await loadRequest(id);
  const [described] = await describeRequests([r], user);
  // Where Treasury pays: its status (scheduled, processing, failed…) for the department to see.
  described.treasury = await import('../treasury/treasury.service.js').then((m) => m.statusFor('PAYMENT_REQUEST', r.id)).catch(() => null);
  const [history, comments, executions, documents, reversals] = await Promise.all([
    historyFor([r.id]).then((m) => m.get(r.id) || []),
    prisma.paymentComment.findMany({ where: { requestId: r.id }, orderBy: { createdAt: 'asc' } }),
    prisma.paymentExecution.findMany({ where: { requestId: r.id }, orderBy: { paymentDate: 'asc' } }),
    prisma.paymentSupportingDocument.findMany({ where: { requestId: r.id }, orderBy: { createdAt: 'asc' } }),
    prisma.paymentReversal.findMany({ where: { requestId: r.id }, orderBy: { createdAt: 'asc' } }),
  ]);
  const commenters = [...new Set(comments.map((c) => c.userId).filter(Boolean))];
  const users = commenters.length ? await prisma.user.findMany({ where: { id: { in: commenters } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const name = new Map(users.map((u) => [u.id, nameOf(u)]));
  const cash = executions.length ? await prisma.finCashTransaction.findMany({ where: { sourceType: 'PAYMENT_REQUEST', sourceId: { in: executions.map((e) => e.id) } }, include: { account: { select: { name: true } } } }) : [];
  const accountOf = new Map(cash.map((c) => [c.sourceId, c.account?.name || null]));
  const timeline = [
    ...history.map((h) => ({ at: h.createdAt, type: 'STEP', action: h.action, status: h.newStatus, by: h.userName, role: h.userRole, text: h.comment && !h.comment.startsWith('document:') ? h.comment : null })),
    ...comments.map((c) => ({ at: c.createdAt, type: 'COMMENT', by: name.get(c.userId) || null, role: c.userRole, text: c.body })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  return {
    ...described, timeline, documents,
    payments: executions.map((e) => ({ id: e.id, date: e.paymentDate, amount: Number(e.paidAmount), method: e.method, reference: e.bankReference, charges: Number(e.bankCharges), status: e.status, account: accountOf.get(e.id) || null, receiptKey: e.receiptKey, receiptUrl: e.receiptUrl, note: e.comment })),
    reversals,
  };
}

/** Requests for a record (a compliance document and the documents it was renewed from). */
export async function requestsForSource(sourceType, sourceIds, user) {
  const ids = [...new Set((Array.isArray(sourceIds) ? sourceIds : [sourceIds]).filter(Boolean).map(String))];
  if (!ids.length) return [];
  const rows = await prisma.paymentRequest.findMany({ where: { sourceRecordType: sourceType, sourceRecordId: { in: ids }, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 50 });
  return describeRequests(rows, user);
}

const QUEUE = {
  approval: { status: { in: IN_APPROVAL } },
  topay: { status: { in: ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID'] } },
  scheduled: { status: 'READY_FOR_PAYMENT' },
  paid: { status: 'PAID' },
  closed: { status: { in: ['REJECTED', 'CANCELLED'] } },
  returned: { status: 'RETURNED' },
};

/** Finance's queue (and a department's own list): filtered, newest first. */
export async function listRequests(companyWhere, { queue = 'topay', department = null, search = null, mine = null, take = 200 } = {}) {
  const where = { ...companyWhere, deletedAt: null, ...(QUEUE[queue] || {}) };
  if (department) where.riskFlags = { path: ['department'], equals: department };
  if (mine) where.OR = [{ requesterId: mine }, { createdById: mine }];
  if (search) {
    const q = String(search).trim();
    where.AND = [{ OR: [{ number: { contains: q, mode: 'insensitive' } }, { description: { contains: q, mode: 'insensitive' } }] }];
  }
  const orderBy = queue === 'topay' || queue === 'scheduled' ? [{ priority: 'desc' }, { dueDate: 'asc' }, { createdAt: 'asc' }] : [{ createdAt: 'desc' }];
  return prisma.paymentRequest.findMany({ where, orderBy, take: Math.min(500, take) });
}

/** Counts and totals per queue, for the page header. */
export async function queueSummary(companyWhere) {
  const rows = await prisma.paymentRequest.groupBy({ by: ['status', 'currency'], where: { ...companyWhere, deletedAt: null }, _count: { _all: true }, _sum: { outstandingAmount: true, totalAmount: true } }).catch(() => []);
  const sum = (statuses) => {
    const sel = rows.filter((r) => statuses.includes(r.status));
    const byCcy = {};
    for (const r of sel) byCcy[r.currency] = round2((byCcy[r.currency] || 0) + Number(r._sum.outstandingAmount || 0));
    return { count: sel.reduce((s, r) => s + r._count._all, 0), outstanding: byCcy };
  };
  const overdue = await prisma.paymentRequest.count({ where: { ...companyWhere, deletedAt: null, status: { in: AWAITING_PAYMENT }, dueDate: { lt: new Date() } } }).catch(() => 0);
  return { approval: sum(IN_APPROVAL), topay: sum(AWAITING_PAYMENT), scheduled: sum(['READY_FOR_PAYMENT']), paid: sum(['PAID']), returned: sum(['RETURNED']), overdue };
}

/** Inbox items (the approvals page) for payment requests waiting in their chain. */
export async function paymentInbox(user, { companyId = null } = {}) {
  const where = { status: 'SUBMITTED', deletedAt: null, ...(companyId ? { companyId } : {}) };
  const rows = await prisma.paymentRequest.findMany({ where, orderBy: { createdAt: 'asc' }, take: 300 });
  return (await describeRequests(rows, user)).filter((x) => x.waitingFor);
}

/* ── Sweep: escalate waiting approvals, chase overdue payments ──────────── */

export async function runPaymentRequestSweep({ now = new Date() } = {}) {
  const out = { escalated: 0, overdue: 0 };
  try {
    const waiting = await prisma.paymentRequest.findMany({ where: { status: 'SUBMITTED', deletedAt: null }, take: 500 });
    const hist = await historyFor(waiting.map((r) => r.id));
    for (const r of waiting) {
      const chain = await getChain(r.companyId, { kind: 'payment', department: metaOf(r).department || null });
      const hours = Number(chain.escalateAfterHours || 0);
      if (!(hours > 0)) continue;
      const p = approvalProgress(r, hist.get(r.id) || []);
      if (!p.current || !p.waitingSince) continue;
      const step = p.done + 1;
      const meta = metaOf(r);
      if ((meta.escalatedSteps || []).includes(step)) continue;
      if (now - new Date(p.waitingSince) < hours * 36e5) continue;
      await prisma.paymentRequest.update({ where: { id: r.id }, data: { riskFlags: { ...meta, escalatedSteps: [...(meta.escalatedSteps || []), step] } } });
      await addHistory(prisma, r, 'ESCALATED', { comment: `Waiting at ${levelLabel(p.current)} for over ${hours} h` });
      const people = [...await levelPeople(p.current, r.companyId), ...await emergencyPeople(chain, r.companyId)];
      await tell(people.map((u) => u.id).filter((x) => !requesterIds(r).includes(x)), r, { severity: 'ACTION_REQUIRED', title: `Overdue approval: ${r.number}`, message: `${titleOf(r)} · ${whatOf(r)} has waited over ${hours} h at ${levelLabel(p.current)}.`, link: '/approvals' });
      out.escalated += 1;
    }
    const late = await prisma.paymentRequest.findMany({ where: { status: { in: AWAITING_PAYMENT }, deletedAt: null, dueDate: { lt: now } }, take: 500 });
    for (const r of late) {
      const finance = (await financeUsers(r.companyId)).map((u) => u.id);
      for (const userId of [...new Set([...finance, ...requesterIds(r)].filter(Boolean))]) {
        await notify({ userId, type: 'SYSTEM', severity: 'WARNING', title: `Payment delayed: ${r.number}`, message: `${titleOf(r)} · ${whatOf(r)} was due ${r.dueDate.toISOString().slice(0, 10)} and is not fully paid.`, link: linkOf(r), groupKey: `payment-request:${r.id}:late`, onceSince: new Date(now.getTime() - 24 * 36e5) }).catch(() => null);
      }
      out.overdue += 1;
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'Payment request sweep failed');
  }
  return out;
}

/** The renewed document was verified or rejected: close the loop with the requester and Finance. */
export async function onRenewalVerified(documentId, decision, user) {
  const candidates = await prisma.paymentRequest.findMany({ where: { sourceRecordType: 'COMPLIANCE_DOCUMENT', sourceRecordId: String(documentId), deletedAt: null, status: { notIn: ['REJECTED', 'CANCELLED'] } } }).catch(() => []);
  // Only requests whose renewal was recorded as this document (not an original document being verified).
  const hist = await historyFor(candidates.map((r) => r.id));
  const rows = candidates.filter((r) => renewedDocumentId(hist.get(r.id) || []) === String(documentId));
  for (const r of rows) {
    await addHistory(prisma, r, decision === 'VERIFIED' ? 'RENEWAL_VERIFIED' : 'RENEWAL_DOCUMENT_REJECTED', { user }).catch(() => null);
    await tell([...requesterIds(r), ...(decision === 'VERIFIED' ? (await financeUsers(r.companyId)).map((u) => u.id) : [])].filter((x) => x !== user?.id), r, {
      severity: decision === 'VERIFIED' ? 'INFO' : 'WARNING',
      title: decision === 'VERIFIED' ? `Renewal completed: ${r.number}` : `Renewed document rejected: ${r.number}`,
      message: `${whatOf(r)}: ${decision === 'VERIFIED' ? 'the renewed document is verified. Renewal complete.' : 'the renewed document was rejected at verification; upload a correct one.'}`,
    });
  }
  return rows.length;
}
