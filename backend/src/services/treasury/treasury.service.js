/*
 * Treasury: the single place payments are executed, for companies that have
 * the Treasury module switched on.
 *
 *   1. The queue: everything approved on its own chain AND verified by Finance
 *      that still has money outstanding. Nothing pending, returned or rejected
 *      can be paid. Phase 1 sources:
 *        PAYMENT_REQUEST  approved, then checked and scheduled by Finance
 *        SUPPLIER_BILL    verified and approved by Finance
 *   2. A Treasury officer prepares a payment instruction (PaymentBatch): one
 *      line or a bulk batch, the account it is paid from, the method, the
 *      date, the beneficiary's bank details. Checks: never more than is
 *      outstanding (approved amounts cannot be raised), never twice (a line
 *      already in a live instruction), same-beneficiary-same-amount warnings,
 *      funds available after what is already committed.
 *   3. Maker-checker: it is released on the "Payment release" approval chain
 *      (approvals/chain.service, kind 'release'), never by its preparer.
 *   4. Executed: optionally marked as sent to the bank (processing), then each
 *      line is confirmed paid with the bank's reference and proof, or failed.
 *      Confirming pays the source through its own code (recordPayment,
 *      paySupplierBill): the cash movement, the ledger posting (derived by
 *      journal.service from the payment), the department's notice and the
 *      source's own status all happen exactly as before. One payment per line,
 *      so nothing is paid or posted twice.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany, companyScopeWhere } from '../../utils/companyScope.js';
import { moduleEnabledResolver } from '../moduleVisibility.service.js';
import { getChain, levelsFor, levelPeople, levelLabel, isEmergency, nameOf } from '../approvals/chain.service.js';
import { OPEN_INVOICE_STATUSES } from '../finance/constants.js';
import { SOURCES, SOURCE_TYPES } from './sources.js';
import { TREASURY_OPERATORS, canOperate, canViewTreasury, ownRole } from './access.js';
import { positions } from './cashPosition.js';

export const METHODS = ['BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'CASH', 'INTERNAL_TRANSFER', 'OTHER'];
export const PRIORITIES = ['NORMAL', 'URGENT', 'EMERGENCY'];
const LIVE = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'];
const COMMITTED = ['PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'];
const OPEN_LINE = ['PENDING', 'PROCESSING'];
const DUPLICATE_DAYS = 30;
const LINK = (id) => `/treasury/payments/${id}`;
const LINE_LINK = {
  PAYMENT_REQUEST: (id) => `/finance/payment-requests?id=${id}`, SUPPLIER_BILL: (id) => `/finance/payables?bill=${id}`,
  PAYROLL_NET_PAY: () => '/finance/payables?tab=payroll', PAYROLL_STATUTORY: () => '/finance/payables?tab=payroll',
  SALARY_ADVANCE: () => '/advances/approvals', STAFF_LOAN: () => '/loans', FINANCE_EXPENSE: () => '/finance/expenses',
  TRIP_EXPENSE: () => '/fleet', DRIVER_EARNING: () => '/fleet', PETTY_CASH_TOPUP: () => '/treasury/petty-cash', FACILITY_REPAYMENT: () => '/treasury/financing',
  PAYMENT_REQUEST_LINE: () => '/payment-requests?tab=treasury',
};

const bad = (m) => ApiError.badRequest(m);
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const money = (amount, currency) => `${currency || 'TZS'} ${Number(amount || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const dayStart = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/* ── Where payments come from: services/treasury/sources.js ───────────── */

export { SOURCES, SOURCE_TYPES };

/** Companies (of those the user can see) that run their payments through Treasury. */
export async function treasuryCompanies(user, actingCompanyId = null) {
  // Only the companies themselves: no "shared" (company-less) records here,
  // so the scope is { companyId: id } or { companyId: { in: ids } }.
  const scope = await companyScopeWhere(user, 'companyId', actingCompanyId, { includeShared: false });
  const { isEnabled } = await moduleEnabledResolver('treasury');
  const companies = await prisma.company.findMany({ where: { deletedAt: null, ...(scope.companyId !== undefined ? { id: scope.companyId } : {}) }, select: { id: true, name: true } });
  return companies.filter((c) => isEnabled(c.id));
}

/** Lines already in a live instruction, by "TYPE:id". */
async function liveLines(sourceIds, db = prisma) {
  if (!sourceIds.length) return new Map();
  const items = await db.paymentBatchItem.findMany({
    where: { sourceId: { in: sourceIds }, status: { in: OPEN_LINE }, batch: { status: { in: LIVE } } },
    include: { batch: { select: { id: true, number: true, status: true, scheduledDate: true } } },
  });
  return new Map(items.map((i) => [`${i.sourceType}:${i.sourceId}`, i]));
}

/* ── Status everyone shares ───────────────────────────────────────────── */

/**
 * Where an obligation stands, in the words every department sees (pure):
 * AWAITING_TREASURY, SCHEDULED (awaiting or released), PROCESSING,
 * PARTIALLY_PAID, PAID, FAILED.
 */
export function treasuryStatus({ outstanding, approved }, line) {
  if (line?.status === 'PROCESSING' || line?.batch?.status === 'SUBMITTED') return 'PROCESSING';
  if (line && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(line.batch?.status)) return 'SCHEDULED';
  if (outstanding <= 0.005) return 'PAID';
  if (outstanding < approved - 0.005) return 'PARTIALLY_PAID';
  return 'AWAITING_TREASURY';
}

/** For a department's record: the Treasury status of its payment (null when Treasury does not pay it). */
export async function statusFor(sourceType, sourceId, { companyIds } = {}) {
  const src = SOURCES[sourceType];
  if (!src) return null;
  const o = await src.peek(sourceId);
  if (!o || o.treasuryEligible === false || (companyIds && !companyIds.includes(o.companyId))) return null;
  const { isEnabled } = await moduleEnabledResolver('treasury');
  if (!isEnabled(o.companyId)) return null;
  const line = (await liveLines([sourceId])).get(`${sourceType}:${sourceId}`);
  // The latest attempt failed and nothing is under way: say so until it is paid.
  const latest = await prisma.paymentBatchItem.findFirst({ where: { sourceType, sourceId, status: { in: ['PAID', 'FAILED', 'REVERSED'] } }, orderBy: { createdAt: 'desc' } });
  if (sourceType === 'FINANCE_EXPENSE' && latest?.status === 'REVERSED') return { status: 'REVERSED', instruction: null, failure: null };
  const failed = !line && latest?.status === 'FAILED' && o.outstanding > 0.005 ? latest : null;
  return { status: failed ? 'FAILED' : treasuryStatus(o, line), instruction: line ? { id: line.batch.id, number: line.batch.number, payOn: line.batch.scheduledDate } : null, failure: failed?.failureReason || null };
}

export async function viewerStatus(user, sourceType, sourceId, { actingCompanyId = null } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const companies = await treasuryCompanies(user, actingCompanyId);
  return statusFor(sourceType, sourceId, { companyIds: companies.map((c) => c.id) });
}

/* ── The queue ────────────────────────────────────────────────────────── */

