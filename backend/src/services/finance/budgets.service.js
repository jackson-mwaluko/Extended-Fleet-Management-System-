/*
 * Versioned annual budgets.
 *
 * A budget is one company's plan for one calendar year: a monthly amount per
 * P&L account (revenue and the cost accounts the journal posts to). Each year
 * can have many versions:
 *
 *   DRAFT       being prepared; lines can change
 *   SUBMITTED   waiting for approval; locked
 *   APPROVED    the year's baseline; locked. Approving a version SUPERSEDES the
 *               year's previously approved one. Approver and submitter differ.
 *   SUPERSEDED  an earlier approved version, kept for comparison
 * A rejected submission goes back to DRAFT with the reason.
 *
 * The report sets the plan against the books, account by account:
 *   actual      what the journal shows for the account (same as the P&L)
 *   committed   spend agreed but not yet in the journal: purchase orders not yet
 *               billed (service lines), supplier bills awaiting approval, payment
 *               requests awaiting approval. Approved bills and requests are
 *               already actuals, so nothing is counted twice.
 *   forecast    actual to date, plus the larger of the rest of the year's budget
 *               and what is already committed
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { D, round2 } from './money.js';
import { POSTING_KEYS } from './journal.service.js';
import { classify, loadBooks } from './statements.service.js';
import { converterFor } from './ledger.service.js';
import { postingMap } from '../payments/categories.js';
import { customAccountDetails, customAccountKey } from './glAccounts.service.js';

export const BUDGET_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'SUPERSEDED'];
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const PENDING_BILL = ['SUBMITTED', 'VERIFIED'];
const OPEN_PO = ['ISSUED', 'PARTIALLY_RECEIVED'];
const PENDING_REQUEST = ['SUBMITTED', 'PENDING_FINANCE_MANAGER', 'PENDING_GENERAL_MANAGER', 'PENDING_FINAL_APPROVAL'];
const DEAD_BILL = ['REJECTED', 'CANCELLED'];

/** The accounts a budget can hold: every income and expense posting key. */
export function budgetAccounts(custom = []) {
  return [...POSTING_KEYS.map(([key]) => ({ key, ...classify(key) })), ...custom.map((account) => ({ key: customAccountKey(account.id), ...customAccountDetails(account) }))]
    .filter((a) => a.type === 'INCOME' || a.type === 'EXPENSE')
    .map((a) => ({ key: a.key, label: a.label, type: a.type, group: a.group }));
}
export async function loadBudgetAccounts(companyWhere) {
  const custom = await prisma.finGlAccount.findMany({ where: { ...companyWhere, type: { in: ['INCOME', 'EXPENSE'] } }, select: { id: true, name: true, type: true } });
  return budgetAccounts(custom);
}

const accountIndex = (accounts) => new Map(accounts.map((a) => [a.key, a]));

/** Validate lines: [{ accountKey, month, amount, note }] (pure). Zero lines are dropped. */
export function cleanLines(lines, accountList = budgetAccounts()) {
  if (!Array.isArray(lines)) throw ApiError.badRequest('Lines must be a list');
  const accounts = accountIndex(accountList);
  const seen = new Set();
  const out = [];
  for (const l of lines) {
    const key = String(l?.accountKey || '');
    if (!accounts.has(key)) throw ApiError.badRequest(`${key || 'An account'} cannot be budgeted: choose a revenue or cost account`);
    const month = Number(l.month);
    if (!MONTHS.includes(month)) throw ApiError.badRequest('Month must be 1 to 12');
    const amount = Number(l.amount ?? 0);
    if (!Number.isFinite(amount) || amount < 0) throw ApiError.badRequest(`The amount for ${accounts.get(key).label} must be zero or more`);
    const id = `${key}|${month}`;
    if (seen.has(id)) throw ApiError.badRequest(`${accounts.get(key).label} is listed twice for month ${month}`);
    seen.add(id);
    if (amount === 0 && !l.note) continue;
    out.push({ accountKey: key, month, amount: round2(amount), note: l.note ? String(l.note).slice(0, 300) : null });
  }
  return out;
}

