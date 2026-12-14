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
  annualByAccount, budgetAccounts, budgetVsActual, createBudget, deleteBudget, loadBudget, transitionBudget, updateBudget,
} from '../../services/finance/budgets.service.js';

async function owned(req) {
  const b = await loadBudget(String(req.params.id));
  if (!(await canAccessCompany(req.user, b.companyId))) throw ApiError.notFound('Budget not found');
  return b;
}
const summary = (b) => {
  const accounts = new Map(budgetAccounts().map((a) => [a.key, a.type]));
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
  const rows = await prisma.finBudget.findMany({
    where: { ...companyWhere, ...(year ? { fiscalYear: year } : {}) },
    include: { lines: { select: { accountKey: true, amount: true } } },
    orderBy: [{ fiscalYear: 'desc' }, { version: 'desc' }],
    take: 200,
  });
  const userIds = [...new Set(rows.flatMap((b) => [b.ownerId, b.submittedById, b.approvedById]).filter(Boolean))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const name = new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ')]));
  res.json({
    success: true,
    data: {
      accounts: budgetAccounts(),
      budgets: rows.map((b) => ({ ...summary(b), ownerName: name.get(b.ownerId) || null, submittedByName: name.get(b.submittedById) || null, approvedByName: name.get(b.approvedById) || null })),
    },
  });
});

/** GET /finance/budgets/:id — the version, its lines, and budget against actual. */
export const getBudget = asyncHandler(async (req, res) => {
  const b = await owned(req);
  const [report, approved] = await Promise.all([
    budgetVsActual(b),
    b.status === 'APPROVED' ? null : prisma.finBudget.findFirst({ where: { companyId: b.companyId, fiscalYear: b.fiscalYear, status: 'APPROVED' }, include: { lines: true } }),
  ]);
  res.json({
    success: true,
    data: {
      budget: b, report, accounts: budgetAccounts(),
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