export async function queue(user, { actingCompanyId = null, q = '', source } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const companies = await treasuryCompanies(user, actingCompanyId);
  if (!companies.length) return { rows: [], companies: [] };
  const ids = companies.map((c) => c.id);
  const name = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  const rows = [];
  for (const [type, src] of Object.entries(SOURCES)) {
    if (source && source !== type) continue;
    rows.push(...(await src.list(ids)).filter((o) => o && o.outstanding > 0.005));
  }
  const live = await liveLines(rows.map((r) => r.sourceId));
  const today = dayStart();
  const search = norm(q);
  const out = rows
    .map((r) => {
      const line = live.get(`${r.sourceType}:${r.sourceId}`);
      return {
        ...r, company: name[r.companyId], status: treasuryStatus(r, line),
        instruction: line ? { id: line.batch.id, number: line.batch.number, status: line.batch.status } : null,
        overdue: !!(r.dueDate && new Date(r.dueDate) < today),
      };
    })
    .filter((r) => !search || norm(`${r.number} ${r.description} ${r.beneficiary}`).includes(search))
    .sort((a, b) => (PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority)) || (b.overdue - a.overdue) || (new Date(a.dueDate || 8.64e15) - new Date(b.dueDate || 8.64e15)));
  return { rows: out, companies };
}

/* ── Accounts and funds ───────────────────────────────────────────────── */

export async function accounts(user, { actingCompanyId = null } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const companies = await treasuryCompanies(user, actingCompanyId);
  const rows = await prisma.finAccount.findMany({ where: { companyId: { in: companies.map((c) => c.id) }, isActive: true }, orderBy: [{ companyId: 'asc' }, { name: 'asc' }] });
  const pos = await positions(rows.map((a) => a.id));
  const cname = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  return rows.map((a) => {
    const p = pos.get(a.id);
    return {
      id: a.id, companyId: a.companyId, company: cname[a.companyId], name: a.name, kind: a.kind, bankName: a.bankName, accountNumber: a.accountNumber, currency: a.currency,
      balance: p.balance, minimum: p.minimum, restricted: p.restricted, committed: p.committed, available: p.available, holds: p.holds,
    };
  });
}

async function fundsFor(batch, total) {
  if (!batch.bankAccountId) return null;
  const p = (await positions([batch.bankAccountId], { exceptBatchId: batch.id })).get(batch.bankAccountId);
  return { balance: p.balance, minimum: p.minimum, restricted: p.restricted, committed: p.committed, available: p.available, enough: p.available + 0.005 >= total };
}

/* ── Instructions ─────────────────────────────────────────────────────── */

async function nextNumber(db) {
  const stem = `TP-${new Date().getUTCFullYear()}-`;
  const last = await db.paymentBatch.findFirst({ where: { number: { startsWith: stem } }, orderBy: { number: 'desc' }, select: { number: true } });
  return `${stem}${String((last ? Number(last.number.slice(stem.length)) || 0 : 0) + 1).padStart(5, '0')}`;
}

async function loadBatch(id) {
  const b = await prisma.paymentBatch.findUnique({ where: { id }, include: { items: { orderBy: { sequence: 'asc' } } } });
  if (!b) throw ApiError.notFound('Payment not found');
  return b;
}

const levelsOf = (b) => (Array.isArray(b.releaseLevels) ? b.releaseLevels : []);
const approvalsOf = (b) => (Array.isArray(b.releaseApprovals) ? b.releaseApprovals : []);
const totalOf = (items) => round2(items.filter((i) => i.status !== 'REMOVED').reduce((s, i) => s + Number(i.amount), 0));

/** Someone named on the release chain for this payment (current or past level), who may open it to decide. */
async function onReleaseChain(user, b) {
  if (approvalsOf(b).some((a) => a.by?.id === user.id)) return true;
  for (const level of levelsOf(b)) {
    if ((level.userIds || []).includes(user.id)) return true;
    if ((level.roles || []).includes(ownRole(user)) || (level.roles || []).includes(user.role)) return true;
  }
  return false;
}

async function visible(user, id) {
  const b = await loadBatch(id);
  if (!(await canAccessCompany(user, b.companyId))) throw ApiError.notFound('Payment not found');
  if (!canViewTreasury(user) && !(await onReleaseChain(user, b))) throw ApiError.notFound('Payment not found');
  return b;
}

async function operable(user, id) {
  if (!canOperate(user)) throw ApiError.forbidden('Only a Treasury officer can do that.');
  const b = await visible(user, id);
  return b;
}

/** Same beneficiary, same amount, paid or in a live instruction recently: worth a second look (warnings, not blocks). */
async function duplicateWarnings(companyId, lines, exceptBatchId = null) {
  const since = new Date(Date.now() - DUPLICATE_DAYS * 86400000);
  const rows = await prisma.paymentBatchItem.findMany({
    where: { companyId, status: { in: ['PAID', ...OPEN_LINE] }, createdAt: { gte: since }, ...(exceptBatchId ? { batchId: { not: exceptBatchId } } : {}) },
    include: { batch: { select: { number: true } } },
  });
  return lines.map((l) => {
    const hits = rows.filter((r) => Math.abs(Number(r.amount) - Number(l.amount)) < 0.01 && r.sourceId !== l.sourceId
      && ((l.beneficiaryName && norm(r.beneficiaryName) === norm(l.beneficiaryName)) || (l.accountNumber && norm(r.accountNumber) === norm(l.accountNumber))));
    return hits.map((h) => ({ number: h.batch.number, sourceNumber: h.sourceNumber, amount: Number(h.amount), status: h.status, at: h.paidAt || h.createdAt }));
  });
}

function checkMethod(method) {
  const m = String(method || 'BANK_TRANSFER').toUpperCase();
  if (!METHODS.includes(m)) throw bad(`Choose how it is paid: ${METHODS.join(', ')}`);
  return m;
}

