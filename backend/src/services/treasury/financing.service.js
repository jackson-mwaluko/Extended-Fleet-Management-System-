/*
 * Treasury phase 3: borrowing and bank guarantees.
 *
 * Facilities (TreasuryFacility): term loans, revolving lines, asset finance
 * and overdrafts, each tied to the account it is drawn into and repaid from.
 *   Drawn     a loan: drawdowns less principal repaid
 *             an overdraft: how far its account is below zero
 *   Headroom  what can still be drawn: the limit less what is drawn (a term
 *             loan or asset finance: less everything ever drawn) and less
 *             guarantees issued against the facility
 *
 * Movements (TreasuryFacilityMovement), each with its cash movement and its
 * ledger entry (journal.service loadTreasuryLedger):
 *   DRAWDOWN   money received from the lender      Dr bank, Dr finance costs (fees taken), Cr loans & borrowings
 *   REPAYMENT  an instalment paid through Treasury  Dr loans & borrowings (principal), Dr finance costs (interest, fees), Cr bank
 *   CHARGE     interest or fees the bank debited    Dr finance costs, Cr bank
 *
 * Schedules (TreasuryFacilityInstalment): generated (annuity, equal principal
 * or bullet) or added one by one. A due instalment waits in the Treasury queue
 * (sources.js FACILITY_REPAYMENT) and is paid like anything else: prepared,
 * released by someone else, confirmed.
 *
 * Guarantees (TreasuryGuarantee): bid, performance, advance payment, customs
 * bonds... tracked to expiry; a cash margin is held back in its account (see
 * cashPosition.restricted) and an amount issued against a facility uses its
 * limit.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { recordCashMovement } from '../../controllers/finance/cashController.js';
import { canOperate, canViewTreasury } from './access.js';
import { balances } from './cashPosition.js';

export const FACILITY_KINDS = ['TERM_LOAN', 'REVOLVING', 'ASSET_FINANCE', 'OVERDRAFT', 'OTHER'];
export const SCHEDULE_METHODS = ['ANNUITY', 'EQUAL_PRINCIPAL', 'BULLET'];
export const SCHEDULE_FREQUENCIES = { MONTHLY: 1, QUARTERLY: 3, SEMI_ANNUAL: 6, ANNUAL: 12 };
export const GUARANTEE_KINDS = ['BID_BOND', 'PERFORMANCE', 'ADVANCE_PAYMENT', 'CUSTOMS', 'PAYMENT', 'OTHER'];
export const GUARANTEE_CLOSE = ['RELEASED', 'EXPIRED', 'CALLED'];
const ONE_OFF_DRAW = ['TERM_LOAN', 'ASSET_FINANCE'];

const bad = (m) => ApiError.badRequest(m);
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const money = (n, c) => `${c || 'TZS'} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const amountOf = (v, label, { zero = false } = {}) => {
  const n = round2(v);
  if (!Number.isFinite(n) || n < 0 || (!zero && n <= 0)) throw bad(`${label} must be ${zero ? 'zero or more' : 'greater than zero'}.`);
  return n;
};
const dateOf = (v, label, { required = true } = {}) => {
  if (!v) { if (required) throw bad(`${label} is required.`); return null; }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad(`${label} is not a date.`);
  return d;
};
const notFuture = (d, label) => { if (d.getTime() > Date.now() + 864e5) throw bad(`${label} cannot be in the future.`); return d; };

function mustOperate(user) { if (!canOperate(user)) throw ApiError.forbidden('Only a Treasury officer can do that.'); }
function mustView(user) { if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only'); }

async function ownAccount(companyId, accountId, currency, label = 'account') {
  const a = accountId ? await prisma.finAccount.findUnique({ where: { id: accountId } }) : null;
  if (!a || a.companyId !== companyId) throw bad(`Choose the company's ${label}.`);
  if (!a.isActive) throw bad(`${a.name} is closed.`);
  if (currency && a.currency !== currency) throw bad(`${a.name} is in ${a.currency}; this is in ${currency}.`);
  return a;
}

/* ── Schedules (pure) ─────────────────────────────────────────────────── */

