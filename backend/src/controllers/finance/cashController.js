/*
 * Finance → Cash & bank (proposal §10): company accounts, a register of cash
 * and bank movements, transfers between accounts and reconciliation ticks.
 * Movements are never edited or deleted; a correction is an opposite entry.
 * FleetOps does not connect to any bank: statement data is entered or
 * imported by Finance.
 */
import { randomUUID } from 'node:crypto';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { ACCOUNT_KINDS } from '../../services/finance/constants.js';
import { D, monthsBetween, periodOf, rangeFromQuery, round2 } from '../../services/finance/money.js';
import { converterFor } from '../../services/finance/ledger.service.js';
import { lockReconciliationAccount, recHistory } from '../../services/finance/bankRec.service.js';
import {
  assertPostingPeriodOpen, audit, ccy, dateOr, financeScope, loadOwned, money, writeCompany,
} from '../../services/finance/guards.js';

/**
 * Write one movement on an account inside a transaction. The account must be
 * active, belong to the company and be in the same currency as the money.
 */
export async function recordCashMovement(tx, { companyId, accountId, direction, amount, currency, txnDate, description, reference = null, sourceType = 'MANUAL', sourceId = null, transferGroup = null, userId = null }) {
  await assertPostingPeriodOpen(tx, companyId, txnDate);
  const account = await tx.finAccount.findUnique({ where: { id: accountId } });
  if (!account || account.companyId !== companyId) throw ApiError.badRequest('Account not found in this company');
  if (!account.isActive && sourceType !== 'REVERSAL') throw ApiError.badRequest(`Account ${account.name} is closed`);
  if (String(account.currency).toUpperCase() !== String(currency).toUpperCase()) {
    throw ApiError.badRequest(`Account ${account.name} is in ${account.currency}; this amount is in ${currency}`);
  }
  return tx.finCashTransaction.create({
    data: { companyId, accountId, direction, amount, currency: account.currency, txnDate, description, reference: reference || null, sourceType, sourceId, transferGroup, createdById: userId },
  });
}

const balanceOf = (account, txns) => round2(txns.reduce((s, t) => (t.direction === 'IN' ? s.plus(D(t.amount)) : s.minus(D(t.amount))), D(account.openingBalance)));

export const listAccounts = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const accounts = await prisma.finAccount.findMany({
    where: { ...companyWhere, ...(req.query.all === 'true' ? {} : { isActive: true }) },
    include: { transactions: { select: { direction: true, amount: true, reconciled: true, txnDate: true } } },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  });
  res.json({
    success: true,
    data: accounts.map(({ transactions, ...a }) => ({
      ...a,
      balance: balanceOf(a, transactions),
      reconciledBalance: balanceOf(a, transactions.filter((t) => t.reconciled)),
      unreconciled: transactions.filter((t) => !t.reconciled).length,
      movements: transactions.length,
      lastMovementAt: transactions.reduce((m, t) => (!m || t.txnDate > m ? t.txnDate : m), null),
    })),
  });
});

export const createAccount = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const companyId = await writeCompany(req, body.companyId);
  const name = String(body.name || '').trim();
  if (!name) throw ApiError.badRequest('Account name is required');
  const openingBalance = Number(body.openingBalance || 0);
  const openingDate = dateOr(body.openingDate);
  const account = await prisma.$transaction(async (tx) => {
    if (openingBalance !== 0) await assertPostingPeriodOpen(tx, companyId, openingDate);
    return tx.finAccount.create({ data: {
      companyId,
      name,
      kind: ACCOUNT_KINDS.includes(body.kind) ? body.kind : 'BANK',
      bankName: body.bankName || null,
      accountNumber: body.accountNumber || null,
      currency: ccy(body.currency),
      openingBalance,
      openingDate,
      createdById: req.user.id,
    } });
  });
  await audit(req, 'CREATE', 'FinAccount', account.id, { name, currency: account.currency });
  res.status(201).json({ success: true, data: account });
});