/** Validates the lines asked for, against what each source still owes. */
async function lineData(companyId, lines, method, { exceptBatchId = null, allowLegacyDestination = false, requestVersions } = {}) {
  if (!Array.isArray(lines) || !lines.length) throw bad('Choose what to pay.');
  if (lines.length > 200) throw bad('At most 200 payments in one batch.');
  const out = [];
  const seen = new Set();
  for (const l of lines) {
    const src = SOURCES[l.sourceType];
    if (!src) throw bad('That cannot be paid through Treasury.');
    const key = `${l.sourceType}:${l.sourceId}`;
    if (seen.has(key)) throw bad('The same payment is in the batch twice.');
    seen.add(key);
    const o = await src.get(String(l.sourceId));
    if (!o) throw bad(`${src.label} is not approved and verified for payment (or is already paid).`);
    if (o.companyId !== companyId) throw bad('Every payment in a batch must be for the same company.');
    if (requestVersions && o.requestUpdatedAt) {
      const previous = requestVersions.get(o.requestId);
      if (previous && +previous !== +o.requestUpdatedAt) throw ApiError.conflict('The request changed while preparing this payment. Refresh and try again.');
      requestVersions.set(o.requestId, o.requestUpdatedAt);
    }
    const amount = round2(l.amount ?? o.outstanding);
    if (!(amount > 0)) throw bad(`${o.number}: enter the amount to pay.`);
    if (amount > o.outstanding + 0.005) throw bad(`${o.number}: only ${money(o.outstanding, o.currency)} is outstanding. Treasury cannot pay more than was approved.`);
    if (o.wholeOnly && Math.abs(amount - o.outstanding) > 0.005) throw bad(`${o.number}: a ${src.label.toLowerCase()} is paid in one payment of ${money(o.outstanding, o.currency)}.`);
    const beneficiaryName = String(l.beneficiaryName ?? o.beneficiary ?? '').trim().slice(0, 200);
    const bankName = method === 'CASH' ? null : String(l.bankName ?? (method === 'MOBILE_MONEY' ? '' : o.bankName) ?? '').trim().slice(0, 120) || null;
    const defaultNumber = method === 'MOBILE_MONEY' ? o.mobileMoneyNumber : o.accountNumber;
    const accountNumber = method === 'CASH' ? null : String(l.accountNumber ?? defaultNumber ?? '').trim().slice(0, 60) || null;
    const statutory = l.sourceType === 'PAYROLL_STATUTORY';
    const paymentControlNumber = statutory ? String(l.paymentControlNumber ?? '').trim().slice(0, 120) || null : null;
    const cashRecipientName = method === 'CASH'
      ? String(l.cashRecipientName ?? (l.sourceType === 'PETTY_CASH_TOPUP' ? o.beneficiary : '') ?? '').trim().slice(0, 200) || null
      : null;
    if (!beneficiaryName) throw bad(`${o.number}: who is being paid?`);
    if (!allowLegacyDestination && method === 'CASH' && !cashRecipientName) throw bad(`${o.number}: enter the name of the person receiving the cash.`);
    if (o.requiresAccount !== false && !accountNumber && !(statutory && allowLegacyDestination)) {
      if (method === 'MOBILE_MONEY') throw bad(`${o.number}: enter ${beneficiaryName}'s mobile money number.`);
      if (method === 'BANK_TRANSFER' && !paymentControlNumber) throw bad(`${o.number}: enter ${beneficiaryName}'s bank account number${statutory ? ' or the payment control number' : ''}.`);
    }
    out.push({
      sourceType: l.sourceType, sourceId: o.sourceId, paymentRequestId: l.sourceType === 'PAYMENT_REQUEST' ? o.sourceId : null, sourceNumber: o.number,
      description: o.description?.slice(0, 500) || null, department: o.department, currency: o.currency, dueDate: o.dueDate || null,
      amount, beneficiaryName, bankName, accountNumber, cashRecipientName, paymentControlNumber, reference: String(l.reference || o.number).slice(0, 120),
    });
  }
  const currencies = [...new Set(out.map((l) => l.currency))];
  if (currencies.length > 1) throw bad('A batch is paid from one account, so its payments must all be in one currency.');
  const live = await liveLines(out.map((l) => l.sourceId));
  for (const l of out) {
    const hit = live.get(`${l.sourceType}:${l.sourceId}`);
    if (hit && hit.batchId !== exceptBatchId) throw ApiError.conflict(`${l.sourceNumber} is already in payment ${hit.batch.number}.`);
  }
  const warnings = await duplicateWarnings(companyId, out, exceptBatchId);
  out.forEach((l, i) => { l.duplicateOf = warnings[i].length ? warnings[i] : null; });
  return out;
}

async function lockPaymentRequests(tx, versions, lines, exceptBatchId = null) {
  if (!versions.size) return;
  // The amendment updates the same request row before checking for a live Treasury instruction.
  for (const id of [...versions.keys()].sort()) {
    const updatedAt = versions.get(id);
    const locked = await tx.paymentRequest.updateMany({ where: { id, updatedAt }, data: { updatedAt } });
    if (!locked.count) throw ApiError.conflict('The request changed while preparing this payment. Refresh and try again.');
  }
  const requests = lines.filter((line) => ['PAYMENT_REQUEST', 'PAYMENT_REQUEST_LINE'].includes(line.sourceType));
  const live = await liveLines(requests.map((line) => line.sourceId), tx);
  for (const line of requests) {
    const hit = live.get(`${line.sourceType}:${line.sourceId}`);
    if (hit && hit.batchId !== exceptBatchId) throw ApiError.conflict(`${line.sourceNumber} is already in payment ${hit.batch.number}.`);
  }
}

async function checkAccount(companyId, accountId, currency) {
  if (!accountId) throw bad('Choose the account it is paid from.');
  const a = await prisma.finAccount.findUnique({ where: { id: accountId } });
  if (!a || a.companyId !== companyId || !a.isActive) throw bad('That account is not open in this company.');
  if (String(a.currency).toUpperCase() !== String(currency).toUpperCase()) throw bad(`${a.name} is in ${a.currency}; these payments are in ${currency}.`);
  return a;
}

/** A Treasury officer prepares a payment (one line) or a batch. */
export async function prepare(req, { lines, accountId, method, payOn, priority, notes, name } = {}) {
  const user = req.user;
  if (!canOperate(user)) throw ApiError.forbidden('Only a Treasury officer can prepare payments.');
  const how = checkMethod(method);
  const firstSrc = SOURCES[lines?.[0]?.sourceType];
  const first = firstSrc ? await firstSrc.peek(String(lines[0].sourceId)) : null;
  if (!first) throw bad('Choose what to pay.');
  if (!(await canAccessCompany(user, first.companyId))) throw ApiError.forbidden('No access to this company');
  const { isEnabled } = await moduleEnabledResolver('treasury');
  if (!isEnabled(first.companyId)) throw bad('Treasury is not switched on for this company: Finance pays its payments.');
  const requestVersions = new Map();
  const data = await lineData(first.companyId, lines, how, { requestVersions });
  await checkAccount(first.companyId, accountId, data[0].currency);
  const when = payOn ? new Date(payOn) : new Date();
  if (Number.isNaN(when.getTime())) throw bad('Choose the payment date.');
  const prio = PRIORITIES.includes(String(priority || '').toUpperCase()) ? String(priority).toUpperCase() : 'NORMAL';
  for (let tries = 0; ; tries += 1) {
    try {
      const b = await prisma.$transaction(async (tx) => {
        await lockPaymentRequests(tx, requestVersions, data);
        return tx.paymentBatch.create({ data: {
          number: await nextNumber(tx), companyId: first.companyId,
          name: String(name || (data.length === 1 ? `${data[0].sourceNumber} · ${data[0].beneficiaryName}` : `${data.length} payments`)).slice(0, 200),
          bankAccountId: accountId, method: how, currency: data[0].currency, status: 'DRAFT', totalAmount: totalOf(data), count: data.length,
          scheduledDate: when, priority: prio, notes: String(notes || '').trim().slice(0, 1000) || null, createdById: user.id,
          items: { create: data.map((l, i) => ({ ...l, companyId: first.companyId, sequence: i + 1, duplicateOf: l.duplicateOf ?? undefined })) },
        } });
      });
      await logActivity({ userId: user.id, action: 'TREASURY_PREPARE', entity: 'PaymentBatch', entityId: b.id, metadata: { number: b.number, lines: data.length, total: totalOf(data), currency: b.currency } }).catch(() => null);
      return b;
    } catch (e) {
      if (e.code === 'P2002' && tries < 3) continue;
      throw e;
    }
  }
}