/** d plus n months, keeping the day or the month's last day (pure). */
export function addMonths(d, n) {
  const x = new Date(d);
  const day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + n);
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return x;
}

/**
 * A repayment schedule (pure): [{ sequence, dueDate, principal, interest }].
 * ANNUITY: equal instalments; EQUAL_PRINCIPAL: the same principal each time,
 * interest on what is left; BULLET: interest only, the principal at the end.
 * The last instalment takes the rounding.
 */
export function buildSchedule({ principal, annualRate = 0, count, frequency = 'MONTHLY', firstDueDate, method = 'ANNUITY', startSequence = 1 }) {
  const P = round2(principal);
  const n = Math.floor(Number(count));
  const months = SCHEDULE_FREQUENCIES[frequency];
  if (!(P > 0)) throw bad('Principal must be greater than zero.');
  if (!(n >= 1 && n <= 600)) throw bad('Instalments must be between 1 and 600.');
  if (!months) throw bad('Choose how often it is repaid.');
  if (!SCHEDULE_METHODS.includes(method)) throw bad('Choose annuity, equal principal or bullet.');
  const first = dateOf(firstDueDate, 'First due date');
  const r = Math.max(0, Number(annualRate) || 0) / 100 * months / 12;
  const level = method === 'ANNUITY' ? (r > 0 ? P * r / (1 - (1 + r) ** -n) : P / n) : null;
  let left = P;
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const interest = round2(left * r);
    const last = i === n - 1;
    let princ;
    if (last) princ = round2(left);
    else if (method === 'ANNUITY') princ = round2(level - interest);
    else if (method === 'EQUAL_PRINCIPAL') princ = round2(P / n);
    else princ = 0;
    left = round2(left - princ);
    rows.push({ sequence: startSequence + i, dueDate: addMonths(first, i * months), principal: princ, interest });
  }
  return rows;
}

/* ── Facilities ───────────────────────────────────────────────────────── */

/** Drawn, headroom and what is next for each facility (pure over loaded rows). */
export function facilityState(f, { movements = [], instalments = [], guarantees = [], accountBalance = null, now = new Date() }) {
  const sum = (rows, k) => round2(rows.reduce((s, r) => s + Number(r[k] || 0), 0));
  const draws = movements.filter((m) => m.kind === 'DRAWDOWN');
  const repaid = movements.filter((m) => m.kind === 'REPAYMENT');
  const everDrawn = sum(draws, 'principal');
  const drawn = f.kind === 'OVERDRAFT' ? round2(Math.max(0, -(accountBalance ?? 0))) : round2(everDrawn - sum(repaid, 'principal'));
  const issued = sum(guarantees.filter((g) => g.status === 'ACTIVE'), 'amount');
  const limit = Number(f.limitAmount);
  const headroom = f.status !== 'ACTIVE' ? 0 : round2(Math.max(0, limit - (ONE_OFF_DRAW.includes(f.kind) ? everDrawn : drawn) - issued));
  const due = instalments.filter((i) => i.status === 'DUE').sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const overdue = due.filter((i) => new Date(i.dueDate) < today);
  const amountDue = (i) => round2(Number(i.principal) + Number(i.interest) + Number(i.fees || 0));
  return {
    limit, drawn, everDrawn, guarantees: issued, headroom,
    utilisation: limit > 0 ? Math.round(((drawn + issued) / limit) * 1000) / 10 : 0,
    interestPaid: round2(sum(movements, 'interest')), feesPaid: round2(sum(movements, 'fees')),
    scheduledPrincipal: sum(due, 'principal'),
    next: due[0] ? { id: due[0].id, dueDate: due[0].dueDate, amount: amountDue(due[0]) } : null,
    overdue: { count: overdue.length, amount: round2(overdue.reduce((s, i) => s + amountDue(i), 0)) },
  };
}

