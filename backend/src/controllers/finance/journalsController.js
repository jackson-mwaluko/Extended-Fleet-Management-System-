/*
 * Finance → Manual journals: Finance's own double-entry adjustments that no
 * operational module records (depreciation, accruals, prepayments, loans,
 * capital, opening balances, corrections).
 *
 * A Finance Assistant or Officer prepares it (SUBMITTED); a Finance Manager or
 * GCFO, never the preparer, posts it (POSTED) — only then does it reach the
 * ledgers and statements. A posted journal is corrected by reversing it (a
 * mirror entry on the reversal day), never by editing. Lines that touch a
 * cash or bank account also move that account in Cash & Bank.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { D, rangeFromQuery, round2 } from '../../services/finance/money.js';
import { getFinanceSettings } from '../../services/finance/ledger.service.js';
import { MANUAL_ACCOUNTS, POSTING_KEYS } from '../../services/finance/journal.service.js';
import { customAccountDetails, customAccountKey } from '../../services/finance/glAccounts.service.js';
import { classify, OPENING_KEY } from '../../services/finance/statements.service.js';
import {
  assertApprovalAuthority, assertNotSelf, assertPostingPeriodOpen, audit, ccy, dateOr, financeScope, loadOwned, nextNumber, withNumberRetry, writeCompany,
} from '../../services/finance/guards.js';
import { recordCashMovement } from './cashController.js';

const MANUAL_KEYS = new Set(MANUAL_ACCOUNTS.map((a) => a.key));
const KNOWN = new Set([...POSTING_KEYS.map(([k]) => k), OPENING_KEY]);

/** Every account a journal line may use, grouped for the form. */
async function accountsFor(companyId) {
  const [cash, custom] = await Promise.all([
    prisma.finAccount.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, currency: true, kind: true }, orderBy: { name: 'asc' } }),
    prisma.finGlAccount.findMany({ where: { companyId, isActive: true } }),
  ]);
  const rows = [...KNOWN].map((key) => {
    const c = classify(key);
    return { key, label: c.label || key, type: c.type, group: c.group, manualOnly: MANUAL_KEYS.has(key) };
  });
  for (const a of cash) rows.push({ key: `CASH:${a.id}`, label: `${a.name} (${a.currency})`, type: 'ASSET', group: 'Cash and bank', currency: a.currency });
  for (const a of custom) rows.push({ ...customAccountDetails(a), key: customAccountKey(a.id), label: `${a.code} · ${a.name}`, manualOnly: true });
  const order = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'];
  return rows.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
}

/** Check and clean the lines: known accounts, one side each, debits = credits. */
async function cleanLines(companyId, lines, currency) {
  if (!Array.isArray(lines) || lines.length < 2) throw ApiError.badRequest('A journal needs at least two lines');
  const accounts = new Map((await accountsFor(companyId)).map((a) => [a.key, a]));
  const out = lines.map((l, i) => {
    const key = String(l.key || '');
    const acc = accounts.get(key);
    if (!acc) throw ApiError.badRequest(`Line ${i + 1}: choose an account`);
    const debit = round2(D(Number(l.debit) || 0));
    const credit = round2(D(Number(l.credit) || 0));
    if (debit < 0 || credit < 0) throw ApiError.badRequest(`Line ${i + 1}: amounts cannot be negative`);
    if ((debit > 0) === (credit > 0)) throw ApiError.badRequest(`Line ${i + 1}: enter a debit or a credit, not both`);
    if (acc.currency && acc.currency !== currency) throw ApiError.badRequest(`Line ${i + 1}: ${acc.label} is in ${acc.currency}; this journal is in ${currency}`);
    return { key, label: acc.label, description: String(l.description || '').trim().slice(0, 200) || null, debit, credit };
  });
  const dr = round2(out.reduce((s, l) => s.plus(D(l.debit)), D(0)));
  const cr = round2(out.reduce((s, l) => s.plus(D(l.credit)), D(0)));
  if (Math.abs(dr - cr) >= 0.005) throw ApiError.badRequest(`Debits (${dr}) and credits (${cr}) must be equal`);
  if (dr <= 0) throw ApiError.badRequest('Enter the amounts');
  return { lines: out, total: dr };
}

export const listAccounts = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  res.json({ success: true, data: await accountsFor(companyId) });
});

export const listJournals = asyncHandler(async (req, res) => {
  const where = { ...(await financeScope(req)) };
  if (typeof req.query.id === 'string') where.id = req.query.id;
  if (req.query.status) where.status = String(req.query.status);
  if (req.query.from || req.query.to) {
    const { from, to } = rangeFromQuery(req.query);
    where.entryDate = { gte: from, lte: to };
  }
  const rows = await prisma.finJournalEntry.findMany({ where, orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }], take: 500 });
  const ids = [...new Set(rows.flatMap((r) => [r.createdById, r.approvedById, r.reversedById]).filter(Boolean))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const name = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
  res.json({ success: true, data: rows.map((r) => ({ ...r, createdBy: name.get(r.createdById) || null, approvedBy: name.get(r.approvedById) || null, reversedBy: name.get(r.reversedById) || null })) });
});