/** Change a draft (or returned) payment: its lines, account, method, date, notes. */
export async function update(req, id, body = {}) {
  const b = await operable(req.user, id);
  if (b.status !== 'DRAFT') throw ApiError.conflict('Only a draft payment can be changed. Ask for it to be returned first.');
  const how = body.method ? checkMethod(body.method) : b.method;
  if (how !== b.method && !body.lines) throw bad('Provide the recipient details for the new payment method.');
  const requestVersions = new Map();
  const data = body.lines ? await lineData(b.companyId, body.lines, how, { exceptBatchId: b.id, requestVersions }) : null;
  const currency = data ? data[0].currency : b.currency;
  const accountId = body.accountId || b.bankAccountId;
  await checkAccount(b.companyId, accountId, currency);
  const when = body.payOn ? new Date(body.payOn) : b.scheduledDate;
  return prisma.$transaction(async (tx) => {
    if (data) {
      await lockPaymentRequests(tx, requestVersions, data, b.id);
      await tx.paymentBatchItem.deleteMany({ where: { batchId: b.id } });
      await tx.paymentBatchItem.createMany({ data: data.map((l, i) => ({ ...l, batchId: b.id, companyId: b.companyId, sequence: i + 1, duplicateOf: l.duplicateOf ?? undefined })) });
    }
    return tx.paymentBatch.update({ where: { id: b.id }, data: {
      bankAccountId: accountId, method: how, currency, scheduledDate: when,
      ...(data ? { totalAmount: totalOf(data), count: data.length } : {}),
      ...(body.priority && PRIORITIES.includes(String(body.priority).toUpperCase()) ? { priority: String(body.priority).toUpperCase() } : {}),
      ...(body.notes !== undefined ? { notes: String(body.notes || '').trim().slice(0, 1000) || null } : {}),
    } });
  });
}

/** Sends a prepared payment for release on the "Payment release" chain. */
export async function submitForRelease(req, id) {
  const b = await operable(req.user, id);
  if (b.status !== 'DRAFT') throw ApiError.conflict('Only a draft payment can be sent for release.');
  const items = b.items.filter((i) => i.status !== 'REMOVED');
  if (!items.length) throw bad('The payment has no lines.');
  // Each line again: still approved and verified, still owed, in no other payment.
  await lineData(b.companyId, items, b.method, { exceptBatchId: b.id, allowLegacyDestination: true });
  const total = totalOf(items);
  const funds = await fundsFor(b, total);
  if (funds && !funds.enough) throw bad(`Not enough available in the account: ${money(funds.available, b.currency)} after ${money(funds.committed, b.currency)} already committed${funds.restricted || funds.minimum ? ` and ${money(funds.restricted + funds.minimum, b.currency)} held back (restricted cash and the minimum balance)` : ''}, for ${money(total, b.currency)}. Choose another account or fund this one first.`);
  const chain = await getChain(b.companyId, { kind: 'release' });
  const { levels } = await levelsFor(chain, b.companyId, total, b.currency, new Date());
  const fresh = await prisma.paymentBatch.update({ where: { id: b.id }, data: {
    status: 'PENDING_APPROVAL', releaseLevels: levels, releaseApprovals: [], releaseSubmittedAt: new Date(), returnedReason: null, totalAmount: total,
  } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_SUBMIT_RELEASE', entity: 'PaymentBatch', entityId: b.id, metadata: { number: b.number, total, levels: levels.length } }).catch(() => null);
  await tellLevel(fresh, levels[0], 1, levels.length);
  return fresh;
}

async function tellLevel(b, level, step, total) {
  const people = (await levelPeople(level, b.companyId)).filter((u) => u.id !== b.createdById);
  for (const u of people) {
    await notify({
      userId: u.id, type: 'SYSTEM', severity: 'ACTION_REQUIRED', link: '/approvals', groupKey: `treasury-release:${b.id}`,
      title: `Release a payment (step ${step} of ${total})`,
      message: `${b.number} · ${b.name} · ${money(b.totalAmount, b.currency)} is waiting for you to release as ${levelLabel(level)}.`,
    }).catch(() => null);
  }
}

/** Release progress and whether this user may decide now (pure-ish: needs the level's people). */
export async function releaseState(b, user, kind = 'release') {
  const levels = levelsOf(b);
  const approvals = approvalsOf(b);
  const done = Math.min(approvals.length, levels.length);
  const current = b.status === 'PENDING_APPROVAL' && done < levels.length ? levels[done] : null;
  const st = {
    levels: levels.map((l, i) => ({ step: i + 1, label: levelLabel(l), done: i < done })),
    done, total: levels.length, approvals, waitingFor: null, yourTurn: false, canAct: false, actsAsEmergency: false,
  };
  if (current) {
    const people = await levelPeople(current, b.companyId);
    st.waitingFor = { step: done + 1, label: levelLabel(current), people: people.filter((u) => u.id !== b.createdById).map((u) => ({ id: u.id, name: nameOf(u), role: u.role })) };
    if (user) {
      const own = b.createdById === user.id;
      const already = approvals.some((a) => a.by?.id === user.id);
      const chain = await getChain(b.companyId, { kind });
      st.yourTurn = !own && !already && people.some((u) => u.id === user.id);
      st.canAct = st.yourTurn || (!own && !already && (isEmergency(user, chain) || ownRole(user) === 'SUPER_ADMIN'));
      st.actsAsEmergency = st.canAct && !st.yourTurn;
    }
  }
  return st;
}

/** Releases the current step (maker-checker: never the preparer, never twice by one person). */
export async function approveRelease(req, id, { note } = {}) {
  const user = req.user;
  const b = await visible(user, id);
  if (b.status !== 'PENDING_APPROVAL') throw ApiError.conflict('This payment is not waiting for release.');
  if (b.createdById === user.id) throw ApiError.forbidden('You prepared this payment, so someone else must release it.');
  const st = await releaseState(b, user);
  if (!st.canAct) throw ApiError.forbidden(`This step is for ${st.waitingFor?.label || 'another approver'}.`);
  const me = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true, firstName: true, lastName: true, email: true } });
  const entry = { step: st.done + 1, level: st.waitingFor.label, by: { id: user.id, name: nameOf(me), role: ownRole(user) }, at: new Date().toISOString(), note: String(note || '').trim().slice(0, 500) || null, emergency: st.actsAsEmergency };
  const approvals = [...approvalsOf(b), entry];
  const last = approvals.length >= st.total;
  // Only if nobody decided in between.
  const res = await prisma.paymentBatch.updateMany({ where: { id: b.id, status: 'PENDING_APPROVAL', updatedAt: b.updatedAt }, data: {
    releaseApprovals: approvals, ...(last ? { status: 'APPROVED', approvedById: user.id, approvedAt: new Date() } : {}),
  } });
  if (!res.count) throw ApiError.conflict('Someone acted on this payment just now. Refresh and try again.');
  await logActivity({ userId: user.id, action: last ? 'TREASURY_RELEASED' : 'TREASURY_RELEASE_STEP', entity: 'PaymentBatch', entityId: b.id, metadata: { number: b.number, step: entry.step, emergency: entry.emergency }, ipAddress: req.ip }).catch(() => null);
  const fresh = await loadBatch(b.id);
  if (last) {
    await notify({ userId: b.createdById, type: 'SYSTEM', link: LINK(b.id), title: `Released: ${b.number}`, message: `${b.name} · ${money(b.totalAmount, b.currency)} is released. Execute it and confirm the payment.` }).catch(() => null);
  } else {
    await tellLevel(fresh, levelsOf(fresh)[approvals.length], approvals.length + 1, st.total);
  }
  return fresh;
}