async function loadFacilities(where) {
  const facilities = await prisma.treasuryFacility.findMany({ where, orderBy: [{ status: 'asc' }, { name: 'asc' }] });
  const ids = facilities.map((f) => f.id);
  if (!ids.length) return [];
  const [movements, instalments, guarantees, bal] = await Promise.all([
    prisma.treasuryFacilityMovement.findMany({ where: { facilityId: { in: ids } }, orderBy: { date: 'asc' } }),
    prisma.treasuryFacilityInstalment.findMany({ where: { facilityId: { in: ids } }, orderBy: { sequence: 'asc' } }),
    prisma.treasuryGuarantee.findMany({ where: { facilityId: { in: ids } } }),
    balances([...new Set(facilities.filter((f) => f.kind === 'OVERDRAFT' && f.accountId).map((f) => f.accountId))]),
  ]);
  const by = (rows, id) => rows.filter((r) => r.facilityId === id);
  return facilities.map((f) => ({ f, movements: by(movements, f.id), instalments: by(instalments, f.id), guarantees: by(guarantees, f.id), accountBalance: bal.get(f.accountId)?.balance ?? null }));
}

const shapeFacility = (x, names = {}) => ({
  id: x.f.id, companyId: x.f.companyId, company: names.company?.[x.f.companyId] || null, name: x.f.name, lender: x.f.lender, kind: x.f.kind, reference: x.f.reference,
  currency: x.f.currency, interestRate: Number(x.f.interestRate), startDate: x.f.startDate, maturityDate: x.f.maturityDate, status: x.f.status,
  accountId: x.f.accountId, account: names.account?.[x.f.accountId] || null, covenants: x.f.covenants, notes: x.f.notes,
  ...facilityState(x.f, x),
});

/** Facilities of the given companies, with their state. */
export async function listFacilities(user, companyIds, { withDetail = false } = {}) {
  mustView(user);
  const rows = await loadFacilities({ companyId: { in: companyIds } });
  const [companies, accounts] = await Promise.all([
    prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }),
    prisma.finAccount.findMany({ where: { id: { in: rows.map((r) => r.f.accountId).filter(Boolean) } }, select: { id: true, name: true } }),
  ]);
  const names = { company: Object.fromEntries(companies.map((c) => [c.id, c.name])), account: Object.fromEntries(accounts.map((a) => [a.id, a.name])) };
  return rows.map((x) => ({
    ...shapeFacility(x, names),
    ...(withDetail ? {
      movements: x.movements.map((m) => ({ ...m, principal: Number(m.principal), interest: Number(m.interest), fees: Number(m.fees), amount: Number(m.amount) })).reverse(),
      instalments: x.instalments.map((i) => ({ ...i, principal: Number(i.principal), interest: Number(i.interest), fees: Number(i.fees), amount: round2(Number(i.principal) + Number(i.interest) + Number(i.fees)) })),
    } : {}),
  }));
}

async function facilityFor(user, id) {
  const f = await prisma.treasuryFacility.findUnique({ where: { id } });
  if (!f || !(await canAccessCompany(user, f.companyId))) throw ApiError.notFound('Facility not found');
  return f;
}

export async function facilityDetail(user, id) {
  const f = await facilityFor(user, id);
  return (await listFacilities(user, [f.companyId], { withDetail: true })).find((x) => x.id === id);
}

function facilityFields(body, current = {}) {
  const kind = body.kind !== undefined ? String(body.kind).toUpperCase() : current.kind;
  if (!FACILITY_KINDS.includes(kind)) throw bad('Choose the kind of facility.');
  const out = { kind };
  if (body.name !== undefined || !current.id) out.name = text(body.name, 120) || (() => { throw bad('Name the facility.'); })();
  if (body.lender !== undefined || !current.id) out.lender = text(body.lender, 120) || (() => { throw bad('Who is the lender?'); })();
  if (body.reference !== undefined) out.reference = text(body.reference, 80) || null;
  if (body.limitAmount !== undefined || !current.id) out.limitAmount = amountOf(body.limitAmount, 'The limit');
  if (body.interestRate !== undefined) {
    const r = Number(body.interestRate || 0);
    if (!(r >= 0 && r <= 100)) throw bad('Interest is a yearly percentage between 0 and 100.');
    out.interestRate = r;
  }
  if (body.startDate !== undefined || !current.id) out.startDate = dateOf(body.startDate, 'Start date');
  if (body.maturityDate !== undefined) out.maturityDate = dateOf(body.maturityDate, 'Maturity date', { required: false });
  const start = out.startDate || current.startDate;
  const end = out.maturityDate !== undefined ? out.maturityDate : current.maturityDate;
  if (start && end && end <= start) throw bad('Maturity must be after the start.');
  if (body.covenants !== undefined) out.covenants = text(body.covenants, 2000) || null;
  if (body.notes !== undefined) out.notes = text(body.notes, 2000) || null;
  return out;
}