/** Signed P&L amount per account per month of a year from journal lines (pure): income and expense both positive. */
export function actualsByMonth(lines, year, accountList = budgetAccounts()) {
  const accounts = accountIndex(accountList);
  const out = new Map();
  for (const l of lines) {
    const a = accounts.get(l.key);
    if (!a) continue;
    const d = new Date(l.date);
    if (d.getUTCFullYear() !== year) continue;
    const m = d.getUTCMonth() + 1;
    const v = a.type === 'INCOME' ? D(l.cr).minus(D(l.dr)) : D(l.dr).minus(D(l.cr));
    const row = out.get(l.key) || {};
    row[m] = round2(D(row[m] || 0).plus(v));
    out.set(l.key, row);
  }
  return out;
}

/** How far into the year the report counts actuals: 0 for a future year, 12 for a past one. */
export function monthsElapsed(year, now = new Date()) {
  const y = now.getUTCFullYear();
  if (year < y) return 12;
  if (year > y) return 0;
  return now.getUTCMonth() + 1;
}

/**
 * Budget against actual for every account (pure).
 * budgetLines: [{ accountKey, month, amount }]; actuals: Map key → { month: amount };
 * committed: Map key → amount. elapsed: months counted (the current one included).
 */
export function budgetReport(budgetLines, actuals, committed, elapsed, accountList = budgetAccounts()) {
  const accounts = accountIndex(accountList);
  const plan = new Map();
  for (const l of budgetLines) {
    const row = plan.get(l.accountKey) || {};
    row[l.month] = round2(D(row[l.month] || 0).plus(D(l.amount)));
    plan.set(l.accountKey, row);
  }
  const keys = [...new Set([...plan.keys(), ...actuals.keys(), ...committed.keys()])].filter((k) => accounts.has(k));
  const rows = keys.map((key) => {
    const a = accounts.get(key);
    const b = plan.get(key) || {};
    const act = actuals.get(key) || {};
    const months = MONTHS.map((m) => ({ month: m, budget: b[m] || 0, actual: m <= elapsed ? act[m] || 0 : null }));
    const sum = (f) => round2(months.reduce((s, x) => s.plus(D(f(x) || 0)), D(0)));
    const budget = sum((x) => x.budget);
    const budgetToDate = sum((x) => (x.month <= elapsed ? x.budget : 0));
    const actualToDate = sum((x) => x.actual);
    const current = months[elapsed - 1];
    // Budget still to come: later months, plus what is unspent of the current month.
    const rest = round2(D(sum((x) => (x.month > elapsed ? x.budget : 0))).plus(current ? Math.max(0, current.budget - (current.actual || 0)) : 0));
    const commit = round2(committed.get(key) || 0);
    const forecast = round2(D(actualToDate).plus(Math.max(rest, commit)));
    const variance = round2(D(forecast).minus(D(budget)));
    const toDateVariance = round2(D(actualToDate).minus(D(budgetToDate)));
    const favourable = (v) => (v === 0 ? null : a.type === 'INCOME' ? v > 0 : v < 0);
    return {
      key, label: a.label, type: a.type, group: a.group, months,
      budget, budgetToDate, actualToDate, committed: commit, forecast,
      toDateVariance, toDateFavourable: favourable(toDateVariance),
      variance, favourable: favourable(variance),
      usedPct: budget > 0 ? Math.round((actualToDate / budget) * 100) : null,
    };
  });
  const order = { INCOME: 0, EXPENSE: 1 };
  rows.sort((x, y) => order[x.type] - order[y.type] || y.budget - x.budget || x.label.localeCompare(y.label));
  const total = (type) => {
    const r = rows.filter((x) => x.type === type);
    const s = (f) => round2(r.reduce((t, x) => t.plus(D(x[f])), D(0)));
    return { budget: s('budget'), budgetToDate: s('budgetToDate'), actualToDate: s('actualToDate'), committed: s('committed'), forecast: s('forecast') };
  };
  const income = total('INCOME');
  const expense = total('EXPENSE');
  const net = Object.fromEntries(Object.keys(income).filter((k) => k !== 'committed').map((k) => [k, round2(D(income[k]).minus(D(expense[k])))]));
  return { rows, totals: { income, expense, net } };
}