/** Sends it back to the preparer to fix (a draft again). */
export async function returnRelease(req, id, { reason } = {}) {
  const user = req.user;
  const b = await visible(user, id);
  if (b.status !== 'PENDING_APPROVAL') throw ApiError.conflict('This payment is not waiting for release.');
  const why = String(reason || '').trim();
  if (why.length < 3) throw bad('Say why it is going back.');
  const st = await releaseState(b, user);
  if (!st.canAct) throw ApiError.forbidden('Only the approver whose turn it is can send it back.');
  const res = await prisma.paymentBatch.updateMany({ where: { id: b.id, status: 'PENDING_APPROVAL', updatedAt: b.updatedAt }, data: { status: 'DRAFT', returnedReason: why.slice(0, 500), releaseApprovals: [] } });
  if (!res.count) throw ApiError.conflict('Someone acted on this payment just now. Refresh and try again.');
  await logActivity({ userId: user.id, action: 'TREASURY_RELEASE_RETURNED', entity: 'PaymentBatch', entityId: b.id, metadata: { number: b.number, reason: why } }).catch(() => null);
  await notify({ userId: b.createdById, type: 'SYSTEM', severity: 'WARNING', link: LINK(b.id), title: `Returned: ${b.number}`, message: `${b.name} came back: ${why}` }).catch(() => null);
  return loadBatch(b.id);
}

/** The approver whose turn it is rejects it: the payment is cancelled and its lines go back to the queue. */
export async function rejectRelease(req, id, { reason } = {}) {
  const user = req.user;
  const b = await visible(user, id);
  if (b.status !== 'PENDING_APPROVAL') throw ApiError.conflict('This payment is not waiting for release.');
  const why = String(reason || '').trim();
  if (why.length < 3) throw bad('Say why it is rejected.');
  const st = await releaseState(b, user);
  if (!st.canAct) throw ApiError.forbidden('Only the approver whose turn it is can reject it.');
  const res = await prisma.paymentBatch.updateMany({ where: { id: b.id, status: 'PENDING_APPROVAL', updatedAt: b.updatedAt }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: user.id, cancelReason: `Rejected at release: ${why}`.slice(0, 500) } });
  if (!res.count) throw ApiError.conflict('Someone acted on this payment just now. Refresh and try again.');
  await prisma.paymentBatchItem.updateMany({ where: { batchId: b.id, status: { in: OPEN_LINE } }, data: { status: 'REMOVED' } });
  await logActivity({ userId: user.id, action: 'TREASURY_RELEASE_REJECTED', entity: 'PaymentBatch', entityId: b.id, metadata: { number: b.number, reason: why } }).catch(() => null);
  await notify({ userId: b.createdById, type: 'SYSTEM', severity: 'WARNING', link: LINK(b.id), title: `Rejected: ${b.number}`, message: `${b.name} was rejected at release: ${why}. Its lines are back in the queue.` }).catch(() => null);
  return loadBatch(b.id);
}

/** Marks a released payment as sent to the bank (processing). */
export async function markProcessing(req, id) {
  const b = await operable(req.user, id);
  if (b.status !== 'APPROVED') throw ApiError.conflict('Only a released payment can be sent to the bank.');
  await prisma.paymentBatch.update({ where: { id: b.id }, data: { status: 'SUBMITTED', processingAt: new Date() } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_PROCESSING', entity: 'PaymentBatch', entityId: b.id, metadata: { number: b.number } }).catch(() => null);
  return loadBatch(b.id);
}

async function closeIfDone(batchId) {
  const b = await loadBatch(batchId);
  const open = b.items.filter((i) => OPEN_LINE.includes(i.status));
  if (open.length || !['APPROVED', 'SUBMITTED'].includes(b.status)) return b;
  const paid = b.items.filter((i) => ['PAID', 'REVERSED'].includes(i.status));
  await prisma.paymentBatch.update({ where: { id: b.id }, data: paid.length ? { status: 'COMPLETED', completedAt: new Date() } : { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Every line failed' } });
  return loadBatch(b.id);
}

/**
 * Confirms lines paid (verified manual confirmation: the bank's reference and
 * proof). Each line pays its source once; a line that fails to post stays open.
 * body: { itemIds?: [...] (default: all open lines), paidAt, reference, references?: { itemId: ref }, bankCharges?, receiptKey?, receiptUrl?, receiptName? }
 */
export async function confirmPaid(req, id, body = {}) {
  const user = req.user;
  const b = await operable(user, id);
  if (!['APPROVED', 'SUBMITTED'].includes(b.status)) throw ApiError.conflict('Only a released payment can be confirmed.');
  const wanted = Array.isArray(body.itemIds) && body.itemIds.length ? new Set(body.itemIds.map(String)) : null;
  const lines = b.items.filter((i) => i.status === 'PENDING' && (!wanted || wanted.has(i.id)));
  if (!lines.length) throw bad('There is nothing left to confirm.');
  const paidAt = body.paidAt ? new Date(body.paidAt) : new Date();
  if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 864e5) throw bad('Enter the date it was paid (not in the future).');
  const refs = body.references && typeof body.references === 'object' ? body.references : {};
  if (['BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE'].includes(b.method) && lines.some((l) => !String(refs[l.id] || body.reference || '').trim())) {
    throw bad('Enter the bank (or mobile money / cheque) reference for each payment.');
  }
  const results = [];
  for (const line of lines) {
    // Claim the line, so a double click or a second officer cannot pay it twice.
    const claim = await prisma.paymentBatchItem.updateMany({ where: { id: line.id, status: 'PENDING' }, data: { status: 'PROCESSING' } });
    if (!claim.count) { results.push({ id: line.id, ok: false, error: 'Already being confirmed' }); continue; }
    const reference = String(refs[line.id] || body.reference || '').trim() || null;
    let finalized = false;
    // Finance sources that support reversal commit their line alongside the source payment.
    const finalize = async (tx, executionId, posting) => {
      await tx.paymentBatchItem.update({ where: { id: line.id }, data: {
        status: 'PAID', paidAt, executionId, posting: posting || undefined,
        reference: (reference || line.reference || '').slice(0, 120), failureReason: null,
      } });
      finalized = true;
    };
    try {
      const out = await SOURCES[line.sourceType].pay(line, user, {
        user, number: b.number, accountId: b.bankAccountId, paidAt, method: b.method, reference, finalize,
        bankCharges: lines.length === 1 ? Number(body.bankCharges || 0) : 0, receiptKey: body.receiptKey || null, receiptUrl: body.receiptUrl || null, receiptName: body.receiptName || null,
      });
      if (!finalized) await finalize(prisma, out.executionId, out.posting);
      results.push({ id: line.id, ok: true, number: line.sourceNumber });
    } catch (e) {
      await prisma.paymentBatchItem.updateMany({ where: { id: line.id, status: 'PROCESSING' }, data: { status: 'PENDING' } });
      results.push({ id: line.id, ok: false, number: line.sourceNumber, error: e.message });
    }
  }
  await logActivity({ userId: user.id, action: 'TREASURY_CONFIRM_PAID', entity: 'PaymentBatch', entityId: b.id, metadata: { number: b.number, paid: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length }, ipAddress: req.ip }).catch(() => null);
  const fresh = await closeIfDone(b.id);
  return { payment: fresh, results };
}

/** The bank refused or bounced a line: it goes back to the queue (nothing was posted). */
export async function failLine(req, id, itemId, { reason } = {}) {
  const b = await operable(req.user, id);
  if (!['APPROVED', 'SUBMITTED'].includes(b.status)) throw ApiError.conflict('Only a released payment can have a failed line.');
  const why = String(reason || '').trim();
  if (why.length < 3) throw bad('Say why the payment failed.');
  const line = b.items.find((i) => i.id === itemId);
  if (!line || !OPEN_LINE.includes(line.status)) throw ApiError.notFound('That line is not open.');
  const changed = await prisma.paymentBatchItem.updateMany({ where: { id: line.id, status: 'PENDING' }, data: { status: 'FAILED', failureReason: why.slice(0, 500) } });
  if (!changed.count) throw ApiError.conflict('Only a pending line can be marked as failed.');
  await logActivity({ userId: req.user.id, action: 'TREASURY_LINE_FAILED', entity: 'PaymentBatch', entityId: b.id, metadata: { number: b.number, line: line.sourceNumber, reason: why } }).catch(() => null);
  // The source may tell its people (a payment request line tells its requester).
  await Promise.resolve(SOURCES[line.sourceType]?.onFail?.(line, why)).catch(() => null);
  return closeIfDone(b.id);
}

/** Cancels a payment that has not been paid (any line). */
export async function cancel(req, id, { reason } = {}) {
  const b = await operable(req.user, id);
  if (!['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'].includes(b.status)) throw ApiError.conflict('This payment can no longer be cancelled.');
  if (b.items.some((i) => ['PAID', 'REVERSED'].includes(i.status))) throw ApiError.conflict('Part of it was already paid: fail the open lines instead.');
  const why = String(reason || '').trim();
  if (why.length < 3) throw bad('Say why it is cancelled.');
  await prisma.$transaction(async (tx) => {
    await tx.paymentBatchItem.updateMany({ where: { batchId: b.id, status: 'PENDING' }, data: { status: 'REMOVED' } });
    const started = await tx.paymentBatchItem.findFirst({ where: { batchId: b.id, status: { in: ['PROCESSING', 'PAID', 'REVERSED'] } } });
    if (started) throw ApiError.conflict('A line has been paid or is being confirmed.');
    const changed = await tx.paymentBatch.updateMany({ where: { id: b.id, status: { in: LIVE } }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: req.user.id, cancelReason: why.slice(0, 500) } });
    if (!changed.count) throw ApiError.conflict('This payment can no longer be cancelled.');
  });
  await logActivity({ userId: req.user.id, action: 'TREASURY_CANCEL', entity: 'PaymentBatch', entityId: b.id, metadata: { number: b.number, reason: why } }).catch(() => null);
  return loadBatch(b.id);
}

/* ── Reading ──────────────────────────────────────────────────────────── */

async function names(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return {};
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, firstName: true, lastName: true, email: true } });
  return Object.fromEntries(users.map((u) => [u.id, nameOf(u)]));
}

