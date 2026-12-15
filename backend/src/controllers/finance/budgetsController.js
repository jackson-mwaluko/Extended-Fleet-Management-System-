/*
 * Versioned annual budgets: list, prepare, submit, approve, and budget
 * against actual. Finance officers and above prepare; Finance Manager, GCFO
 * and GCEO approve (never their own submission).
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { financeScope, writeCompany } from '../../services/finance/guards.js';
import {
  annualByAccount, budgetVsActual, createBudget, deleteBudget, loadBudget, loadBudgetAccounts, transitionBudget, updateBudget,
} from '../../services/finance/budgets.service.js';
import { applyBuild, cachedBaseline, calculateBudget, cleanDrivers, defaultDrivers, diffAgainst } from '../../services/finance/budgetBuilder.service.js';
import { aiEnabled, previewOperations, proposeChanges } from '../../services/finance/budgetAi.service.js';
import { BUDGET_AI_ACTION, aiPolicyFor, assertAiAllowed } from '../../services/ai/aiSettings.service.js';

async function owned(req) {
  const b = await loadBudget(String(req.params.id));
  if (!(await canAccessCompany(req.user, b.companyId))) throw ApiError.notFound('Budget not found');
  return b;
}
const summary = (b, accounts) => {
  let income = 0; let expense = 0;
  for (const l of b.lines || []) {
    if (accounts.get(l.accountKey) === 'INCOME') income += Number(l.amount); else expense += Number(l.amount);
  }
  const r = (n) => Math.round(n * 100) / 100;
  const { lines, ...rest } = b;
  return { ...rest, income: r(income), expense: r(expense), net: r(income - expense), lineCount: (lines || []).length };
};
const log = (req, action, b, metadata = {}) => logActivity({ userId: req.user.id, action, entity: 'FinBudget', entityId: b.id, metadata: { companyId: b.companyId, fiscalYear: b.fiscalYear, version: b.version, ...metadata }, ipAddress: req.ip });

/** GET /finance/budgets?year= */
export const listBudgets = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const year = req.query.year ? Number(req.query.year) : undefined;
  const [accounts, rows] = await Promise.all([loadBudgetAccounts(companyWhere), prisma.finBudget.findMany({
    where: { ...companyWhere, ...(year ? { fiscalYear: year } : {}) },
    include: { lines: { select: { accountKey: true, amount: true } } },
    orderBy: [{ fiscalYear: 'desc' }, { version: 'desc' }],
    take: 200,
  })]);
  const types = new Map(accounts.map((account) => [account.key, account.type]));
  const userIds = [...new Set(rows.flatMap((b) => [b.ownerId, b.submittedById, b.approvedById]).filter(Boolean))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const name = new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ')]));
  res.json({
    success: true,
    data: {
      accounts,
      budgets: rows.map((b) => ({ ...summary(b, types), ownerName: name.get(b.ownerId) || null, submittedByName: name.get(b.submittedById) || null, approvedByName: name.get(b.approvedById) || null })),
    },
  });
});

/** GET /finance/budgets/:id — the version, its lines, and budget against actual. */
export const getBudget = asyncHandler(async (req, res) => {
  const b = await owned(req);
  const accounts = await loadBudgetAccounts({ companyId: b.companyId });
  const [report, approved] = await Promise.all([
    budgetVsActual(b, { accountList: accounts }),
    b.status === 'APPROVED' ? null : prisma.finBudget.findFirst({ where: { companyId: b.companyId, fiscalYear: b.fiscalYear, status: 'APPROVED' }, include: { lines: true } }),
  ]);
  res.json({
    success: true,
    data: {
      budget: b, report, accounts,
      approved: approved ? { id: approved.id, version: approved.version, name: approved.name, annual: annualByAccount(approved.lines) } : null,
      canApprove: b.status === 'SUBMITTED' && b.submittedById !== req.user.id,
    },
  });
});

/** POST /finance/budgets */
export const postBudget = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const companyId = await writeCompany(req, body.companyId);
  const b = await createBudget({ ...body, companyId }, req.user);
  await log(req, 'BUDGET_CREATE', b, { start: body.start || 'BLANK' });
  res.status(201).json({ success: true, data: b });
});

/** PUT /finance/budgets/:id — a draft's details and lines. */
export const putBudget = asyncHandler(async (req, res) => {
  const b = await owned(req);
  const updated = await updateBudget(b, req.body || {});
  await log(req, 'BUDGET_UPDATE', b, { lines: updated.lines.length });
  res.json({ success: true, data: updated });
});