/** Spend agreed but not yet in the journal, by account, in the reporting currency. */
async function commitmentsByAccount(companyId, convert) {
  const where = { companyId };
  const [orders, bills, requests, posting] = await Promise.all([
    prisma.purchaseOrder.findMany({ where: { ...where, status: { in: OPEN_PO } }, select: { number: true, total: true, currency: true, lines: { select: { quantity: true, unitCost: true, postingKey: true } } } }).catch(() => []),
    prisma.finSupplierBill.findMany({ where: { ...where, status: { in: PENDING_BILL } }, select: { amount: true, currency: true, category: true, isInventory: true, stockReceiptNo: true } }),
    prisma.paymentRequest.findMany({ where: { ...where, status: { in: PENDING_REQUEST }, deletedAt: null }, select: { totalAmount: true, currency: true, riskFlags: true } }),
    postingMap(companyId),
  ]);
  const billed = orders.length
    ? await prisma.finSupplierBill.findMany({ where: { ...where, purchaseOrderRef: { in: orders.map((o) => o.number) }, status: { notIn: DEAD_BILL } }, select: { purchaseOrderRef: true, amount: true } })
    : [];
  const billedBy = new Map();
  for (const b of billed) billedBy.set(b.purchaseOrderRef, D(billedBy.get(b.purchaseOrderRef) || 0).plus(D(b.amount)));
  const out = new Map();
  const unconverted = {};
  const add = (key, amount, currency) => {
    if (!key || !(Number(amount) > 0)) return;
    const v = convert(Number(amount), currency);
    if (v == null) { unconverted[currency] = round2(D(unconverted[currency] || 0).plus(D(amount))); return; }
    out.set(key, round2(D(out.get(key) || 0).plus(D(v))));
  };
  for (const o of orders) {
    const total = Number(o.total);
    // Only the part no bill covers yet; stock lines are expensed when issued, not here.
    const open = total > 0 ? Math.max(0, 1 - Number(billedBy.get(o.number) || 0) / total) : 0;
    for (const l of o.lines || []) if (l.postingKey) add(l.postingKey, Number(l.quantity) * Number(l.unitCost) * open, o.currency);
  }
  for (const b of bills) if (!b.isInventory && !b.stockReceiptNo) add(`COST:${b.category}`, b.amount, b.currency);
  for (const r of requests) {
    const code = r.riskFlags?.category || 'GENERAL';
    add((posting[code] || posting.GENERAL || { debit: 'COST:OTHER' }).debit, r.totalAmount, r.currency);
  }
  return { byAccount: out, unconverted };
}

/** The full report for one budget version. */
export async function budgetVsActual(budget, { now = new Date(), accountList } = {}) {
  const year = budget.fiscalYear;
  const { convert, currency } = await converterFor(budget.companyId, budget.currency);
  const elapsed = monthsElapsed(year, now);
  const currentYear = now.getUTCFullYear();
  const cutoff = year === currentYear ? now : new Date(Date.UTC(year + 1, 0, 1) - 1);
  const books = elapsed > 0
    ? await loadBooks({ companyId: budget.companyId }, { to: cutoff, convert })
    : { lines: [], unconverted: {} };
  const accounts = accountList || await loadBudgetAccounts({ companyId: budget.companyId });
  const actuals = actualsByMonth(books.lines, year, accounts);
  // Commitments only matter for the year in progress.
  const commitments = year === currentYear ? await commitmentsByAccount(budget.companyId, convert) : { byAccount: new Map(), unconverted: {} };
  const report = budgetReport(budget.lines || [], actuals, commitments.byAccount, elapsed, accounts);
  return {
    currency, year, elapsed,
    ...report,
    unconverted: { books: books.unconverted || {}, commitments: commitments.unconverted },
  };
}

// ── versions ───────────────────────────────────────────────────────────────

const yearOk = (y) => Number.isInteger(y) && y >= 2000 && y <= 2100;