export async function detail(req, id) {
  const b = await visible(req.user, id);
  const [who, account, company, release] = await Promise.all([
    names([b.createdById, b.cancelledById, b.approvedById]),
    b.bankAccountId ? prisma.finAccount.findUnique({ where: { id: b.bankAccountId } }) : null,
    prisma.company.findUnique({ where: { id: b.companyId }, select: { id: true, name: true } }),
    releaseState(b, req.user),
  ]);
  const items = b.items.filter((i) => i.status !== 'REMOVED' || b.status === 'CANCELLED');
  const open = items.filter((i) => OPEN_LINE.includes(i.status));
  const funds = COMMITTED.includes(b.status) || b.status === 'DRAFT' ? await fundsFor(b, totalOf(open.length ? open : items)) : null;
  const operator = canOperate(req.user);
  return {
    id: b.id, number: b.number, name: b.name, company, status: b.status, method: b.method, currency: b.currency, priority: b.priority, notes: b.notes,
    total: Number(b.totalAmount), count: b.count, payOn: b.scheduledDate, createdAt: b.createdAt, preparedBy: who[b.createdById] || null, preparedById: b.createdById,
    account: account ? { id: account.id, name: account.name, bankName: account.bankName, accountNumber: account.accountNumber, currency: account.currency } : null,
    funds, returnedReason: b.returnedReason, releasedAt: b.approvedAt, processingAt: b.processingAt, completedAt: b.completedAt,
    cancelledAt: b.cancelledAt, cancelledBy: who[b.cancelledById] || null, cancelReason: b.cancelReason,
    release,
    lines: items.map((i) => ({
      id: i.id, sourceType: i.sourceType, sourceId: i.sourceId, sourceNumber: i.sourceNumber, description: i.description, department: i.department,
      beneficiaryName: i.beneficiaryName, bankName: i.bankName, accountNumber: i.accountNumber, amount: Number(i.amount), currency: i.currency,
      cashRecipientName: i.cashRecipientName, paymentControlNumber: i.paymentControlNumber,
      reference: i.reference, dueDate: i.dueDate, status: i.status, failureReason: i.failureReason, paidAt: i.paidAt, duplicateOf: i.duplicateOf || null,
      reversedAt: i.reversedAt, reversalReason: i.reversalReason,
      link: LINE_LINK[i.sourceType]?.(i.sourceId) || null,
    })),
    me: {
      canEdit: operator && b.status === 'DRAFT',
      canSubmit: operator && b.status === 'DRAFT',
      canDecide: release.canAct,
      canExecute: operator && ['APPROVED', 'SUBMITTED'].includes(b.status),
      canCancel: operator && LIVE.includes(b.status) && !b.items.some((i) => ['PAID', 'PROCESSING', 'REVERSED'].includes(i.status)),
    },
  };
}

export async function list(user, { status, actingCompanyId = null, q = '' } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const companies = await treasuryCompanies(user, actingCompanyId);
  const statuses = String(status || '').split(',').filter(Boolean);
  const search = String(q || '').trim();
  const rows = await prisma.paymentBatch.findMany({
    where: {
      companyId: { in: companies.map((c) => c.id) },
      ...(statuses.length ? { status: { in: statuses } } : {}),
      ...(search ? { OR: [{ number: { contains: search, mode: 'insensitive' } }, { name: { contains: search, mode: 'insensitive' } }] } : {}),
    },
    orderBy: [{ updatedAt: 'desc' }], take: 200,
  });
  const [who, items] = await Promise.all([
    names(rows.map((r) => r.createdById)),
    rows.length ? prisma.paymentBatchItem.findMany({ where: { batchId: { in: rows.map((r) => r.id) } }, select: { batchId: true, status: true, sourceType: true, department: true, beneficiaryName: true, description: true, sourceNumber: true }, orderBy: { sequence: 'asc' } }) : [],
  ]);
  const cname = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  const linesOf = new Map();
  for (const i of items) { if (!linesOf.has(i.batchId)) linesOf.set(i.batchId, []); linesOf.get(i.batchId).push(i); }
  return rows.map((b) => {
    // Removed lines only count on a cancelled payment (to show what it was).
    const lines = (linesOf.get(b.id) || []).filter((i) => i.status !== 'REMOVED' || b.status === 'CANCELLED');
    const payees = [...new Set(lines.map((i) => i.beneficiaryName).filter(Boolean))];
    return {
      id: b.id, number: b.number, name: b.name, company: cname[b.companyId], status: b.status, total: Number(b.totalAmount), currency: b.currency, count: b.count,
      method: b.method, payOn: b.scheduledDate, priority: b.priority, preparedBy: who[b.createdById] || null, createdAt: b.createdAt, updatedAt: b.updatedAt, completedAt: b.completedAt,
      release: { done: approvalsOf(b).length, total: levelsOf(b).length },
      departments: [...new Set(lines.map((i) => i.department).filter(Boolean))],
      kinds: [...new Set(lines.map((i) => i.sourceType))],
      payee: payees.length > 1 ? `${payees.length} payees` : payees[0] || null,
      description: lines.length === 1 ? lines[0].description || lines[0].sourceNumber : lines.map((i) => i.sourceNumber).filter(Boolean).slice(0, 3).join(', ') + (lines.length > 3 ? ` +${lines.length - 3} more` : ''),
      failed: lines.filter((i) => i.status === 'FAILED').length,
    };
  });
}

