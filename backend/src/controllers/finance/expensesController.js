/*
 * Finance → Expenses (proposal §5, §11): general, compliance and office
 * expenses that no operational module records, with submit → verify →
 * approve, segregation of duties, the management threshold and controlled
 * reversal. Operational expenses (fuel, trip costs, workshop) are read from
 * their own modules in the "operational feed", never re-entered here.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { COST_GROUPS, COST_GROUP_KEYS } from '../../services/finance/constants.js';
import { monthsBetween, periodOf, rangeFromQuery, round2 } from '../../services/finance/money.js';
import { converterFor, getFinanceSettings, loadCostLines } from '../../services/finance/ledger.service.js';
import {
  assertApprovalAuthority, assertNotSelf, assertPostingPeriodOpen, audit, ccy, dateOr, financeScope, loadOwned, money, nextNumber, withNumberRetry, writeCompany,
} from '../../services/finance/guards.js';
import { recordCashMovement } from './cashController.js';
import { costLinesFor } from '../../services/finance/payrollPrivacy.service.js';
import { treasuryOn } from '../../services/treasury/access.js';
import { reverseTreasuryLine } from '../../services/treasury/paymentLines.js';

export const listExpenses = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const where = { ...companyWhere };
  if (typeof req.query.id === 'string') where.id = req.query.id;
  if (req.query.status === 'PENDING') where.status = { in: ['SUBMITTED', 'VERIFIED'] };
  else if (req.query.status) where.status = String(req.query.status);
  if (req.query.category) where.category = String(req.query.category);
  if (req.query.from || req.query.to) {
    const { from, to } = rangeFromQuery(req.query);
    where.expenseDate = { gte: from, lte: to };
  }
  const rows = await prisma.finExpense.findMany({ where, orderBy: { expenseDate: 'desc' }, take: 500 });
  res.json({ success: true, data: rows });
});

export const createExpense = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const companyId = await writeCompany(req, body.companyId);
  const settings = await getFinanceSettings(companyId);
  const category = String(body.category || '').toUpperCase();
  if (!COST_GROUP_KEYS.includes(category)) throw ApiError.badRequest('Choose a cost category');
  const description = String(body.description || '').trim();
  if (!description) throw ApiError.badRequest('Description is required');
  const expenseDate = dateOr(body.expenseDate);
  if (body.tripId) {
    const trip = await prisma.trip.findFirst({ where: { id: body.tripId, companyId }, select: { id: true } });
    if (!trip) throw ApiError.badRequest('Trip not found in this company');
  }
  if (body.vehicleId) {
    const v = await prisma.vehicle.findFirst({ where: { id: body.vehicleId, companyId }, select: { id: true } });
    if (!v) throw ApiError.badRequest('Truck not found in this company');
  }
  const expense = await withNumberRetry(() => prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, companyId, expenseDate);
    return tx.finExpense.create({ data: {
      companyId,
      number: await nextNumber(tx, 'finExpense', companyId, 'EXP', expenseDate),
      category,
      subcategory: body.subcategory || null,
      description,
      amount: money(body.amount),
      currency: ccy(body.currency, settings.reportingCurrency),
      expenseDate,
      vehicleId: body.vehicleId || null,
      tripId: body.tripId || null,
      costCentreId: body.costCentreId || null,
      department: body.department || null,
      payee: body.payee || null,
      documentKey: body.documentKey || null,
      accountId: body.accountId || null,
      createdById: req.user.id,
    } });
  }));
  await audit(req, 'CREATE', 'FinExpense', expense.id, { number: expense.number, amount: Number(expense.amount), category });
  res.status(201).json({ success: true, data: expense });
});

export const verifyExpense = asyncHandler(async (req, res) => {
  const exp = await loadOwned(req, 'finExpense', req.params.id);
  if (exp.status !== 'SUBMITTED') throw ApiError.conflict('Only a submitted expense can be verified');
  assertNotSelf(exp, req.user, 'verify');
  const updated = await prisma.finExpense.update({ where: { id: exp.id }, data: { status: 'VERIFIED', verifiedById: req.user.id, verifiedAt: new Date() } });
  await audit(req, 'VERIFY', 'FinExpense', exp.id, { number: exp.number });
  res.json({ success: true, data: updated });
});

export const approveExpense = asyncHandler(async (req, res) => {
  const exp = await loadOwned(req, 'finExpense', req.params.id);
  if (exp.status !== 'VERIFIED') throw ApiError.conflict('Finance must verify the expense before it is approved');
  assertNotSelf(exp, req.user);
  await assertApprovalAuthority(req.user, exp.companyId, exp.amount, exp.currency);
  // With Treasury on, an expense to be paid from a bank or mobile money account is
  // approved as a payable and waits in the Treasury queue (cash already spent
  // from a petty cash account is recorded as before).
  const account = exp.accountId ? await prisma.finAccount.findUnique({ where: { id: exp.accountId }, select: { kind: true } }) : null;
  const viaTreasury = !!account && account.kind !== 'CASH' && await treasuryOn(exp.companyId);
  const updated = await prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, exp.companyId, exp.expenseDate);
    const approved = await tx.finExpense.updateMany({ where: { id: exp.id, status: 'VERIFIED' }, data: { status: 'APPROVED', approvedById: req.user.id, approvedAt: new Date(), ...(viaTreasury ? { accountId: null } : {}) } });
    if (!approved.count) throw ApiError.conflict('The expense changed while it was being approved');
    if (exp.accountId && !viaTreasury) {
      await recordCashMovement(tx, { companyId: exp.companyId, accountId: exp.accountId, direction: 'OUT', amount: Number(exp.amount), currency: exp.currency, txnDate: exp.expenseDate, description: `Expense ${exp.number} · ${exp.description}`, sourceType: 'EXPENSE', sourceId: exp.id, userId: req.user.id });
    }
    return tx.finExpense.findUniqueOrThrow({ where: { id: exp.id } });
  });
  await audit(req, 'APPROVE', 'FinExpense', exp.id, { number: exp.number });
  res.json({ success: true, data: updated });
});

export const rejectExpense = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required');
  const exp = await loadOwned(req, 'finExpense', req.params.id);
  if (!['SUBMITTED', 'VERIFIED'].includes(exp.status)) throw ApiError.conflict('Only a pending expense can be rejected');
  const updated = await prisma.finExpense.update({ where: { id: exp.id }, data: { status: 'REJECTED', rejectionReason: reason } });
  await audit(req, 'REJECT', 'FinExpense', exp.id, { number: exp.number, reason });
  res.json({ success: true, data: updated });
});

/**
 * Reverse an approved expense. It stays on record as REVERSED with who, when
 * and why; its cash movement is offset. Not allowed in a closed period.
 */