/** POST /finance/budgets/:id/:action — submit, approve, reject. */
export const transition = (action) => asyncHandler(async (req, res) => {
  const b = await owned(req);
  const updated = await transitionBudget(b, action, req.user, req.body || {});
  await log(req, `BUDGET_${action}`, b, action === 'REJECT' ? { reason: req.body?.reason } : {});
  res.json({ success: true, data: updated });
});

/** DELETE /finance/budgets/:id — a draft only. */
export const removeBudget = asyncHandler(async (req, res) => {
  const b = await owned(req);
  await deleteBudget(b);
  await log(req, 'BUDGET_DELETE', b);
  res.json({ success: true });
});

// ── Budget Builder ─────────────────────────────────────────────────────────

/** The company and year the builder works on: a draft's, or the acting company and a year. */
async function builderScope(req, src) {
  if (src.budgetId) {
    const b = await loadBudget(String(src.budgetId));
    if (!(await canAccessCompany(req.user, b.companyId))) throw ApiError.notFound('Budget not found');
    return { companyId: b.companyId, year: b.fiscalYear, budget: b };
  }
  const year = Number(src.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw ApiError.badRequest('Choose a year');
  return { companyId: await writeCompany(req, src.companyId), year, budget: null };
}

/** GET /finance/budgets/builder/start?year=|budgetId=&refresh=1 — baseline and starting drivers. */
export const builderStart = asyncHandler(async (req, res) => {
  const { companyId, year, budget } = await builderScope(req, req.query);
  const baseline = await cachedBaseline(companyId, year, { refresh: req.query.refresh === '1' });
  const saved = budget?.builderInputs || null;
  res.json({ success: true, data: { baseline, drivers: saved || defaultDrivers(baseline), savedDrivers: !!saved, builtAt: budget?.builtAt || null, aiEnabled: aiEnabled() && (await aiPolicyFor(req, 'finance')).enabled } });
});

/** POST /finance/budgets/builder/calculate — the budget the drivers give, against the draft's lines. */
export const builderCalculate = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const { companyId, year, budget } = await builderScope(req, body);
  const drivers = cleanDrivers(body.drivers);
  const calc = calculateBudget(await cachedBaseline(companyId, year), drivers);
  res.json({ success: true, data: { ...calc, diff: diffAgainst(calc.rows, budget?.lines || []) } });
});

/** POST /finance/budgets/builder/ai/propose — Claude proposes driver changes; FleetOps validates and previews them. */
export const builderAiPropose = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const { companyId, year, budget } = await builderScope(req, body);
  // The Finance AI switch and daily limit cover the Budget Builder too.
  const { model } = await assertAiAllowed(req, 'finance');
  const out = await proposeChanges(await cachedBaseline(companyId, year), body.drivers, body.request, { model });
  await logActivity({
    userId: req.user.id, action: BUDGET_AI_ACTION, entity: 'FinBudget', entityId: budget?.id || null, ipAddress: req.ip,
    metadata: { companyId, fiscalYear: year, request: String(body.request).slice(0, 500), operations: out.results.length, valid: out.results.filter((r) => r.ok).length, model: out.model, usage: out.usage },
  });
  res.json({ success: true, data: out });
});

/** POST /finance/budgets/builder/ai/preview — re-check a chosen subset of proposed operations (no AI call). */
export const builderAiPreview = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const { companyId, year } = await builderScope(req, body);
  if (!Array.isArray(body.operations)) throw ApiError.badRequest('operations must be a list');
  res.json({ success: true, data: previewOperations(await cachedBaseline(companyId, year), cleanDrivers(body.drivers), body.operations) });
});

/** POST /finance/budgets/:id/build — apply chosen accounts to the draft. */
export const builderApply = asyncHandler(async (req, res) => {
  const b = await owned(req);
  const body = req.body || {};
  const out = await applyBuild(b, { drivers: body.drivers, accounts: Array.isArray(body.accounts) ? body.accounts : null, baseUpdatedAt: body.baseUpdatedAt }, req.user);
  await log(req, 'BUDGET_BUILD', b, { accounts: out.applied, lines: out.lines, routes: (body.drivers?.routes || []).filter((r) => r.include).length });
  res.json({ success: true, data: out });
});