/**
 * Counts for the Payments page: how many payments are in each status, and
 * this month against the same days of last month: payments completed and
 * money paid (by currency).
 */
export async function paymentSummary(user, { actingCompanyId = null, now = new Date() } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const ids = (await treasuryCompanies(user, actingCompanyId)).map((c) => c.id);
  const empty = { counts: {}, completed: { thisMonth: 0, lastMonth: 0 }, paid: { thisMonth: {}, lastMonth: {} } };
  if (!ids.length) return empty;
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevEnd = new Date(prevStart.getTime() + (now - start));
  const [byStatus, done, paidLines] = await Promise.all([
    prisma.paymentBatch.groupBy({ by: ['status'], where: { companyId: { in: ids } }, _count: { _all: true } }),
    prisma.paymentBatch.findMany({ where: { companyId: { in: ids }, status: 'COMPLETED', completedAt: { gte: prevStart } }, select: { completedAt: true } }),
    prisma.paymentBatchItem.findMany({ where: { companyId: { in: ids }, status: 'PAID', paidAt: { gte: prevStart } }, select: { paidAt: true, amount: true, currency: true } }),
  ]);
  const counts = Object.fromEntries(byStatus.map((r) => [r.status, r._count?._all ?? 0]));
  const inThis = (d) => new Date(d) >= start;
  const inLast = (d) => new Date(d) >= prevStart && new Date(d) < prevEnd;
  const paid = { thisMonth: {}, lastMonth: {} };
  for (const l of paidLines) {
    const k = inThis(l.paidAt) ? 'thisMonth' : inLast(l.paidAt) ? 'lastMonth' : null;
    if (k) paid[k][l.currency] = round2((paid[k][l.currency] || 0) + Number(l.amount));
  }
  return { counts, completed: { thisMonth: done.filter((b) => inThis(b.completedAt)).length, lastMonth: done.filter((b) => inLast(b.completedAt)).length }, paid };
}

/** Payments waiting for this user to release, shaped like the approvals inbox's other items. */
export async function releaseInbox(user, { companyId = null } = {}) {
  const rows = await prisma.paymentBatch.findMany({ where: { status: 'PENDING_APPROVAL', ...(companyId ? { companyId } : {}) }, orderBy: { releaseSubmittedAt: 'asc' }, take: 200 });
  const who = await names(rows.map((r) => r.createdById));
  const out = [];
  for (const b of rows) {
    if (!(await canAccessCompany(user, b.companyId))) continue;
    const st = await releaseState(b, user);
    if (!st.canAct && !st.approvals.some((a) => a.by?.id === user.id) && b.createdById !== user.id) continue;
    out.push({
      id: b.id, kind: 'PAYMENT_RELEASE', actionPath: `/treasury/payments/${b.id}/release`, link: LINK(b.id),
      number: b.number, companyId: b.companyId, status: b.status, description: b.name, amount: Number(b.totalAmount), currency: b.currency,
      payee: b.count === 1 ? b.name.split(' · ').slice(1).join(' · ') || null : `${b.count} payments`, dueDate: b.scheduledDate, priority: b.priority,
      isEmergency: b.priority === 'EMERGENCY', createdAt: b.releaseSubmittedAt || b.createdAt, createdBy: b.createdById ? { id: b.createdById, name: who[b.createdById] || null } : null,
      ...st,
    });
  }
  return out;
}

/* ── Dashboard ────────────────────────────────────────────────────────── */

export async function dashboard(user, { actingCompanyId = null } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const companies = await treasuryCompanies(user, actingCompanyId);
  const ids = companies.map((c) => c.id);
  if (!ids.length) return { companies: [], enabled: false };
  const [q, accts, batches, paidToday, collections] = await Promise.all([
    queue(user, { actingCompanyId }),
    accounts(user, { actingCompanyId }),
    prisma.paymentBatch.findMany({ where: { companyId: { in: ids }, status: { in: LIVE } }, select: { id: true, number: true, name: true, status: true, totalAmount: true, currency: true, scheduledDate: true, priority: true } }),
    prisma.paymentBatchItem.findMany({ where: { companyId: { in: ids }, status: 'PAID', paidAt: { gte: dayStart() } }, select: { amount: true, currency: true } }),
    prisma.finInvoice.findMany({ where: { companyId: { in: ids }, status: { in: OPEN_INVOICE_STATUSES }, dueDate: { lte: new Date(Date.now() + 30 * 86400000) } }, select: { total: true, amountPaid: true, currency: true, dueDate: true } }).catch(() => []),
  ]);
  const byCurrency = (rows, amountOf) => {
    const out = {};
    for (const r of rows) out[r.currency || 'TZS'] = round2((out[r.currency || 'TZS'] || 0) + amountOf(r));
    return out;
  };
  const awaiting = q.rows.filter((r) => r.status === 'AWAITING_TREASURY' || r.status === 'PARTIALLY_PAID');
  const soon = new Date(Date.now() + 7 * 86400000);
  return {
    enabled: true,
    companies,
    cash: byCurrency(accts, (a) => a.balance),
    available: byCurrency(accts, (a) => a.available),
    committed: byCurrency(accts, (a) => a.committed),
    awaitingTreasury: { count: awaiting.length, amount: byCurrency(awaiting, (r) => r.outstanding) },
    overdue: { count: awaiting.filter((r) => r.overdue).length, amount: byCurrency(awaiting.filter((r) => r.overdue), (r) => r.outstanding) },
    urgent: { count: awaiting.filter((r) => r.priority !== 'NORMAL').length },
    awaitingRelease: { count: batches.filter((b) => b.status === 'PENDING_APPROVAL').length, amount: byCurrency(batches.filter((b) => b.status === 'PENDING_APPROVAL'), (b) => Number(b.totalAmount)) },
    scheduled: { count: batches.filter((b) => ['DRAFT', 'APPROVED'].includes(b.status)).length, amount: byCurrency(batches.filter((b) => ['DRAFT', 'APPROVED'].includes(b.status)), (b) => Number(b.totalAmount)) },
    processing: { count: batches.filter((b) => b.status === 'SUBMITTED').length, amount: byCurrency(batches.filter((b) => b.status === 'SUBMITTED'), (b) => Number(b.totalAmount)) },
    paidToday: { count: paidToday.length, amount: byCurrency(paidToday, (i) => Number(i.amount)) },
    expectedCollections: { count: collections.length, amount: byCurrency(collections, (i) => Number(i.total) - Number(i.amountPaid)) },
    upcoming: batches.filter((b) => ['APPROVED', 'PENDING_APPROVAL', 'DRAFT'].includes(b.status) && b.scheduledDate && b.scheduledDate <= soon)
      .sort((a, b) => a.scheduledDate - b.scheduledDate).slice(0, 10)
      .map((b) => ({ id: b.id, number: b.number, name: b.name, status: b.status, amount: Number(b.totalAmount), currency: b.currency, payOn: b.scheduledDate, priority: b.priority })),
    accounts: accts,
    overview: await overview(ids, accts).catch(() => null),
  };
}

