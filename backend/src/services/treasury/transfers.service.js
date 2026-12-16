/*
 * Treasury phase 3: moving money between the group's own accounts.
 *
 *   INTERNAL      two accounts of one company, same currency. Completed as a
 *                 Cash & Bank transfer (both legs share a transfer group), so
 *                 the ledger posts it as before: Dr the receiving account,
 *                 Cr the paying one.
 *   INTERCOMPANY  an account of one group company to an account of another,
 *                 in the same or another currency (the amount received is
 *                 entered). Each company posts its own side
 *                 (journal.service loadTreasuryLedger):
 *                   payer     Dr Intercompany balances, Cr its bank
 *                   receiver  Dr its bank, Cr Intercompany balances
 *                 so the group's consolidated intercompany balance nets out,
 *                 and each pair's balance is listed (intercompanyBalances).
 *                 Paying the money back (purpose SETTLEMENT) clears it.
 *
 * Flow: prepared (counted as committed on the paying account at once) →
 * released on the "Payment release" chain of the paying company, never by
 * whoever prepared it → completed with the bank's reference (both cash
 * movements in one transaction) or cancelled. Sent back from release, it is a
 * draft again to fix and resubmit.
 */
import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { recordCashMovement } from '../../controllers/finance/cashController.js';
import { getChain, levelsFor, levelPeople, levelLabel, nameOf, companyUsers } from '../approvals/chain.service.js';
import { canOperate, canViewTreasury, ownRole, TREASURY_OPERATORS } from './access.js';
import { positions } from './cashPosition.js';
import { releaseState, treasuryCompanies } from './treasury.service.js';