export async function loadBudget(id) {
  const b = await prisma.finBudget.findUnique({ where: { id }, include: { lines: true } });
  if (!b) throw ApiError.notFound('Budget not found');
  return b;
}

/**
 * New version for a company and year. start: BLANK, COPY (of basedOnId) or
 * ACTUALS (last year's actuals, raised by upliftPct).
 */
export async function createBudget({ companyId, fiscalYear, name, assumptions, ownerId, start = 'BLANK', basedOnId = null, upliftPct = 0 }, user) {
  const year = Number(fiscalYear);
  if (!yearOk(year)) throw ApiError.badRequest('Choose a year');
  let lines = [];
  let copiedInputs = null;
  const accounts = start === 'BLANK' ? budgetAccounts() : await loadBudgetAccounts({ companyId });
  if (start === 'COPY') {
    if (!basedOnId) throw ApiError.badRequest('Choose the version to copy');
    const src = await loadBudget(basedOnId);
    if (src.companyId !== companyId) throw ApiError.notFound('Budget not found');
    lines = src.lines.map((l) => ({ accountKey: l.accountKey, month: l.month, amount: Number(l.amount), note: l.note }));
    copiedInputs = src.builderInputs || null;
  } else if (start === 'ACTUALS') {
    const uplift = Number(upliftPct || 0);
    if (!Number.isFinite(uplift) || uplift < -100 || uplift > 500) throw ApiError.badRequest('The change must be between -100% and 500%');
    const { convert } = await converterFor(companyId);
    const books = await loadBooks({ companyId }, { to: new Date(year - 1, 11, 31, 23, 59, 59, 999), convert });
    const act = actualsByMonth(books.lines, year - 1, accounts);
    for (const [key, months] of act) {
      for (const [m, v] of Object.entries(months)) {
        const amount = round2(Math.max(0, v) * (1 + uplift / 100));
        if (amount > 0) lines.push({ accountKey: key, month: Number(m), amount });
      }
    }
  } else if (start !== 'BLANK') throw ApiError.badRequest('Start from blank, a copy, or last year\'s actuals');
  const { currency } = await converterFor(companyId);
  return prisma.$transaction(async (tx) => {
    const last = await tx.finBudget.findFirst({ where: { companyId, fiscalYear: year }, orderBy: { version: 'desc' }, select: { version: true } });
    const version = (last?.version || 0) + 1;
    const b = await tx.finBudget.create({
      data: {
        companyId, fiscalYear: year, version, currency, name: String(name || '').trim() || `${year} budget v${version}`,
        assumptions: assumptions ? String(assumptions).slice(0, 4000) : null, ownerId: ownerId || user.id,
        basedOnId: start === 'COPY' ? basedOnId : null, createdById: user.id,
        ...(copiedInputs ? { builderInputs: copiedInputs } : {}),
      },
    });
    if (lines.length) await tx.finBudgetLine.createMany({ data: cleanLines(lines, accounts).map((l) => ({ ...l, budgetId: b.id })) });
    return b;
  });
}

/**
 * Change a draft: name, owner, assumptions and (when given) all of its lines.
 * baseUpdatedAt, when sent, is the draft's updatedAt the editor loaded: if
 * someone saved in between, the save is refused instead of overwriting theirs.
 */