export const reverseExpense = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required');
  const exp = await loadOwned(req, 'finExpense', req.params.id);
  if (exp.status !== 'APPROVED') throw ApiError.conflict('Only an approved expense can be reversed');
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, exp.companyId, now);
    const reversed = await tx.finExpense.updateMany({ where: { id: exp.id, status: 'APPROVED' }, data: { status: 'REVERSED', reversalReason: reason, reversedById: req.user.id, reversedAt: now } });
    if (!reversed.count) throw ApiError.conflict('The expense was already reversed');
    const expense = await tx.finExpense.findUniqueOrThrow({ where: { id: exp.id } });
    if (expense.paidAt && !expense.accountId) {
      const line = await tx.paymentBatchItem.findFirst({ where: { companyId: exp.companyId, sourceType: 'FINANCE_EXPENSE', sourceId: exp.id, executionId: exp.id, status: 'PAID' } });
      const movement = line && await tx.finCashTransaction.findFirst({ where: { companyId: exp.companyId, sourceType: 'TREASURY_PAYMENT', sourceId: line.id, direction: 'OUT' } });
      if (!movement || !Array.isArray(line.posting) || !line.posting.length) {
        throw ApiError.conflict('The original Treasury payment is incomplete. Reconcile it before reversing the expense.');
      }
      await recordCashMovement(tx, { companyId: exp.companyId, accountId: movement.accountId, direction: 'IN', amount: movement.amount, currency: movement.currency, txnDate: now, description: `Reversal of ${exp.number}: ${reason}`, reference: movement.reference, sourceType: 'REVERSAL', sourceId: movement.id, userId: req.user.id });
      await reverseTreasuryLine(tx, { companyId: exp.companyId, sourceType: 'FINANCE_EXPENSE', sourceId: exp.id, executionId: exp.id, reversedAt: now, reason });
    } else if (exp.accountId) {
      await recordCashMovement(tx, { companyId: exp.companyId, accountId: exp.accountId, direction: 'IN', amount: Number(exp.amount), currency: exp.currency, txnDate: now, description: `Reversal of ${exp.number}: ${reason}`, sourceType: 'REVERSAL', sourceId: exp.id, userId: req.user.id });
    }
  });
  await audit(req, 'REVERSE', 'FinExpense', exp.id, { number: exp.number, reason });
  res.json({ success: true });
});

/** Every cost in the window from every module, for review in one list. */
export const operationalFeed = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const { from, to } = rangeFromQuery(req.query);
  const { convert, currency } = await converterFor(req.actingCompanyId || req.user.companyId, req.query.currency);
  let lines = await loadCostLines(companyWhere, { from, to });
  if (req.query.group) lines = lines.filter((l) => l.group === req.query.group);
  if (req.query.source) lines = lines.filter((l) => l.source === req.query.source);
  lines = await costLinesFor(req.user, lines, req.actingCompanyId || null);
  const vehicleIds = [...new Set(lines.map((l) => l.vehicleId).filter(Boolean))];
  const vehicles = await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } });
  const vehicleBy = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  res.json({
    success: true,
    data: {
      currency,
      rows: lines
        .map((l) => ({ ...l, groupLabel: COST_GROUPS[l.group] || l.group, vehicle: vehicleBy.get(l.vehicleId) || null, value: convert(l.amount, l.currency, l.date) }))
        .sort((a, b) => new Date(b.date) - new Date(a.date))
        .slice(0, 2000),
    },
  });
});