export const createJournal = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const companyId = await writeCompany(req, body.companyId);
  const settings = await getFinanceSettings(companyId);
  const currency = ccy(body.currency, settings.reportingCurrency);
  const memo = String(body.memo || '').trim();
  if (!memo) throw ApiError.badRequest('Say what the journal is for');
  const entryDate = dateOr(body.entryDate);
  const { lines, total } = await cleanLines(companyId, body.lines, currency);
  const row = await withNumberRetry(() => prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, companyId, entryDate);
    return tx.finJournalEntry.create({ data: {
      companyId, number: await nextNumber(tx, 'finJournalEntry', companyId, 'JV', entryDate),
      entryDate, memo: memo.slice(0, 300), reference: body.reference ? String(body.reference).slice(0, 100) : null,
      currency, lines, total, documentKey: body.documentKey || null, status: 'SUBMITTED', createdById: req.user.id,
    } });
  }));
  await audit(req, 'CREATE', 'FinJournalEntry', row.id, { number: row.number, total });
  res.status(201).json({ success: true, data: row });
});

/** Post: the journal reaches the ledgers; cash lines move their accounts. */
export const postJournal = asyncHandler(async (req, res) => {
  const j = await loadOwned(req, 'finJournalEntry', req.params.id);
  if (j.status !== 'SUBMITTED') throw ApiError.conflict('Only a submitted journal can be posted');
  assertNotSelf(j, req.user, 'post');
  await assertApprovalAuthority(req.user, j.companyId, j.total, j.currency);
  const updated = await prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, j.companyId, j.entryDate);
    const done = await tx.finJournalEntry.updateMany({ where: { id: j.id, status: 'SUBMITTED' }, data: { status: 'POSTED', approvedById: req.user.id, approvedAt: new Date() } });
    if (!done.count) throw ApiError.conflict('Someone else acted on this journal just now');
    for (const l of j.lines || []) {
      if (!String(l.key).startsWith('CASH:')) continue;
      await recordCashMovement(tx, {
        companyId: j.companyId, accountId: String(l.key).slice(5), direction: Number(l.debit) > 0 ? 'IN' : 'OUT',
        amount: Number(l.debit) || Number(l.credit), currency: j.currency, txnDate: j.entryDate,
        description: `Journal ${j.number} · ${l.description || j.memo}`, reference: j.reference, sourceType: 'JOURNAL', sourceId: j.id, userId: req.user.id,
      });
    }
    return tx.finJournalEntry.findUnique({ where: { id: j.id } });
  });
  await audit(req, 'APPROVE', 'FinJournalEntry', j.id, { number: j.number });
  res.json({ success: true, data: updated });
});

export const rejectJournal = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required');
  const j = await loadOwned(req, 'finJournalEntry', req.params.id);
  if (j.status !== 'SUBMITTED') throw ApiError.conflict('Only a submitted journal can be rejected');
  const updated = await prisma.finJournalEntry.update({ where: { id: j.id }, data: { status: 'REJECTED', rejectionReason: reason } });
  await audit(req, 'REJECT', 'FinJournalEntry', j.id, { number: j.number, reason });
  res.json({ success: true, data: updated });
});

/** Reverse a posted journal: the mirror posts today; cash lines are offset. */
export const reverseJournal = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required');
  const j = await loadOwned(req, 'finJournalEntry', req.params.id);
  if (j.status !== 'POSTED') throw ApiError.conflict('Only a posted journal can be reversed');
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, j.companyId, now);
    const done = await tx.finJournalEntry.updateMany({ where: { id: j.id, status: 'POSTED' }, data: { status: 'REVERSED', reversalReason: reason, reversedById: req.user.id, reversedAt: now } });
    if (!done.count) throw ApiError.conflict('Someone else acted on this journal just now');
    for (const l of j.lines || []) {
      if (!String(l.key).startsWith('CASH:')) continue;
      await recordCashMovement(tx, {
        companyId: j.companyId, accountId: String(l.key).slice(5), direction: Number(l.debit) > 0 ? 'OUT' : 'IN',
        amount: Number(l.debit) || Number(l.credit), currency: j.currency, txnDate: now,
        description: `Reversal of journal ${j.number}: ${reason}`, sourceType: 'REVERSAL', sourceId: j.id, userId: req.user.id,
      });
    }
  });
  await audit(req, 'REVERSE', 'FinJournalEntry', j.id, { number: j.number, reason });
  res.json({ success: true });
});