export async function updateBudget(budget, { name, assumptions, ownerId, lines, baseUpdatedAt }) {
  if (budget.status !== 'DRAFT') throw ApiError.conflict('Only a draft can be changed: make a new version instead');
  const clean = lines === undefined ? null : cleanLines(lines, await loadBudgetAccounts({ companyId: budget.companyId }));
  const base = baseUpdatedAt ? new Date(baseUpdatedAt) : null;
  if (base && Number.isNaN(base.getTime())) throw ApiError.badRequest('baseUpdatedAt is not a valid date');
  return prisma.$transaction(async (tx) => {
    // updatedAt is always written, so a lines-only save still claims the draft
    // (an update with nothing to set would match no row) and moves its version on.
    const claimed = await tx.finBudget.updateMany({
      where: { id: budget.id, status: 'DRAFT', ...(base ? { updatedAt: base } : {}) },
      data: {
        updatedAt: new Date(),
        ...(name !== undefined ? { name: String(name).trim() || budget.name } : {}),
        ...(assumptions !== undefined ? { assumptions: assumptions ? String(assumptions).slice(0, 4000) : null } : {}),
        ...(ownerId !== undefined ? { ownerId: ownerId || null } : {}),
      },
    });
    if (claimed.count !== 1) {
      const now = await tx.finBudget.findUnique({ where: { id: budget.id }, select: { status: true } });
      if (now?.status === 'DRAFT' && base) throw ApiError.conflict('Someone else saved this draft after you opened it: reload to see their changes');
      throw ApiError.conflict('This budget is no longer a draft');
    }
    if (clean) {
      await tx.finBudgetLine.deleteMany({ where: { budgetId: budget.id } });
      if (clean.length) await tx.finBudgetLine.createMany({ data: clean.map((l) => ({ ...l, budgetId: budget.id })) });
    }
    return tx.finBudget.findUnique({ where: { id: budget.id }, include: { lines: true } });
  });
}

/** Move a version on: SUBMIT, APPROVE or REJECT. */
export async function transitionBudget(budget, action, user, { reason } = {}) {
  const now = new Date();
  if (action === 'SUBMIT') {
    if (budget.status !== 'DRAFT') throw ApiError.conflict('Only a draft can be submitted');
    if (!budget.lines?.length) throw ApiError.badRequest('Add at least one amount before submitting');
    const r = await prisma.finBudget.updateMany({ where: { id: budget.id, status: 'DRAFT' }, data: { status: 'SUBMITTED', submittedAt: now, submittedById: user.id, rejectedAt: null, rejectedById: null, rejectionReason: null } });
    if (r.count !== 1) throw ApiError.conflict('This budget has already moved on');
  } else if (action === 'APPROVE') {
    if (budget.status !== 'SUBMITTED') throw ApiError.conflict('Only a submitted budget can be approved');
    if (budget.submittedById === user.id) throw ApiError.forbidden('Someone other than the person who submitted it must approve it');
    await prisma.$transaction(async (tx) => {
      const r = await tx.finBudget.updateMany({ where: { id: budget.id, status: 'SUBMITTED' }, data: { status: 'APPROVED', approvedAt: now, approvedById: user.id } });
      if (r.count !== 1) throw ApiError.conflict('This budget has already moved on');
      await tx.finBudget.updateMany({ where: { companyId: budget.companyId, fiscalYear: budget.fiscalYear, status: 'APPROVED', id: { not: budget.id } }, data: { status: 'SUPERSEDED', supersededAt: now } });
    });
  } else if (action === 'REJECT') {
    if (budget.status !== 'SUBMITTED') throw ApiError.conflict('Only a submitted budget can be sent back');
    const why = String(reason || '').trim();
    if (!why) throw ApiError.badRequest('Say why it is being sent back');
    const r = await prisma.finBudget.updateMany({ where: { id: budget.id, status: 'SUBMITTED' }, data: { status: 'DRAFT', rejectedAt: now, rejectedById: user.id, rejectionReason: why.slice(0, 1000) } });
    if (r.count !== 1) throw ApiError.conflict('This budget has already moved on');
  } else throw ApiError.badRequest('Unknown action');
  return loadBudget(budget.id);
}

/** Delete a draft that was never approved. */
export async function deleteBudget(budget) {
  if (budget.status !== 'DRAFT') throw ApiError.conflict('Only a draft can be deleted');
  const r = await prisma.finBudget.deleteMany({ where: { id: budget.id, status: 'DRAFT' } });
  if (r.count !== 1) throw ApiError.conflict('This budget is no longer a draft');
}

/** A version's annual total per account (pure), for comparing versions. */
export function annualByAccount(lines = []) {
  const out = {};
  for (const l of lines) out[l.accountKey] = round2(D(out[l.accountKey] || 0).plus(D(l.amount)));
  return out;
}