/* ── Dashboard overview: month to date, by currency ───────────────────── */

const pct = (now, before) => (before > 0.005 ? Math.round(((now - before) / before) * 1000) / 10 : null);

/**
 * Month-to-date money in and out of the Treasury companies' accounts (moves
 * between a company's own accounts left out), against the same days of last
 * month; cash at bank and on hand against the start of the month; the daily
 * running totals; what Treasury paid by department; recent movements and
 * payments under way; and what is waiting.
 */
export function flowSummary(rows, accounts, { now = new Date() } = {}) {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevEnd = new Date(prevStart.getTime() + (now - start));
  const kindOf = Object.fromEntries(accounts.map((a) => [a.id, a.kind]));
  const out = {};
  const cur = (c) => {
    out[c] = out[c] || { cashAtBank: 0, cashOnHand: 0, bankAtStart: 0, handAtStart: 0, inflows: 0, outflows: 0, prevInflows: 0, prevOutflows: 0, days: {} };
    return out[c];
  };
  for (const a of accounts) {
    const x = cur(a.currency);
    if (a.kind === 'CASH') x.cashOnHand = round2(x.cashOnHand + a.balance); else x.cashAtBank = round2(x.cashAtBank + a.balance);
  }
  for (const t of rows) {
    const x = cur(t.currency);
    const amt = Number(t.amount);
    const at = new Date(t.txnDate);
    const sign = t.direction === 'IN' ? 1 : -1;
    if (at >= start) {
      // Undo this month's movements to find the balance at the start of the month.
      if (kindOf[t.accountId] === 'CASH') x.handAtStart = round2(x.handAtStart - sign * amt); else x.bankAtStart = round2(x.bankAtStart - sign * amt);
      if (t.sourceType === 'TRANSFER') continue;
      const key = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
      const d = x.days[key] || (x.days[key] = { in: 0, out: 0 });
      if (sign > 0) { x.inflows = round2(x.inflows + amt); d.in = round2(d.in + amt); } else { x.outflows = round2(x.outflows + amt); d.out = round2(d.out + amt); }
    } else if (at >= prevStart && at < prevEnd && t.sourceType !== 'TRANSFER') {
      if (sign > 0) x.prevInflows = round2(x.prevInflows + amt); else x.prevOutflows = round2(x.prevOutflows + amt);
    }
  }
  const result = {};
  for (const [c, x] of Object.entries(out)) {
    const bankStart = round2(x.cashAtBank + x.bankAtStart);
    const handStart = round2(x.cashOnHand + x.handAtStart);
    const trend = [];
    let cin = 0; let cout = 0;
    for (let d = new Date(start); d <= now; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      cin = round2(cin + (x.days[key]?.in || 0));
      cout = round2(cout + (x.days[key]?.out || 0));
      trend.push({ date: key, inflows: cin, outflows: cout });
    }
    result[c] = {
      cashAtBank: x.cashAtBank, cashAtBankChange: pct(x.cashAtBank, bankStart),
      cashOnHand: x.cashOnHand, cashOnHandChange: pct(x.cashOnHand, handStart),
      inflows: x.inflows, inflowsChange: pct(x.inflows, x.prevInflows),
      outflows: x.outflows, outflowsChange: pct(x.outflows, x.prevOutflows),
      net: round2(x.inflows - x.outflows), trend,
    };
  }
  return result;
}

async function overview(ids, accts, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const accIds = accts.map((a) => a.id);
  const [rows, recentCash, live, paidLines, transfersWaiting, unreconciled] = await Promise.all([
    accIds.length ? prisma.finCashTransaction.findMany({ where: { accountId: { in: accIds }, txnDate: { gte: prevStart } }, select: { accountId: true, direction: true, amount: true, currency: true, txnDate: true, sourceType: true } }) : [],
    accIds.length ? prisma.finCashTransaction.findMany({ where: { accountId: { in: accIds } }, orderBy: [{ txnDate: 'desc' }, { createdAt: 'desc' }], take: 8 }) : [],
    prisma.paymentBatch.findMany({ where: { companyId: { in: ids }, status: { in: ['APPROVED', 'SUBMITTED'] } }, orderBy: { updatedAt: 'desc' }, take: 4 }),
    prisma.paymentBatchItem.findMany({ where: { companyId: { in: ids }, status: 'PAID', paidAt: { gte: start } }, select: { department: true, amount: true, currency: true } }),
    (async () => prisma.treasuryTransfer.count({ where: { fromCompanyId: { in: ids }, status: 'PENDING_APPROVAL' } }))().catch(() => 0),
    accIds.length ? prisma.finCashTransaction.count({ where: { accountId: { in: accIds }, reconciled: false } }).catch(() => 0) : 0,
  ]);
  const byCurrency = flowSummary(rows, accts, { now });
  const mix = {};
  for (const l of paidLines) {
    const m = mix[l.currency] || (mix[l.currency] = {});
    const k = l.department || 'GENERAL';
    m[k] = round2((m[k] || 0) + Number(l.amount));
  }
  for (const [c, m] of Object.entries(mix)) {
    if (!byCurrency[c]) continue;
    byCurrency[c].paidByDepartment = Object.entries(m).map(([department, amount]) => ({ department, amount })).sort((a, b) => b.amount - a.amount);
  }
  const accName = Object.fromEntries(accts.map((a) => [a.id, a.name]));
  // Money Treasury paid out: the payment each movement came from, to open it.
  const lineIds = recentCash.filter((t) => t.sourceType === 'TREASURY_PAYMENT' && t.sourceId).map((t) => t.sourceId);
  const lineBatch = lineIds.length ? new Map((await prisma.paymentBatchItem.findMany({ where: { id: { in: lineIds } }, select: { id: true, batchId: true } })).map((i) => [i.id, i.batchId])) : new Map();
  const recent = [
    ...live.map((b) => ({ id: `b:${b.id}`, paymentId: b.id, link: `/treasury/payments/${b.id}`, date: b.processingAt || b.approvedAt || b.updatedAt, reference: b.number, description: b.name, type: 'PAYMENT', amount: Number(b.totalAmount), currency: b.currency, status: b.status === 'SUBMITTED' ? 'AT_BANK' : 'RELEASED' })),
    ...recentCash.map((t) => ({
      id: `c:${t.id}`, date: t.txnDate, reference: t.reference || null, description: t.description, account: accName[t.accountId] || null,
      type: t.sourceType === 'TRANSFER' ? 'TRANSFER' : t.direction === 'IN' ? 'RECEIPT' : 'PAYMENT', amount: Number(t.amount), currency: t.currency, status: t.reconciled ? 'RECONCILED' : 'COMPLETED',
      direction: t.direction, source: t.sourceType, recordedAt: t.createdAt, reconciledAt: t.reconciledAt || null, paymentId: lineBatch.get(t.sourceId) || null,
    })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 8);
  return { byCurrency, recent, pending: { transfersToRelease: transfersWaiting, unreconciled } };
}

export const operators = () => TREASURY_OPERATORS;
