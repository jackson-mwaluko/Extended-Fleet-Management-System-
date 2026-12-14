// ICT ↔ Finance phase 2 (/api/ict/finance): subscription renewals as payment requests,
// ICT spend and the ICT budget. Rules live in services/ict/renewals.service.js.
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import prisma from '../config/prisma.js';
import { accessibleCompanyIds, canAccessCompany } from '../utils/companyScope.js';
import { logActivity } from '../utils/activity.js';
import { declineRenewal, getIctBudget, ictSpend, renewalsBoard, requestRenewal, saveIctBudget } from '../services/ict/renewals.service.js';

export const ICT_FINANCE_VIEW = ['SUPER_ADMIN', 'ICT_ADMIN', 'ICT_TECHNICIAN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'GCFO', 'GCEO', 'GENERAL_MANAGER'];
export const ICT_RENEWAL_ACT = ['SUPER_ADMIN', 'ICT_ADMIN'];
export const ICT_BUDGET_EDIT = ['SUPER_ADMIN', 'ICT_ADMIN', 'FINANCE_MANAGER'];

function assertRole(req, roles, what) {
  if (!roles.includes(req.user.role)) throw ApiError.forbidden(`You cannot ${what}`);
}
async function focusCompany(req) {
  const c = req.query.companyId || req.body?.companyId || req.actingCompanyId || req.user.companyId;
  if (!c) throw ApiError.badRequest('Choose the company');
  if (!(await canAccessCompany(req.user, c))) throw ApiError.forbidden('No access to this company');
  return c;
}
async function subscriptionScope(req) {
  if (req.actingCompanyId && req.actingCompanyId !== 'ALL') return { OR: [{ companyId: req.actingCompanyId }, { allCompanies: true }] };
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { OR: [{ companyId: { in: ids.length ? ids : ['__none__'] } }, { allCompanies: true }] };
}
async function loadInScope(req, id) {
  const sub = await prisma.subscription.findUnique({ where: { id: String(id) }, select: { id: true, companyId: true, allCompanies: true } });
  if (!sub || (sub.companyId && !(await canAccessCompany(req.user, sub.companyId)))) throw ApiError.notFound('Subscription not found');
  return sub;
}

// GET /ict/finance/renewals?days=90
export const renewals = asyncHandler(async (req, res) => {
  assertRole(req, ICT_FINANCE_VIEW, 'see ICT renewals');
  const days = Math.min(365, Math.max(7, Number(req.query.days) || 90));
  res.json({ success: true, data: { rows: await renewalsBoard(await subscriptionScope(req), { days }), canAct: ICT_RENEWAL_ACT.includes(req.user.role) } });
});

// POST /ict/finance/subscriptions/:id/request-renewal { amount?, note?, companyId? }
export const requestRenewalHandler = asyncHandler(async (req, res) => {
  assertRole(req, ICT_RENEWAL_ACT, 'request a renewal payment');
  const sub = await loadInScope(req, req.params.id);
  const companyId = sub.companyId || await focusCompany(req);
  const out = await requestRenewal(sub.id, req.user, { companyId, amount: req.body?.amount ?? null, note: req.body?.note || null });
  await logActivity({ userId: req.user.id, action: 'ICT_RENEWAL_REQUEST', entity: 'Subscription', entityId: sub.id, metadata: { request: out.request.number, created: out.created } }).catch(() => null);
  res.status(out.created ? 201 : 200).json({ success: true, data: out });
});

// POST /ict/finance/subscriptions/:id/decline { reason }
export const declineRenewalHandler = asyncHandler(async (req, res) => {
  assertRole(req, ICT_RENEWAL_ACT, 'decline a renewal');
  const sub = await loadInScope(req, req.params.id);
  const updated = await declineRenewal(sub.id, req.user, { reason: req.body?.reason });
  await logActivity({ userId: req.user.id, action: 'ICT_RENEWAL_DECLINED', entity: 'Subscription', entityId: sub.id, metadata: { reason: req.body?.reason || null } }).catch(() => null);
  res.json({ success: true, data: updated });
});

// GET /ict/finance/spend?from&to
export const spend = asyncHandler(async (req, res) => {
  assertRole(req, ICT_FINANCE_VIEW, 'see ICT spend');
  const companyId = await focusCompany(req);
  res.json({ success: true, data: await ictSpend(companyId, { from: req.query.from || null, to: req.query.to || null }) });
});

// GET/PUT /ict/finance/budget
export const getBudgetHandler = asyncHandler(async (req, res) => {
  assertRole(req, ICT_FINANCE_VIEW, 'see the ICT budget');
  const companyId = await focusCompany(req);
  res.json({ success: true, data: { budget: await getIctBudget(companyId), canEdit: ICT_BUDGET_EDIT.includes(req.user.role) } });
});
export const putBudgetHandler = asyncHandler(async (req, res) => {
  assertRole(req, ICT_BUDGET_EDIT, 'set the ICT budget');
  const companyId = await focusCompany(req);
  const value = await saveIctBudget(companyId, req.body || {}, req.user);
  await logActivity({ userId: req.user.id, action: 'ICT_BUDGET', entity: 'Setting', entityId: `ict.budget.${companyId}`, metadata: { monthly: value.monthly } }).catch(() => null);
  res.json({ success: true, data: value });
});
