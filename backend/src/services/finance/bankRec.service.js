/*
 * Bank reconciliation for a Finance cash / bank / mobile money account.
 *
 * Start from the balance the last reconciliation agreed with the bank (the
 * account's opening balance plus everything already reconciled), tick the
 * movements that appear on the bank statement up to its date, and finish
 * when the ticked balance equals the statement's closing balance. Finishing
 * marks those movements reconciled and keeps a record (Setting table, no
 * schema change): date, statement balance and the movements cleared, so the
 * last one can be undone.
 */
import { randomUUID } from 'node:crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { D, round2 } from './money.js';

export const recKey = (accountId) => `finance.bankrec:${accountId}`;
const KEEP = 120;

/** Signed amount of a movement: money in is positive. */
export const signed = (t) => (t.direction === 'IN' ? Number(t.amount) : -Number(t.amount));
/** End of a statement day (a bare date covers the whole day). */
export const endOfDay = (v) => {
  const s = String(v || '');
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T23:59:59.999Z`) : new Date(v);
  if (Number.isNaN(d.getTime())) throw ApiError.badRequest('Give the statement date');
  return d;
};

export async function recHistory(accountId, client = prisma) {
  const row = await client.setting.findUnique({ where: { key: recKey(accountId) } });
  try { const v = JSON.parse(row?.value || '{}'); return Array.isArray(v.history) ? v.history : []; } catch { return []; }
}

export async function lockReconciliationAccount(tx, accountId) {
  await tx.$queryRaw`SELECT id FROM "FinAccount" WHERE id = ${accountId} FOR UPDATE`;
}

async function saveHistory(client, accountId, history) {
  const value = JSON.stringify({ history: history.slice(0, KEEP) });
  await client.setting.upsert({ where: { key: recKey(accountId) }, create: { key: recKey(accountId), value }, update: { value } });
}

/**
 * The reconciliation worksheet (pure): opening agreed balance, the
 * movements still to clear up to the statement date and the book balance.
 */
export function worksheet(account, txns, statementDate) {
  const until = new Date(statementDate).getTime();
  const start = account.openingDate || account.createdAt;
  const startingBalance = D(!start || new Date(start).getTime() <= until ? account.openingBalance : 0);
  const dated = txns.filter((t) => new Date(t.txnDate).getTime() <= until);
  const opening = round2(startingBalance.plus(dated.filter((t) => t.reconciled).reduce((s, t) => s.plus(D(signed(t))), D(0))));
  const book = round2(startingBalance.plus(dated.reduce((s, t) => s.plus(D(signed(t))), D(0))));
  const items = dated.filter((t) => !t.reconciled)
    .sort((a, b) => new Date(a.txnDate) - new Date(b.txnDate))
    .map((t) => ({ id: t.id, txnDate: t.txnDate, description: t.description, reference: t.reference, sourceType: t.sourceType, direction: t.direction, amount: Number(t.amount), signed: signed(t) }));
  const later = txns.filter((t) => !t.reconciled && new Date(t.txnDate).getTime() > until).length;
  return { opening, book, items, later };
}

/** Balance after clearing `ids` (pure). */
export function clearedBalance(opening, items, ids) {
  const pick = new Set(ids);
  return round2(items.filter((i) => pick.has(i.id)).reduce((s, i) => s.plus(D(i.signed)), D(opening)));
}

async function accountTxns(accountId, client = prisma) {
  return client.finCashTransaction.findMany({
    where: { accountId },
    select: { id: true, txnDate: true, description: true, reference: true, sourceType: true, direction: true, amount: true, reconciled: true },
  });
}

export async function loadWorksheet(account, statementDate) {
  const [txns, history] = await Promise.all([accountTxns(account.id), recHistory(account.id)]);
  return { ...worksheet(account, txns, statementDate), history };
}

/** Finish: the ticked balance must equal the statement balance. */
export async function finishReconciliation(account, { statementDate, statementBalance, ids, userId }) {
  const at = endOfDay(statementDate);
  const bank = Number(statementBalance);
  if (statementBalance == null || String(statementBalance).trim() === '' || !Number.isFinite(bank)) throw ApiError.badRequest('Give the closing balance on the bank statement');
  const list = Array.isArray(ids) ? [...new Set(ids.map(String))] : [];
  return prisma.$transaction(async (tx) => {
    await lockReconciliationAccount(tx, account.id);
    const [txns, history] = await Promise.all([accountTxns(account.id, tx), recHistory(account.id, tx)]);
    const last = history[0];
    if (last && new Date(last.statementDate) > at) throw ApiError.badRequest(`The last reconciliation was to ${String(last.statementDate).slice(0, 10)}: reconcile a later statement, or undo that one first`);
    if (last && +new Date(last.statementDate) === +at && !list.length && Number(last.statementBalance) === round2(bank)) return last;
    const sheet = worksheet(account, txns, at);
    const open = new Set(sheet.items.map((i) => i.id));
    const stray = list.filter((id) => !open.has(id));
    if (stray.length) throw ApiError.badRequest('Some movements are already reconciled, belong to another account, or are dated after the statement');
    const cleared = clearedBalance(sheet.opening, sheet.items, list);
    const difference = round2(D(bank).minus(D(cleared)));
    if (Math.abs(difference) >= 0.005) {
      const f = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      throw ApiError.badRequest(`The ticked balance ${f(cleared)} ${account.currency} does not match the statement ${f(bank)} ${account.currency} (difference ${f(difference)}). Tick the missing movements, or record bank charges or interest first.`);
    }
    if (list.length) {
      const clearedRows = await tx.finCashTransaction.updateMany({ where: { id: { in: list }, accountId: account.id, reconciled: false }, data: { reconciled: true, reconciledAt: new Date(), reconciledById: userId } });
      if (clearedRows.count !== list.length) throw ApiError.conflict('Reconciliation changed. Refresh the worksheet and try again.');
    }
    const items = sheet.items.filter((i) => list.includes(i.id));
    const entry = {
      id: randomUUID(), statementDate: at.toISOString(), statementBalance: round2(bank), opening: sheet.opening, cleared,
      moneyIn: round2(items.filter((i) => i.signed > 0).reduce((s, i) => s.plus(D(i.signed)), D(0))),
      moneyOut: round2(items.filter((i) => i.signed < 0).reduce((s, i) => s.minus(D(i.signed)), D(0))),
      count: list.length, itemIds: list, outstanding: sheet.items.length - list.length, by: userId, at: new Date().toISOString(),
    };
    await saveHistory(tx, account.id, [entry, ...history]);
    return entry;
  });
}

/** Undo the latest reconciliation: its movements go back to not reconciled. */
export async function undoLastReconciliation(account) {
  return prisma.$transaction(async (tx) => {
    await lockReconciliationAccount(tx, account.id);
    const history = await recHistory(account.id, tx);
    const last = history[0];
    if (!last) throw ApiError.badRequest('There is no reconciliation to undo');
    if (last.itemIds?.length) {
      await tx.finCashTransaction.updateMany({ where: { id: { in: last.itemIds }, accountId: account.id }, data: { reconciled: false, reconciledAt: null, reconciledById: null } });
    }
    await saveHistory(tx, account.id, history.slice(1));
    return last;
  });
}

/** One reconciliation with its movements, for the report. */
export async function reconciliationDetail(account, recId) {
  const history = await recHistory(account.id);
  const rec = history.find((h) => h.id === recId);
  if (!rec) throw ApiError.notFound('Reconciliation not found');
  const items = rec.itemIds?.length ? await prisma.finCashTransaction.findMany({ where: { id: { in: rec.itemIds }, accountId: account.id }, orderBy: { txnDate: 'asc' } }) : [];
  return { ...rec, items: items.map((t) => ({ id: t.id, txnDate: t.txnDate, description: t.description, reference: t.reference, sourceType: t.sourceType, direction: t.direction, amount: Number(t.amount), signed: signed(t) })) };
}