export const updateAccount = asyncHandler(async (req, res) => {
  const account = await loadOwned(req, 'finAccount', req.params.id);
  const body = req.body || {};
  const data = {};
  for (const k of ['name', 'bankName', 'accountNumber']) if (body[k] !== undefined) data[k] = body[k] || null;
  if (body.isActive !== undefined) data.isActive = !!body.isActive;
  if (data.name === null) throw ApiError.badRequest('Account name is required');
  const updated = await prisma.finAccount.update({ where: { id: account.id }, data });
  await audit(req, 'UPDATE', 'FinAccount', account.id, data);
  res.json({ success: true, data: updated });
});

export const listTransactions = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const where = { ...companyWhere };
  if (req.query.accountId) where.accountId = String(req.query.accountId);
  if (req.query.from || req.query.to) where.txnDate = { ...(req.query.from ? { gte: new Date(req.query.from) } : {}), ...(req.query.to ? { lte: new Date(`${req.query.to}T23:59:59.999Z`) } : {}) };
  if (req.query.reconciled === 'true') where.reconciled = true;
  if (req.query.reconciled === 'false') where.reconciled = false;
  const rows = await prisma.finCashTransaction.findMany({ where, include: { account: { select: { name: true } } }, orderBy: [{ txnDate: 'desc' }, { createdAt: 'desc' }], take: 1000 });
  res.json({ success: true, data: rows });
});

/** Manual receipt or payment that did not come through AR / AP / expenses. */
export const createTransaction = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const account = await loadOwned(req, 'finAccount', body.accountId);
  if (!['IN', 'OUT'].includes(body.direction)) throw ApiError.badRequest('Direction must be IN or OUT');
  const description = String(body.description || '').trim();
  if (!description) throw ApiError.badRequest('Description is required');
  const txnDate = dateOr(body.txnDate);
  const row = await prisma.$transaction((tx) => recordCashMovement(tx, {
    companyId: account.companyId, accountId: account.id, direction: body.direction, amount: money(body.amount), currency: account.currency,
    txnDate, description, reference: body.reference, sourceType: 'MANUAL', userId: req.user.id,
  }));
  await audit(req, 'CREATE', 'FinCashTransaction', row.id, { account: account.name, direction: row.direction, amount: Number(row.amount) });
  res.status(201).json({ success: true, data: row });
});

export const transfer = asyncHandler(async (req, res) => {
  const body = req.body || {};
  if (!body.fromAccountId || body.fromAccountId === body.toAccountId) throw ApiError.badRequest('Choose two different accounts');
  const [src, dst] = await Promise.all([loadOwned(req, 'finAccount', body.fromAccountId), loadOwned(req, 'finAccount', body.toAccountId)]);
  if (src.companyId !== dst.companyId) throw ApiError.badRequest('Transfers are between accounts of the same company');
  if (src.currency !== dst.currency) throw ApiError.badRequest('Both accounts must be in the same currency');
  const amount = money(body.amount);
  const txnDate = dateOr(body.txnDate);
  const group = randomUUID();
  const memo = String(body.description || '').trim() || `Transfer ${src.name} → ${dst.name}`;
  await prisma.$transaction(async (tx) => {
    await recordCashMovement(tx, { companyId: src.companyId, accountId: src.id, direction: 'OUT', amount, currency: src.currency, txnDate, description: memo, reference: body.reference, sourceType: 'TRANSFER', transferGroup: group, userId: req.user.id });
    await recordCashMovement(tx, { companyId: dst.companyId, accountId: dst.id, direction: 'IN', amount, currency: dst.currency, txnDate, description: memo, reference: body.reference, sourceType: 'TRANSFER', transferGroup: group, userId: req.user.id });
  });
  await audit(req, 'TRANSFER', 'FinAccount', src.id, { to: dst.id, amount });
  res.status(201).json({ success: true });
});