export async function createFacility(req, companyId, body = {}) {
  mustOperate(req.user);
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to that company');
  const data = facilityFields(body);
  const account = await ownAccount(companyId, body.accountId, null, data.kind === 'OVERDRAFT' ? 'overdrawn bank account' : 'account the money is drawn into');
  const f = await prisma.treasuryFacility.create({ data: { ...data, companyId, currency: account.currency, accountId: account.id, createdById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_FACILITY_CREATE', entity: 'TreasuryFacility', entityId: f.id, metadata: { name: f.name, limit: Number(f.limitAmount) } }).catch(() => null);
  return facilityDetail(req.user, f.id);
}

export async function updateFacility(req, id, body = {}) {
  mustOperate(req.user);
  const f = await facilityFor(req.user, id);
  const data = facilityFields(body, f);
  if (body.status !== undefined) {
    const status = String(body.status).toUpperCase();
    if (!['ACTIVE', 'CLOSED'].includes(status)) throw bad('A facility is active or closed.');
    if (status === 'CLOSED' && f.status !== 'CLOSED') {
      const [x] = await loadFacilities({ id });
      const st = facilityState(f, x);
      if (st.drawn > 0.005) throw ApiError.conflict(`${money(st.drawn, f.currency)} is still drawn: repay it before closing.`);
      if (x.instalments.some((i) => i.status === 'DUE')) throw ApiError.conflict('Instalments are still due: cancel or pay them first.');
    }
    data.status = status;
  }
  if (body.accountId !== undefined && body.accountId !== f.accountId) data.accountId = (await ownAccount(f.companyId, body.accountId, f.currency)).id;
  await prisma.treasuryFacility.update({ where: { id }, data: { ...data, updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_FACILITY_UPDATE', entity: 'TreasuryFacility', entityId: id, metadata: { status: data.status } }).catch(() => null);
  return facilityDetail(req.user, id);
}

/** Money received from the lender into the facility's account. */
export async function recordDrawdown(req, id, body = {}) {
  mustOperate(req.user);
  const f = await facilityFor(req.user, id);
  if (f.status !== 'ACTIVE') throw ApiError.conflict('The facility is closed.');
  if (f.kind === 'OVERDRAFT') throw bad('An overdraft is drawn by paying from its account; there is nothing to record.');
  const principal = amountOf(body.principal, 'The amount drawn');
  const fees = amountOf(body.fees || 0, 'Fees', { zero: true });
  if (fees >= principal) throw bad('Fees taken cannot be the whole drawdown.');
  const [x] = await loadFacilities({ id });
  const st = facilityState(f, x);
  if (principal > st.headroom + 0.005) throw bad(`Only ${money(st.headroom, f.currency)} can still be drawn on this facility.`);
  const date = notFuture(dateOf(body.date || new Date(), 'Date'), 'The drawdown date');
  const account = await ownAccount(f.companyId, f.accountId, f.currency);
  const amount = round2(principal - fees);
  const m = await prisma.$transaction(async (tx) => {
    const row = await tx.treasuryFacilityMovement.create({ data: {
      companyId: f.companyId, facilityId: f.id, kind: 'DRAWDOWN', date, principal, interest: 0, fees, amount, currency: f.currency, accountId: account.id,
      reference: text(body.reference, 120) || null, note: text(body.note, 500) || null, createdById: req.user.id,
    } });
    await recordCashMovement(tx, { companyId: f.companyId, accountId: account.id, direction: 'IN', amount, currency: f.currency, txnDate: date, description: `Drawdown · ${f.name} (${f.lender})`.slice(0, 250), reference: row.reference, sourceType: 'TREASURY_FACILITY', sourceId: row.id, userId: req.user.id });
    return row;
  });
  await logActivity({ userId: req.user.id, action: 'TREASURY_FACILITY_DRAWDOWN', entity: 'TreasuryFacility', entityId: f.id, metadata: { movementId: m.id, principal, fees } }).catch(() => null);
  return facilityDetail(req.user, id);
}

/** Interest or fees the bank already took from the account (no release needed: the money has gone). */
export async function recordCharge(req, id, body = {}) {
  mustOperate(req.user);
  const f = await facilityFor(req.user, id);
  const interest = amountOf(body.interest || 0, 'Interest', { zero: true });
  const fees = amountOf(body.fees || 0, 'Fees', { zero: true });
  const amount = round2(interest + fees);
  if (!(amount > 0)) throw bad('Enter the interest or fees the bank charged.');
  const date = notFuture(dateOf(body.date || new Date(), 'Date'), 'The charge date');
  const account = await ownAccount(f.companyId, body.accountId || f.accountId, f.currency);
  const m = await prisma.$transaction(async (tx) => {
    const row = await tx.treasuryFacilityMovement.create({ data: {
      companyId: f.companyId, facilityId: f.id, kind: 'CHARGE', date, principal: 0, interest, fees, amount, currency: f.currency, accountId: account.id,
      reference: text(body.reference, 120) || null, note: text(body.note, 500) || null, createdById: req.user.id,
    } });
    await recordCashMovement(tx, { companyId: f.companyId, accountId: account.id, direction: 'OUT', amount, currency: f.currency, txnDate: date, description: `${interest ? 'Interest' : 'Fees'} · ${f.name} (${f.lender})`.slice(0, 250), reference: row.reference, sourceType: 'TREASURY_FACILITY', sourceId: row.id, userId: req.user.id });
    return row;
  });
  await logActivity({ userId: req.user.id, action: 'TREASURY_FACILITY_CHARGE', entity: 'TreasuryFacility', entityId: f.id, metadata: { movementId: m.id, interest, fees } }).catch(() => null);
  return facilityDetail(req.user, id);
}

/** Replaces the instalments still due with a generated schedule. */
export async function generateSchedule(req, id, body = {}) {
  mustOperate(req.user);
  const f = await facilityFor(req.user, id);
  if (f.status !== 'ACTIVE') throw ApiError.conflict('The facility is closed.');
  if (f.kind === 'OVERDRAFT') throw bad('An overdraft has no repayment schedule; record the bank\'s charges instead.');
  const live = await prisma.paymentBatchItem.count({ where: { sourceType: 'FACILITY_REPAYMENT', status: { in: ['PENDING', 'PROCESSING'] }, sourceId: { in: (await prisma.treasuryFacilityInstalment.findMany({ where: { facilityId: id, status: 'DUE' }, select: { id: true } })).map((i) => i.id) } } });
  if (live) throw ApiError.conflict('An instalment is in a Treasury payment: finish or cancel that payment first.');
  const last = await prisma.treasuryFacilityInstalment.findFirst({ where: { facilityId: id, status: 'PAID' }, orderBy: { sequence: 'desc' } });
  const rows = buildSchedule({
    principal: body.principal, annualRate: body.annualRate ?? Number(f.interestRate), count: body.count, frequency: String(body.frequency || 'MONTHLY').toUpperCase(),
    firstDueDate: body.firstDueDate, method: String(body.method || 'ANNUITY').toUpperCase(), startSequence: (last?.sequence || 0) + 1,
  });
  await prisma.$transaction([
    prisma.treasuryFacilityInstalment.updateMany({ where: { facilityId: id, status: 'DUE' }, data: { status: 'CANCELLED' } }),
    prisma.treasuryFacilityInstalment.createMany({ data: rows.map((r) => ({ ...r, companyId: f.companyId, facilityId: id, fees: 0, currency: f.currency, status: 'DUE' })) }),
  ]);
  await logActivity({ userId: req.user.id, action: 'TREASURY_FACILITY_SCHEDULE', entity: 'TreasuryFacility', entityId: id, metadata: { count: rows.length, method: body.method } }).catch(() => null);
  return facilityDetail(req.user, id);
}

/** One instalment by hand (an extra or early repayment, a revolving paydown). */
export async function addInstalment(req, id, body = {}) {
  mustOperate(req.user);
  const f = await facilityFor(req.user, id);
  if (f.status !== 'ACTIVE') throw ApiError.conflict('The facility is closed.');
  const principal = amountOf(body.principal || 0, 'Principal', { zero: true });
  const interest = amountOf(body.interest || 0, 'Interest', { zero: true });
  const fees = amountOf(body.fees || 0, 'Fees', { zero: true });
  if (!(principal + interest + fees > 0)) throw bad('Enter what is to be repaid.');
  if (f.kind === 'OVERDRAFT' && principal > 0) throw bad('An overdraft is repaid by paying money into its account, not by an instalment.');
  const last = await prisma.treasuryFacilityInstalment.findFirst({ where: { facilityId: id }, orderBy: { sequence: 'desc' } });
  await prisma.treasuryFacilityInstalment.create({ data: { companyId: f.companyId, facilityId: id, sequence: (last?.sequence || 0) + 1, dueDate: dateOf(body.dueDate, 'Due date'), principal, interest, fees, currency: f.currency, status: 'DUE' } });
  return facilityDetail(req.user, id);
}

export async function cancelInstalment(req, id, instalmentId) {
  mustOperate(req.user);
  await facilityFor(req.user, id);
  const live = await prisma.paymentBatchItem.count({ where: { sourceType: 'FACILITY_REPAYMENT', sourceId: instalmentId, status: { in: ['PENDING', 'PROCESSING'] } } });
  if (live) throw ApiError.conflict('This instalment is in a Treasury payment: cancel that payment first.');
  const res = await prisma.treasuryFacilityInstalment.updateMany({ where: { id: instalmentId, facilityId: id, status: 'DUE' }, data: { status: 'CANCELLED' } });
  if (!res.count) throw ApiError.conflict('Only an instalment still due can be cancelled.');
  return facilityDetail(req.user, id);
}

/**
 * Pays an instalment inside the Treasury confirmation (sources.js): claims it
 * (DUE → PAID), records the repayment and its cash leaving the account.
 */
export async function payInstalmentTx(tx, instalment, { accountId, paidAt, reference, userId, batchItemId, number }) {
  const f = await tx.treasuryFacility.findUnique({ where: { id: instalment.facilityId } });
  const claim = await tx.treasuryFacilityInstalment.updateMany({ where: { id: instalment.id, status: 'DUE' }, data: { status: 'PAID', paidAt } });
  if (!claim.count) throw ApiError.conflict('This instalment is no longer due.');
  const amount = round2(Number(instalment.principal) + Number(instalment.interest) + Number(instalment.fees));
  const m = await tx.treasuryFacilityMovement.create({ data: {
    companyId: instalment.companyId, facilityId: instalment.facilityId, kind: 'REPAYMENT', date: paidAt,
    principal: instalment.principal, interest: instalment.interest, fees: instalment.fees, amount, currency: instalment.currency, accountId,
    reference: reference || null, note: `Instalment ${instalment.sequence}${number ? ` · Treasury ${number}` : ''}`, instalmentId: instalment.id, batchItemId, createdById: userId,
  } });
  await tx.treasuryFacilityInstalment.update({ where: { id: instalment.id }, data: { movementId: m.id } });
  await recordCashMovement(tx, { companyId: instalment.companyId, accountId, direction: 'OUT', amount, currency: instalment.currency, txnDate: paidAt, description: `Repayment ${instalment.sequence} · ${f?.name || 'facility'} (${f?.lender || ''})`.slice(0, 250), reference, sourceType: 'TREASURY_FACILITY', sourceId: m.id, userId });
  return m;
}

/* ── Guarantees ───────────────────────────────────────────────────────── */

async function guaranteeFields(companyId, body, current = {}) {
  const out = {};
  if (body.kind !== undefined || !current.id) {
    out.kind = String(body.kind || '').toUpperCase();
    if (!GUARANTEE_KINDS.includes(out.kind)) throw bad('Choose the kind of guarantee.');
  }
  for (const [k, label, max] of [['reference', 'The guarantee number', 80], ['issuingBank', 'The issuing bank', 120], ['beneficiary', 'The beneficiary', 160]]) {
    if (body[k] !== undefined || !current.id) out[k] = text(body[k], max) || (() => { throw bad(`${label} is required.`); })();
  }
  if (body.purpose !== undefined) out.purpose = text(body.purpose, 500) || null;
  if (body.notes !== undefined) out.notes = text(body.notes, 2000) || null;
  if (body.amount !== undefined || !current.id) out.amount = amountOf(body.amount, 'The amount');
  if (body.currency !== undefined || !current.id) out.currency = text(body.currency || 'TZS', 3).toUpperCase();
  if (body.issueDate !== undefined || !current.id) out.issueDate = dateOf(body.issueDate, 'Issue date');
  if (body.expiryDate !== undefined || !current.id) out.expiryDate = dateOf(body.expiryDate, 'Expiry date');
  const issue = out.issueDate || current.issueDate;
  const expiry = out.expiryDate || current.expiryDate;
  if (expiry <= issue) throw bad('The expiry must be after the issue date.');
  const currency = out.currency || current.currency;
  if (body.facilityId !== undefined) {
    if (body.facilityId) {
      const f = await prisma.treasuryFacility.findUnique({ where: { id: body.facilityId } });
      if (!f || f.companyId !== companyId) throw bad('Choose one of the company\'s facilities.');
      if (f.currency !== currency) throw bad(`The facility is in ${f.currency}; the guarantee is in ${currency}.`);
      out.facilityId = f.id;
    } else out.facilityId = null;
  }
  if (body.marginAmount !== undefined) out.marginAmount = amountOf(body.marginAmount || 0, 'The cash margin', { zero: true });
  if (body.marginAccountId !== undefined) out.marginAccountId = body.marginAccountId ? (await ownAccount(companyId, body.marginAccountId, currency, 'margin account')).id : null;
  const margin = out.marginAmount !== undefined ? out.marginAmount : Number(current.marginAmount || 0);
  const marginAccount = out.marginAccountId !== undefined ? out.marginAccountId : current.marginAccountId;
  if (margin > 0 && !marginAccount) throw bad('Choose the account the cash margin is held in.');
  if (margin > Number(out.amount ?? current.amount) + 0.005) throw bad('The margin cannot be more than the guarantee.');
  return out;
}

const shapeGuarantee = (g, names = {}, now = new Date()) => {
  const days = Math.ceil((new Date(g.expiryDate) - now) / 864e5);
  return {
    ...g, amount: Number(g.amount), marginAmount: Number(g.marginAmount), company: names.company?.[g.companyId] || null,
    facility: names.facility?.[g.facilityId] || null, marginAccount: names.account?.[g.marginAccountId] || null,
    daysToExpiry: g.status === 'ACTIVE' ? days : null, pastExpiry: g.status === 'ACTIVE' && days < 0,
  };
};

export async function listGuarantees(user, companyIds) {
  mustView(user);
  const rows = await prisma.treasuryGuarantee.findMany({ where: { companyId: { in: companyIds } }, orderBy: [{ status: 'asc' }, { expiryDate: 'asc' }] });
  const [companies, facilities, accounts] = await Promise.all([
    prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }),
    prisma.treasuryFacility.findMany({ where: { id: { in: rows.map((g) => g.facilityId).filter(Boolean) } }, select: { id: true, name: true } }),
    prisma.finAccount.findMany({ where: { id: { in: rows.map((g) => g.marginAccountId).filter(Boolean) } }, select: { id: true, name: true } }),
  ]);
  const map = (list) => Object.fromEntries(list.map((x) => [x.id, x.name]));
  const names = { company: map(companies), facility: map(facilities), account: map(accounts) };
  return rows.map((g) => shapeGuarantee(g, names));
}

async function guaranteeFor(user, id) {
  const g = await prisma.treasuryGuarantee.findUnique({ where: { id } });
  if (!g || !(await canAccessCompany(user, g.companyId))) throw ApiError.notFound('Guarantee not found');
  return g;
}

async function checkFacilityRoom(companyId, facilityId, amount, exceptId = null) {
  if (!facilityId) return;
  const [x] = await loadFacilities({ id: facilityId, companyId });
  if (!x) return;
  const st = facilityState(x.f, { ...x, guarantees: x.guarantees.filter((g) => g.id !== exceptId) });
  if (amount > st.headroom + 0.005) throw bad(`The facility has only ${money(st.headroom, x.f.currency)} of room left for this guarantee.`);
}

export async function createGuarantee(req, companyId, body = {}) {
  mustOperate(req.user);
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to that company');
  const data = await guaranteeFields(companyId, { marginAmount: 0, ...body });
  await checkFacilityRoom(companyId, data.facilityId, data.amount);
  const g = await prisma.treasuryGuarantee.create({ data: { ...data, companyId, createdById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_GUARANTEE_CREATE', entity: 'TreasuryGuarantee', entityId: g.id, metadata: { reference: g.reference, amount: Number(g.amount) } }).catch(() => null);
  return (await listGuarantees(req.user, [companyId])).find((x) => x.id === g.id);
}

export async function updateGuarantee(req, id, body = {}) {
  mustOperate(req.user);
  const g = await guaranteeFor(req.user, id);
  if (g.status !== 'ACTIVE') throw ApiError.conflict('Only an active guarantee can be changed.');
  const data = await guaranteeFields(g.companyId, body, g);
  await checkFacilityRoom(g.companyId, data.facilityId !== undefined ? data.facilityId : g.facilityId, data.amount ?? Number(g.amount), g.id);
  await prisma.treasuryGuarantee.update({ where: { id }, data: { ...data, updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_GUARANTEE_UPDATE', entity: 'TreasuryGuarantee', entityId: id, metadata: { expiryDate: data.expiryDate, amount: data.amount } }).catch(() => null);
  return (await listGuarantees(req.user, [g.companyId])).find((x) => x.id === id);
}

/** Released by the beneficiary, expired, or called (paid out): its margin and facility room are freed. */
export async function closeGuarantee(req, id, body = {}) {
  mustOperate(req.user);
  const g = await guaranteeFor(req.user, id);
  if (g.status !== 'ACTIVE') throw ApiError.conflict('This guarantee is already closed.');
  const status = String(body.status || '').toUpperCase();
  if (!GUARANTEE_CLOSE.includes(status)) throw bad('Say whether it was released, expired or called.');
  const note = text(body.note, 1000);
  if (status === 'CALLED' && note.length < 3) throw bad('Say what was called and how it is being paid.');
  await prisma.treasuryGuarantee.update({ where: { id }, data: { status, closedAt: new Date(), closedById: req.user.id, closeNote: note || null } });
  await logActivity({ userId: req.user.id, action: `TREASURY_GUARANTEE_${status}`, entity: 'TreasuryGuarantee', entityId: id, metadata: { reference: g.reference, note } }).catch(() => null);
  return (await listGuarantees(req.user, [g.companyId])).find((x) => x.id === id);
}

/** For the forecast and the alerts: instalments still due, with their facility. */
export async function dueInstalments(companyIds, { until = null } = {}) {
  const rows = await prisma.treasuryFacilityInstalment.findMany({ where: { companyId: { in: companyIds }, status: 'DUE', ...(until ? { dueDate: { lte: until } } : {}) }, orderBy: { dueDate: 'asc' } });
  const facilities = await prisma.treasuryFacility.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.facilityId))] } } });
  const fac = new Map(facilities.map((f) => [f.id, f]));
  return rows.filter((r) => fac.get(r.facilityId)?.status === 'ACTIVE').map((r) => ({ ...r, facility: fac.get(r.facilityId), amount: round2(Number(r.principal) + Number(r.interest) + Number(r.fees)) }));
}

export { loadFacilities };
