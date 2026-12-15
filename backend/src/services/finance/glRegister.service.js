import { createHash } from 'node:crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { D, periodOf, rangeFromQuery, round2 } from './money.js';
import { buildJournal, loadJournalDocs } from './journal.service.js';
import { classify, openingEntries } from './statements.service.js';
import { customAccountKey } from './glAccounts.service.js';

export function ledgerWindow(query) {
  const { from, to } = rangeFromQuery(query);
  if (to - from > 366 * 864e5) throw ApiError.badRequest('Choose a date range of up to 366 days');
  return { from, to };
}

export function groupJournal(lines, accountFor) {
  const documents = new Map();
  for (const row of lines) {
    const key = sourceIdentity(row.doc, row.currency);
    const document = documents.get(key) || { sourceKey: row.doc, currency: row.currency, postedOn: row.date, memo: row.memo, lines: [] };
    document.lines.push({ accountKey: row.key, ...accountFor(row.key), debit: row.debit, credit: row.credit });
    documents.set(key, document);
  }
  return [...documents.values()];
}

export const sourceIdentity = (key, currency) => `${key}|${currency}`;
export const postingToken = (documents) => createHash('sha256').update(JSON.stringify(documents)).digest('hex');
const postedAmounts = (doc) => JSON.stringify([
  new Date(doc.postedOn).toISOString(),
  doc.lines.map((line) => [line.accountKey, Number(line.debit), Number(line.credit)]).sort(),
]);
const reversalSources = new Map([
  ['INVOICE_CANCEL', 'INVOICE'], ['RECEIPT_REVERSAL', 'RECEIPT'], ['PAYMENT_REVERSAL', 'PAYMENT'],
  ['EXPENSE_REVERSAL', 'EXPENSE'], ['MANUAL_REVERSAL', 'MANUAL'], ['PAYROLL_REVERSAL', 'PAYROLL'],
  ['CASH_REVERSAL', 'CASH'],
  ['PAYREQ_CANCEL', 'PAYREQ'], ['PAYEXEC_REVERSAL', 'PAYEXEC'],
]);

function originalSource(sourceKey) {
  const separator = sourceKey.indexOf(':');
  const original = reversalSources.get(sourceKey.slice(0, separator));
  return original ? `${original}${sourceKey.slice(separator)}` : null;
}
export const hasBalancedLines = (lines) => lines.every((line) => (line.debit > 0 && line.credit === 0) || (line.credit > 0 && line.debit === 0))
  && lines.reduce((balance, line) => balance.plus(line.debit).minus(line.credit), D(0)).isZero();

export function currencyTotals(lines) {
  const totals = new Map();
  for (const line of lines) {
    const total = totals.get(line.currency) || { currency: line.currency, debit: D(0), credit: D(0) };
    total.debit = total.debit.plus(line.debit);
    total.credit = total.credit.plus(line.credit);
    totals.set(line.currency, total);
  }
  return [...totals.values()].map((total) => ({ ...total, debit: round2(total.debit), credit: round2(total.credit) }));
}

export async function postingCandidates(companyId, from, to, db = prisma) {
  const where = { companyId };
  const [docs, cash, mappings, custom] = await Promise.all([
    loadJournalDocs(where, from, to, db),
    db.finAccount.findMany({ where, orderBy: { id: 'asc' } }),
    db.finGlMapping.findMany({ where }),
    db.finGlAccount.findMany({ where }),
  ]);
  const codes = new Map(mappings.map((row) => [row.key, row]));
  const cashNames = new Map(cash.map((row) => [`CASH:${row.id}`, row.name]));
  const customByKey = new Map(custom.map((row) => [customAccountKey(row.id), row]));
  const range = (date) => date >= from && date <= to;
  const journal = [...buildJournal(docs, { from, to }), ...openingEntries(cash)].filter((line) => range(new Date(line.date)));

  return groupJournal(journal, (key) => {
    const companyAccount = customByKey.get(key);
    const mapping = codes.get(key) || (key.startsWith('CASH:') && codes.get('CASH'));
    return { code: companyAccount?.code || mapping?.glCode || null, account: companyAccount?.name || mapping?.glName || classify(key, cashNames.get(key)).label };
  }).map((doc) => ({ ...doc, lines: [...doc.lines].sort((a, b) => a.accountKey.localeCompare(b.accountKey) || a.debit - b.debit || a.credit - b.credit) }))
    .sort((a, b) => new Date(a.postedOn) - new Date(b.postedOn) || a.sourceKey.localeCompare(b.sourceKey) || a.currency.localeCompare(b.currency));
}

export async function pendingPosting(client, companyId, candidates) {
  const sourceKeys = [...new Set(candidates.flatMap((doc) => [doc.sourceKey, originalSource(doc.sourceKey)]).filter(Boolean))];
  const [posted, periods] = await Promise.all([
    client.finGlDocument.findMany({ where: { companyId, sourceKey: { in: sourceKeys } }, select: { sourceKey: true, currency: true, postedOn: true, lines: { orderBy: { id: 'asc' }, select: { accountKey: true, code: true, account: true, debit: true, credit: true } } } }),
    client.finPeriod.findMany({ where: { companyId, status: 'CLOSED' }, select: { period: true } }),
  ]);
  const existing = new Map(posted.map((doc) => [sourceIdentity(doc.sourceKey, doc.currency), doc]));
  const closed = new Set(periods.map((row) => row.period));
  const pending = candidates.filter((doc) => !existing.has(sourceIdentity(doc.sourceKey, doc.currency)));
  const open = pending.filter((doc) => !closed.has(periodOf(doc.postedOn)));
  const available = new Map([...existing, ...open.map((doc) => [sourceIdentity(doc.sourceKey, doc.currency), doc])]);
  const ready = open.flatMap((doc) => {
    const original = originalSource(doc.sourceKey);
    if (!original) return [doc];
    const snapshot = available.get(sourceIdentity(original, doc.currency));
    if (!snapshot) return [];
    const lines = snapshot.lines.map((line) => ({ ...line, debit: Number(line.credit), credit: Number(line.debit) }));
    return [{ ...doc, lines }];
  });
  const changed = candidates.filter((doc) => {
    const prior = existing.get(sourceIdentity(doc.sourceKey, doc.currency));
    return prior && !originalSource(doc.sourceKey) && postedAmounts(prior) !== postedAmounts(doc);
  }).map((doc) => doc.memo);
  return { ready, changed, alreadyPosted: candidates.length - pending.length, closed: pending.length - open.length, waiting: open.length - ready.length, unbalanced: ready.filter((doc) => !hasBalancedLines(doc.lines)).map((doc) => doc.sourceKey) };
}

export function financeSourceLink(source) {
  const separator = source.indexOf(':');
  const kind = source.slice(0, separator);
  const id = encodeURIComponent(source.slice(separator + 1));
  if (kind === 'INVOICE' || kind === 'INVOICE_CANCEL') return `/finance/receivables?invoice=${id}`;
  if (kind === 'MANUAL' || kind === 'MANUAL_REVERSAL') return `/finance/journals?journal=${id}`;
  if (kind === 'BILL') return `/finance/payables?bill=${id}`;
  if (kind === 'EXPENSE' || kind === 'EXPENSE_REVERSAL') return `/finance/expenses?expense=${id}`;
  if (kind === 'PAYREQ' || kind === 'PAYREQ_CANCEL') return `/finance/payment-requests?id=${id}`;
  return null;
}