/**
 * Spending at a glance: every cost in the window (operational and company)
 * against the same length of time before, by category and by source, day by
 * day (month by month beyond ~2 months), the trucks costing most, and the
 * company expenses waiting to be verified or approved (whenever submitted).
 */
export const expenseSummary = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const { from, to } = rangeFromQuery(req.query);
  const { convert, currency } = await converterFor(req.actingCompanyId || req.user.companyId, req.query.currency);
  const span = to.getTime() - from.getTime();
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - span);
  const [lines, prevLines, queue] = await Promise.all([
    loadCostLines(companyWhere, { from, to }),
    loadCostLines(companyWhere, { from: prevFrom, to: prevTo }),
    prisma.finExpense.findMany({ where: { ...companyWhere, status: { in: ['SUBMITTED', 'VERIFIED'] } }, select: { status: true, amount: true, currency: true, documentKey: true, expenseDate: true } }),
  ]);
  const value = (l) => convert(l.amount, l.currency, l.date) || 0;
  const total = (list) => round2(list.reduce((x, l) => x + value(l), 0));
  const company = (l) => l.source === 'FIN_EXPENSE';

  const groupBy = (list, key) => {
    const m = new Map();
    for (const l of list) m.set(l[key], (m.get(l[key]) || 0) + value(l));
    return m;
  };
  const cur = groupBy(lines, 'group');
  const prev = groupBy(prevLines, 'group');
  const byGroup = [...new Set([...cur.keys(), ...prev.keys()])]
    .map((g) => ({ group: g, label: COST_GROUPS[g] || g, amount: round2(cur.get(g) || 0), previous: round2(prev.get(g) || 0), lines: lines.filter((l) => l.group === g).length }))
    .filter((g) => g.amount > 0 || g.previous > 0)
    .sort((a, b) => b.amount - a.amount);
  const srcCount = new Map();
  for (const l of lines) srcCount.set(l.source, (srcCount.get(l.source) || 0) + 1);
  const bySource = [...groupBy(lines, 'source').entries()].map(([source, amount]) => ({ source, amount: round2(amount), lines: srcCount.get(source) })).sort((a, b) => b.amount - a.amount);

  // Day by day (EAT), or month by month beyond ~2 months, split by category.
  const daily = span <= 62 * 864e5;
  const bucketOf = (d) => (daily ? new Date(new Date(d).getTime() + 3 * 36e5).toISOString().slice(0, 10) : periodOf(d));
  const buckets = [];
  if (daily) {
    for (let t = new Date(from.getTime() + 3 * 36e5); t <= new Date(to.getTime() + 3 * 36e5); t = new Date(t.getTime() + 864e5)) buckets.push(t.toISOString().slice(0, 10));
  } else buckets.push(...monthsBetween(from, to));
  const seriesBy = new Map(buckets.map((b) => [b, { bucket: b, total: 0 }]));
  for (const l of lines) {
    const b = seriesBy.get(bucketOf(l.date));
    if (!b) continue;
    b.total += value(l);
    b[l.group] = (b[l.group] || 0) + value(l);
  }
  const points = [...seriesBy.values()].map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, typeof v === 'number' ? round2(v) : v])));

  // The trucks costing most in the window.
  const truckCost = groupBy(lines.filter((l) => l.vehicleId), 'vehicleId');
  const topIds = [...truckCost.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const vehicles = topIds.length ? await prisma.vehicle.findMany({ where: { id: { in: topIds.map(([id]) => id) } }, select: { id: true, registrationNumber: true } }) : [];
  const regOf = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const topTrucks = topIds.map(([vehicleId, amount]) => ({ vehicleId, vehicle: regOf.get(vehicleId) || '—', amount: round2(amount) }));

  const pendingOf = (st) => queue.filter((e) => e.status === st);
  const queueValue = (list) => round2(list.reduce((x, e) => x + (convert(e.amount, e.currency, e.expenseDate) || 0), 0));
  const totals = {
    total: total(lines),
    operational: total(lines.filter((l) => !company(l))),
    company: total(lines.filter(company)),
    lines: lines.length,
    trucks: truckCost.size,
    awaitingVerification: pendingOf('SUBMITTED').length,
    awaitingVerificationValue: queueValue(pendingOf('SUBMITTED')),
    awaitingApproval: pendingOf('VERIFIED').length,
    awaitingApprovalValue: queueValue(pendingOf('VERIFIED')),
    withoutDocument: queue.filter((e) => !e.documentKey).length,
  };
  const previous = { from: prevFrom, to: prevTo, total: total(prevLines), operational: total(prevLines.filter((l) => !company(l))), company: total(prevLines.filter(company)) };

  res.json({ success: true, data: { currency, from, to, totals, previous, byGroup, bySource, series: { granularity: daily ? 'DAY' : 'MONTH', points }, topTrucks } });
});