export const PURPOSES = ['FUNDING', 'SETTLEMENT', 'SWEEP', 'OTHER'];
const OPEN = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'];
const LINK = (id) => `/treasury/transfers?id=${id}`;
const bad = (m) => ApiError.badRequest(m);
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const money = (n, c) => `${c || 'TZS'} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const levelsOf = (t) => (Array.isArray(t.releaseLevels) ? t.releaseLevels : []);
const approvalsOf = (t) => (Array.isArray(t.releaseApprovals) ? t.releaseApprovals : []);
// releaseState reads the company the chain belongs to as companyId.
const asRelease = (t) => ({ ...t, companyId: t.fromCompanyId });

async function nextNumber() {
  const stem = `TT-${new Date().getUTCFullYear()}-`;
  const last = await prisma.treasuryTransfer.findFirst({ where: { number: { startsWith: stem } }, orderBy: { number: 'desc' }, select: { number: true } });
  return `${stem}${String((last ? Number(last.number.slice(stem.length)) || 0 : 0) + 1).padStart(5, '0')}`;
}

async function load(id) {
  const t = await prisma.treasuryTransfer.findUnique({ where: { id } });
  if (!t) throw ApiError.notFound('Transfer not found');
  return t;
}

async function onChain(user, t) {
  if (approvalsOf(t).some((a) => a.by?.id === user.id)) return true;
  return levelsOf(t).some((l) => (l.userIds || []).includes(user.id) || (l.roles || []).includes(ownRole(user)) || (l.roles || []).includes(user.role));
}

async function visible(user, id) {
  const t = await load(id);
  const either = (await canAccessCompany(user, t.fromCompanyId)) || (await canAccessCompany(user, t.toCompanyId));
  if (!either || (!canViewTreasury(user) && !(await onChain(user, t)))) throw ApiError.notFound('Transfer not found');
  return t;
}

async function operable(user, id) {
  if (!canOperate(user)) throw ApiError.forbidden('Only a Treasury officer can do that.');
  const t = await visible(user, id);
  if (!(await canAccessCompany(user, t.fromCompanyId))) throw ApiError.forbidden('Only Treasury of the paying company can do that.');
  return t;
}

/** Both accounts, checked: active, in Treasury companies the user can reach. */
async function accountsFor(user, body) {
  const fromId = String(body.fromAccountId || '');
  const toId = String(body.toAccountId || '');
  if (!fromId || !toId || fromId === toId) throw bad('Choose two different accounts.');
  const [from, to] = await Promise.all([prisma.finAccount.findUnique({ where: { id: fromId } }), prisma.finAccount.findUnique({ where: { id: toId } })]);
  if (!from || !to) throw bad('Account not found.');
  if (!from.isActive || !to.isActive) throw bad(`${!from.isActive ? from.name : to.name} is closed.`);
  const allowed = new Set((await treasuryCompanies(user)).map((c) => c.id));
  if (!allowed.has(from.companyId)) throw ApiError.forbidden('The paying account must belong to a company Treasury runs and you can reach.');
  if (!allowed.has(to.companyId)) throw bad('The receiving account must belong to a group company that runs Treasury.');
  return { from, to };
}

function fields(body, from, to) {
  const amount = round2(body.amount);
  if (!(amount > 0)) throw bad('Enter the amount to send.');
  const kind = from.companyId === to.companyId ? 'INTERNAL' : 'INTERCOMPANY';
  let toAmount = amount;
  if (from.currency !== to.currency) {
    if (kind === 'INTERNAL') throw bad('Both accounts must be in the same currency for a transfer inside one company.');
    toAmount = round2(body.toAmount);
    if (!(toAmount > 0)) throw bad(`Enter the amount ${to.name} receives in ${to.currency}.`);
  }
  const valueDate = body.valueDate ? new Date(body.valueDate) : new Date();
  if (Number.isNaN(valueDate.getTime())) throw bad('Enter the date to send it.');
  const purpose = String(body.purpose || 'FUNDING').toUpperCase();
  if (!PURPOSES.includes(purpose)) throw bad('Choose what the transfer is for.');
  return {
    kind, fromCompanyId: from.companyId, fromAccountId: from.id, toCompanyId: to.companyId, toAccountId: to.id,
    amount, currency: from.currency, toAmount, toCurrency: to.currency, valueDate, purpose, reason: text(body.reason, 500) || null,
  };
}

async function checkFunds(t) {
  const p = (await positions([t.fromAccountId], { exceptTransferId: t.id || null })).get(t.fromAccountId);
  if (p.available + 0.005 < Number(t.amount)) {
    throw bad(`Not enough available in the paying account: ${money(p.available, t.currency)} after ${money(p.committed, t.currency)} committed${p.restricted || p.minimum ? ` and ${money(p.restricted + p.minimum, t.currency)} held back` : ''}, for ${money(t.amount, t.currency)}.`);
  }
}

async function tellLevel(t, level, step, total) {
  const people = (await levelPeople(level, t.fromCompanyId)).filter((u) => u.id !== t.createdById);
  for (const u of people) {
    await notify({
      userId: u.id, type: 'SYSTEM', severity: 'ACTION_REQUIRED', link: '/approvals', groupKey: `treasury-transfer:${t.id}`,
      title: `Release a transfer (step ${step} of ${total})`,
      message: `${t.number} · ${money(t.amount, t.currency)} ${t.kind === 'INTERCOMPANY' ? 'to another group company' : 'between accounts'} is waiting for you to release as ${levelLabel(level)}.`,
    }).catch(() => null);
  }
}

async function submit(t, user) {
  await checkFunds(t);
  const chain = await getChain(t.fromCompanyId, { kind: 'release' });
  const { levels } = await levelsFor(chain, t.fromCompanyId, Number(t.amount), t.currency, new Date());
  const fresh = await prisma.treasuryTransfer.update({ where: { id: t.id }, data: { status: 'PENDING_APPROVAL', releaseLevels: levels, releaseApprovals: [], releaseSubmittedAt: new Date(), returnedReason: null } });
  await logActivity({ userId: user.id, action: 'TREASURY_TRANSFER_SUBMIT', entity: 'TreasuryTransfer', entityId: t.id, metadata: { number: t.number, amount: Number(t.amount), levels: levels.length } }).catch(() => null);
  if (levels[0]) await tellLevel(fresh, levels[0], 1, levels.length);
  return fresh;
}

/** Prepares a transfer and sends it for release. */
export async function create(req, body = {}) {
  if (!canOperate(req.user)) throw ApiError.forbidden('Only a Treasury officer can prepare a transfer.');
  const { from, to } = await accountsFor(req.user, body);
  const data = fields(body, from, to);
  await checkFunds(data);
  const t = await prisma.treasuryTransfer.create({ data: { ...data, number: await nextNumber(), status: 'DRAFT', createdById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_TRANSFER_CREATE', entity: 'TreasuryTransfer', entityId: t.id, metadata: { number: t.number, kind: t.kind, amount: data.amount } }).catch(() => null);
  return submit(t, req.user);
}

/** Fix a draft (sent back from release) and send it again. */
export async function update(req, id, body = {}) {
  const t = await operable(req.user, id);
  if (t.status !== 'DRAFT') throw ApiError.conflict('Only a transfer sent back can be changed.');
  const { from, to } = await accountsFor(req.user, { fromAccountId: t.fromAccountId, toAccountId: t.toAccountId, ...body });
  const data = fields({ amount: t.amount, toAmount: t.toAmount, valueDate: t.valueDate, purpose: t.purpose, reason: t.reason, ...body }, from, to);
  const fresh = await prisma.treasuryTransfer.update({ where: { id }, data });
  return submit(fresh, req.user);
}

export async function approve(req, id, { note } = {}) {
  const user = req.user;
  const t = await visible(user, id);
  if (t.status !== 'PENDING_APPROVAL') throw ApiError.conflict('This transfer is not waiting for release.');
  if (t.createdById === user.id) throw ApiError.forbidden('You prepared this transfer, so someone else must release it.');
  const st = await releaseState(asRelease(t), user);
  if (!st.canAct) throw ApiError.forbidden(`This step is for ${st.waitingFor?.label || 'another approver'}.`);
  const me = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true, firstName: true, lastName: true, email: true } });
  const entry = { step: st.done + 1, level: st.waitingFor.label, by: { id: user.id, name: nameOf(me), role: ownRole(user) }, at: new Date().toISOString(), note: text(note, 500) || null, emergency: st.actsAsEmergency };
  const approvals = [...approvalsOf(t), entry];
  const last = approvals.length >= st.total;
  const res = await prisma.treasuryTransfer.updateMany({ where: { id, status: 'PENDING_APPROVAL', updatedAt: t.updatedAt }, data: { releaseApprovals: approvals, ...(last ? { status: 'APPROVED', approvedAt: new Date() } : {}) } });
  if (!res.count) throw ApiError.conflict('Someone acted on this transfer just now. Refresh and try again.');
  await logActivity({ userId: user.id, action: last ? 'TREASURY_TRANSFER_RELEASED' : 'TREASURY_TRANSFER_RELEASE_STEP', entity: 'TreasuryTransfer', entityId: id, metadata: { number: t.number, step: entry.step, emergency: entry.emergency }, ipAddress: req.ip }).catch(() => null);
  const fresh = await load(id);
  if (last) await notify({ userId: t.createdById, type: 'SYSTEM', link: LINK(id), title: `Released: ${t.number}`, message: `${money(t.amount, t.currency)} is released. Send it at the bank and confirm it.` }).catch(() => null);
  else await tellLevel(fresh, levelsOf(fresh)[approvals.length], approvals.length + 1, st.total);
  return fresh;
}

async function decideBack(req, id, reason, to) {
  const user = req.user;
  const t = await visible(user, id);
  if (t.status !== 'PENDING_APPROVAL') throw ApiError.conflict('This transfer is not waiting for release.');
  const why = text(reason, 500);
  if (why.length < 3) throw bad(to === 'DRAFT' ? 'Say what needs fixing.' : 'Say why it is rejected.');
  const st = await releaseState(asRelease(t), user);
  if (!st.canAct) throw ApiError.forbidden('Only the approver whose turn it is can do that.');
  const data = to === 'DRAFT'
    ? { status: 'DRAFT', returnedReason: why, releaseApprovals: [] }
    : { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: user.id, cancelReason: `Rejected at release: ${why}` };
  const res = await prisma.treasuryTransfer.updateMany({ where: { id, status: 'PENDING_APPROVAL', updatedAt: t.updatedAt }, data });
  if (!res.count) throw ApiError.conflict('Someone acted on this transfer just now. Refresh and try again.');
  await logActivity({ userId: user.id, action: to === 'DRAFT' ? 'TREASURY_TRANSFER_RETURNED' : 'TREASURY_TRANSFER_REJECTED', entity: 'TreasuryTransfer', entityId: id, metadata: { number: t.number, reason: why } }).catch(() => null);
  await notify({ userId: t.createdById, type: 'SYSTEM', severity: 'WARNING', link: LINK(id), title: `${to === 'DRAFT' ? 'Returned' : 'Rejected'}: ${t.number}`, message: why }).catch(() => null);
  return load(id);
}
export const sendBack = (req, id, { reason } = {}) => decideBack(req, id, reason, 'DRAFT');
export const reject = (req, id, { reason } = {}) => decideBack(req, id, reason, 'CANCELLED');

/** The bank has sent it: both cash movements, in one transaction. */
export async function complete(req, id, body = {}) {
  const user = req.user;
  const t = await operable(user, id);
  if (t.status !== 'APPROVED') throw ApiError.conflict('Only a released transfer can be completed.');
  const reference = text(body.reference, 120);
  if (!reference) throw bad('Enter the bank\'s reference for the transfer.');
  const date = body.date ? new Date(body.date) : new Date();
  if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + 864e5) throw bad('Enter the date it was sent (not in the future).');
  const group = crypto.randomUUID();
  const internal = t.kind === 'INTERNAL';
  await prisma.$transaction(async (tx) => {
    const claim = await tx.treasuryTransfer.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'COMPLETED', completedAt: new Date(), completedById: user.id, reference, transferGroup: group, valueDate: date } });
    if (!claim.count) throw ApiError.conflict('Someone completed or cancelled this transfer just now.');
    const memo = `${t.number}${t.reason ? ` · ${t.reason}` : ''}`.slice(0, 250);
    const common = { txnDate: date, description: memo, reference, sourceType: internal ? 'TRANSFER' : 'INTERCOMPANY', sourceId: internal ? null : t.id, transferGroup: group, userId: user.id };
    await recordCashMovement(tx, { ...common, companyId: t.fromCompanyId, accountId: t.fromAccountId, direction: 'OUT', amount: Number(t.amount), currency: t.currency });
    await recordCashMovement(tx, { ...common, companyId: t.toCompanyId, accountId: t.toAccountId, direction: 'IN', amount: Number(t.toAmount), currency: t.toCurrency });
  });
  await logActivity({ userId: user.id, action: 'TREASURY_TRANSFER_COMPLETED', entity: 'TreasuryTransfer', entityId: id, metadata: { number: t.number, reference }, ipAddress: req.ip }).catch(() => null);
  if (!internal) {
    const people = await companyUsers(t.toCompanyId, [...TREASURY_OPERATORS.filter((r) => r !== 'SUPER_ADMIN'), 'FINANCE_MANAGER']).catch(() => []);
    for (const u of people) {
      await notify({ userId: u.id, type: 'SYSTEM', link: LINK(id), title: `Received from a group company: ${t.number}`, message: `${money(t.toAmount, t.toCurrency)} sent to your account (ref ${reference}).` }).catch(() => null);
    }
  }
  return load(id);
}

export async function cancel(req, id, { reason } = {}) {
  const t = await operable(req.user, id);
  if (!OPEN.includes(t.status)) throw ApiError.conflict('This transfer can no longer be cancelled.');
  const why = text(reason, 500);
  if (why.length < 3) throw bad('Say why it is cancelled.');
  const res = await prisma.treasuryTransfer.updateMany({ where: { id, status: { in: OPEN } }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: req.user.id, cancelReason: why } });
  if (!res.count) throw ApiError.conflict('Someone acted on this transfer just now.');
  await logActivity({ userId: req.user.id, action: 'TREASURY_TRANSFER_CANCEL', entity: 'TreasuryTransfer', entityId: id, metadata: { number: t.number, reason: why } }).catch(() => null);
  return load(id);
}

/* ── Reading ──────────────────────────────────────────────────────────── */

async function lookups(rows) {
  const accIds = [...new Set(rows.flatMap((t) => [t.fromAccountId, t.toAccountId]))];
  const coIds = [...new Set(rows.flatMap((t) => [t.fromCompanyId, t.toCompanyId]))];
  const userIds = [...new Set(rows.flatMap((t) => [t.createdById, t.completedById]).filter(Boolean))];
  const [accounts, companies, users] = await Promise.all([
    prisma.finAccount.findMany({ where: { id: { in: accIds } }, select: { id: true, name: true, bankName: true, accountNumber: true } }),
    prisma.company.findMany({ where: { id: { in: coIds } }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true } }),
  ]);
  return { acc: new Map(accounts.map((a) => [a.id, a])), co: Object.fromEntries(companies.map((c) => [c.id, c.name])), who: Object.fromEntries(users.map((u) => [u.id, nameOf(u)])) };
}

const shape = (t, l) => ({
  id: t.id, number: t.number, kind: t.kind, status: t.status, purpose: t.purpose, reason: t.reason,
  from: { companyId: t.fromCompanyId, company: l.co[t.fromCompanyId] || null, accountId: t.fromAccountId, account: l.acc.get(t.fromAccountId)?.name || null },
  to: { companyId: t.toCompanyId, company: l.co[t.toCompanyId] || null, accountId: t.toAccountId, account: l.acc.get(t.toAccountId)?.name || null, bankName: l.acc.get(t.toAccountId)?.bankName || null, accountNumber: l.acc.get(t.toAccountId)?.accountNumber || null },
  amount: Number(t.amount), currency: t.currency, toAmount: Number(t.toAmount), toCurrency: t.toCurrency, valueDate: t.valueDate,
  reference: t.reference, returnedReason: t.returnedReason, cancelReason: t.cancelReason, completedAt: t.completedAt,
  preparedBy: l.who[t.createdById] || null, preparedById: t.createdById, completedBy: l.who[t.completedById] || null, createdAt: t.createdAt,
  release: { done: approvalsOf(t).length, total: levelsOf(t).length },
});

export async function list(user, { actingCompanyId = null, status } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const ids = (await treasuryCompanies(user, actingCompanyId)).map((c) => c.id);
  if (!ids.length) return [];
  const statuses = String(status || '').split(',').filter(Boolean);
  const rows = await prisma.treasuryTransfer.findMany({
    where: { OR: [{ fromCompanyId: { in: ids } }, { toCompanyId: { in: ids } }], ...(statuses.length ? { status: { in: statuses } } : {}) },
    orderBy: { createdAt: 'desc' }, take: 300,
  });
  const l = await lookups(rows);
  return rows.map((t) => shape(t, l));
}

export async function detail(req, id) {
  const t = await visible(req.user, id);
  const [l, release] = await Promise.all([lookups([t]), releaseState(asRelease(t), req.user)]);
  const operator = canOperate(req.user) && (await canAccessCompany(req.user, t.fromCompanyId));
  const funds = OPEN.includes(t.status) ? (await positions([t.fromAccountId], { exceptTransferId: t.id })).get(t.fromAccountId) : null;
  return {
    ...shape(t, l), release, funds, approvals: approvalsOf(t),
    me: {
      canEdit: operator && t.status === 'DRAFT',
      canDecide: release.canAct,
      canComplete: operator && t.status === 'APPROVED',
      canCancel: operator && OPEN.includes(t.status),
    },
  };
}

/** Transfers waiting for this user to release, shaped like the approvals inbox's items. */
export async function releaseInbox(user, { companyId = null } = {}) {
  const rows = await prisma.treasuryTransfer.findMany({ where: { status: 'PENDING_APPROVAL', ...(companyId ? { fromCompanyId: companyId } : {}) }, orderBy: { releaseSubmittedAt: 'asc' }, take: 200 });
  const l = await lookups(rows);
  const out = [];
  for (const t of rows) {
    if (!(await canAccessCompany(user, t.fromCompanyId))) continue;
    const st = await releaseState(asRelease(t), user);
    if (!st.canAct && !st.approvals.some((a) => a.by?.id === user.id) && t.createdById !== user.id) continue;
    const s = shape(t, l);
    out.push({
      id: t.id, kind: 'TREASURY_TRANSFER', actionPath: `/treasury/transfers/${t.id}/release`, link: LINK(t.id),
      number: t.number, companyId: t.fromCompanyId, status: t.status, description: `${t.kind === 'INTERCOMPANY' ? 'Intercompany transfer' : 'Transfer'} · ${s.from.account} → ${s.to.company !== s.from.company ? `${s.to.company} · ` : ''}${s.to.account}`,
      amount: Number(t.amount), currency: t.currency, payee: s.to.company !== s.from.company ? s.to.company : s.to.account, dueDate: t.valueDate, priority: 'NORMAL', isEmergency: false,
      createdAt: t.releaseSubmittedAt || t.createdAt, createdBy: { id: t.createdById, name: l.who[t.createdById] || null },
      ...st,
    });
  }
  return out;
}

/**
 * What each group company is owed by (positive) or owes (negative) each other
 * one, from completed intercompany transfers, in its own currency (pure).
 */
export function balancesFrom(transfers) {
  const rows = new Map();
  const add = (companyId, counterpartyId, currency, field, amount) => {
    const key = `${companyId}|${counterpartyId}|${currency}`;
    const r = rows.get(key) || { companyId, counterpartyId, currency, sent: 0, received: 0, count: 0 };
    r[field] = round2(r[field] + Number(amount));
    r.count += 1;
    rows.set(key, r);
  };
  for (const t of transfers) {
    add(t.fromCompanyId, t.toCompanyId, t.currency, 'sent', t.amount);
    add(t.toCompanyId, t.fromCompanyId, t.toCurrency, 'received', t.toAmount);
  }
  return [...rows.values()].map((r) => ({ ...r, net: round2(r.sent - r.received) }));
}

export async function intercompanyBalances(user, { actingCompanyId = null } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const companies = await treasuryCompanies(user, actingCompanyId);
  const ids = new Set(companies.map((c) => c.id));
  if (!ids.size) return [];
  const rows = await prisma.treasuryTransfer.findMany({ where: { kind: 'INTERCOMPANY', status: 'COMPLETED', OR: [{ fromCompanyId: { in: [...ids] } }, { toCompanyId: { in: [...ids] } }] } });
  const all = await prisma.company.findMany({ where: { id: { in: [...new Set(rows.flatMap((t) => [t.fromCompanyId, t.toCompanyId]))] } }, select: { id: true, name: true } });
  const name = Object.fromEntries(all.map((c) => [c.id, c.name]));
  return balancesFrom(rows).filter((r) => ids.has(r.companyId) && Math.abs(r.net) > 0.005)
    .map((r) => ({ ...r, company: name[r.companyId] || null, counterparty: name[r.counterpartyId] || null }))
    .sort((a, b) => String(a.company).localeCompare(String(b.company)) || Math.abs(b.net) - Math.abs(a.net));
}