/** Reverse a manual movement with an opposite entry. */
export const reverseTransaction = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required');
  const txn = await loadOwned(req, 'finCashTransaction', req.params.id);
  if (txn.sourceType !== 'MANUAL') throw ApiError.conflict('Reverse this from its receipt, payment or expense instead');
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "FinCashTransaction" WHERE id = ${txn.id} FOR UPDATE`;
    const done = await tx.finCashTransaction.findFirst({ where: { companyId: txn.companyId, sourceType: 'REVERSAL', sourceId: txn.id } });
    if (done) throw ApiError.conflict('This movement is already reversed');
    await recordCashMovement(tx, {
      companyId: txn.companyId, accountId: txn.accountId, direction: txn.direction === 'IN' ? 'OUT' : 'IN', amount: Number(txn.amount), currency: txn.currency,
      txnDate: now, description: `Reversal: ${txn.description} (${reason})`, reference: txn.reference, sourceType: 'REVERSAL', sourceId: txn.id, userId: req.user.id,
    });
  });
  await audit(req, 'REVERSE', 'FinCashTransaction', txn.id, { reason });
  res.json({ success: true });
});

/** Tick (or untick) movements as matched to the bank statement. */
export const reconcile = asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
  if (!ids.length) throw ApiError.badRequest('Choose at least one movement');
  const reconciled = req.body?.reconciled !== false;
  const companyWhere = await financeScope(req);
  const result = await prisma.$transaction(async (tx) => {
    const where = { ...companyWhere, id: { in: ids } };
    const movements = await tx.finCashTransaction.findMany({ where, select: { accountId: true } });
    const accounts = [...new Set(movements.map(({ accountId }) => accountId))].sort();
    const selected = new Set(ids);
    for (const accountId of accounts) {
      await lockReconciliationAccount(tx, accountId);
      const history = await recHistory(accountId, tx);
      const onStatement = history.some((statement) => statement.itemIds?.some((id) => selected.has(id)));
      if (onStatement) throw ApiError.conflict('This selection includes a movement on a completed bank reconciliation. Use Bank Reconciliation to undo the statement first.');
    }
    return tx.finCashTransaction.updateMany({
      where,
      data: reconciled ? { reconciled: true, reconciledAt: new Date(), reconciledById: req.user.id } : { reconciled: false, reconciledAt: null, reconciledById: null },
    });
  });
  await audit(req, reconciled ? 'RECONCILE' : 'UNRECONCILE', 'FinCashTransaction', null, { count: result.count });
  res.json({ success: true, data: { count: result.count } });
});

/**
 * The cash position and flow for a period, in one currency: the balance
 * across accounts, money in and out against the same length of time before,
 * a day-by-day (month-by-month beyond ~2 months) running balance and where
 * the money came from and went. Transfers between the company's own
 * accounts are left out of in/out unless one account is chosen.
 */
export const cashSummary = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const { convert, currency } = await converterFor(req.actingCompanyId || req.user.companyId, req.query.currency);
  const { from, to } = rangeFromQuery(req.query);
  const one = req.query.accountId ? String(req.query.accountId) : null;
  const accounts = await prisma.finAccount.findMany({
    where: { ...companyWhere, ...(one ? { id: one } : {}) },
    include: { transactions: { select: { direction: true, amount: true, currency: true, txnDate: true, sourceType: true, reconciled: true } } },
  });
  const signed = (t) => (convert(t.amount, t.currency, t.txnDate) || 0) * (t.direction === 'IN' ? 1 : -1);
  const accountOpening = accounts.map((account) => ({ txnDate: account.openingDate || account.createdAt || new Date(0), value: convert(account.openingBalance, account.currency, account.openingDate || account.createdAt) || 0, kind: account.kind }));
  const openingAt = (date) => accountOpening.filter((a) => a.txnDate <= date).reduce((sum, a) => sum + a.value, 0);
  const all = accounts.flatMap((a) => a.transactions);
  const flows = (list) => list.filter((t) => one || t.sourceType !== 'TRANSFER');
  const inRange = (t, f, e) => t.txnDate >= f && t.txnDate <= e;
  const sumIn = (list) => round2(list.filter((t) => t.direction === 'IN').reduce((x, t) => x + (convert(t.amount, t.currency, t.txnDate) || 0), 0));
  const sumOut = (list) => round2(list.filter((t) => t.direction === 'OUT').reduce((x, t) => x + (convert(t.amount, t.currency, t.txnDate) || 0), 0));
  const balanceAt = (d) => round2(openingAt(d) + all.filter((t) => t.txnDate <= d).reduce((x, t) => x + signed(t), 0));

  const period = all.filter((t) => inRange(t, from, to));
  const span = to.getTime() - from.getTime();
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - span);
  const prev = all.filter((t) => inRange(t, prevFrom, prevTo));
  const now = new Date();
  const current = all.filter((t) => t.txnDate <= now);
  const unrec = current.filter((t) => !t.reconciled);
  const byKind = {};
  for (const row of accountOpening.filter((a) => a.txnDate <= now)) byKind[row.kind] = (byKind[row.kind] || 0) + row.value;
  for (const a of accounts) byKind[a.kind] = round2((byKind[a.kind] || 0) + a.transactions.filter((t) => t.txnDate <= now).reduce((x, t) => x + signed(t), 0));

  const totals = {
    balance: balanceAt(now),
    reconciledBalance: round2(openingAt(now) + current.filter((t) => t.reconciled).reduce((x, t) => x + signed(t), 0)),
    openingBalance: balanceAt(new Date(from.getTime() - 1)),
    closingBalance: balanceAt(to),
    inflow: sumIn(flows(period)),
    outflow: sumOut(flows(period)),
    movements: period.length,
    unreconciled: unrec.length,
    unreconciledValue: round2(unrec.reduce((x, t) => x + Math.abs(convert(t.amount, t.currency, t.txnDate) || 0), 0)),
    accounts: accounts.filter((account) => account.isActive !== false).length,
  };
  totals.net = round2(totals.inflow - totals.outflow);
  const previous = { from: prevFrom, to: prevTo, inflow: sumIn(flows(prev)), outflow: sumOut(flows(prev)) };
  previous.net = round2(previous.inflow - previous.outflow);

  // Use the same calendar boundaries as the period and its closing balance.
  const daily = span <= 62 * 864e5;
  const bucketOf = (d) => (daily ? d.toISOString().slice(0, 10) : periodOf(d));
  const buckets = [];
  if (daily) {
    for (let t = new Date(bucketOf(from)); t <= to; t = new Date(t.getTime() + 864e5)) buckets.push(bucketOf(t));
  } else buckets.push(...monthsBetween(from, to));
  const seriesBy = new Map(buckets.map((b) => [b, { bucket: b, inflow: 0, outflow: 0, balance: null }]));
  for (const t of flows(period)) {
    const b = seriesBy.get(bucketOf(t.txnDate));
    if (!b) continue;
    if (t.direction === 'IN') b.inflow += convert(t.amount, t.currency, t.txnDate) || 0; else b.outflow += convert(t.amount, t.currency, t.txnDate) || 0;
  }
  // Running balance at the end of each bucket (every movement, transfers included: they net to zero).
  let running = totals.openingBalance;
  const sorted = [...period.map((entry) => ({ txnDate: entry.txnDate, value: signed(entry) })), ...accountOpening.filter((entry) => inRange(entry, from, to))].sort((a, b) => a.txnDate - b.txnDate);
  let i = 0;
  const points = [...seriesBy.values()].map((b) => {
    while (i < sorted.length && bucketOf(sorted[i].txnDate) <= b.bucket) { running += sorted[i].value; i += 1; }
    return { ...b, inflow: round2(b.inflow), outflow: round2(b.outflow), balance: round2(running) };
  });

  const sourceBy = new Map();
  for (const t of flows(period)) {
    const g = sourceBy.get(t.sourceType) || { source: t.sourceType, inflow: 0, outflow: 0, count: 0 };
    if (t.direction === 'IN') g.inflow += convert(t.amount, t.currency, t.txnDate) || 0; else g.outflow += convert(t.amount, t.currency, t.txnDate) || 0;
    g.count += 1;
    sourceBy.set(t.sourceType, g);
  }
  const bySource = [...sourceBy.values()].map((g) => ({ ...g, inflow: round2(g.inflow), outflow: round2(g.outflow) })).sort((a, b) => (b.inflow + b.outflow) - (a.inflow + a.outflow));

  res.json({ success: true, data: { currency, from, to, totals, previous, byKind, series: { granularity: daily ? 'DAY' : 'MONTH', points }, bySource } });
});
