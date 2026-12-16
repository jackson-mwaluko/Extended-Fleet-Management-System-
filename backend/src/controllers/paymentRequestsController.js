/*
 * Payment requests: the department's side (/payment-requests) and Finance's
 * queue (/finance/payment-requests). The rules are in
 * services/payments/paymentRequest.service.js.
 */
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { accessibleCompanyIds } from '../utils/companyScope.js';
import { hasFleetPermission } from '../utils/fleetAccess.js';
import { financeScope, writeCompany } from '../services/finance/guards.js';
import { FINANCE_VIEW_ROLES } from '../services/finance/constants.js';
import { POSTING_KEYS } from '../services/finance/journal.service.js';
import { PAYMENT_CATEGORIES, SIDES, postingMap, savePostingMap } from '../services/payments/categories.js';
import { renewalForecast } from '../services/payments/forecast.service.js';
import { cachedFinanceData } from '../middleware/financeReadCache.js';
import {
  addComment, addDocument, cancelPaymentRequest, createPaymentRequest, describeRequests, listRequests, markRenewalStarted,
  queueSummary, recordPayment, requestDetail, resubmitPaymentRequest, reversePayment, schedulePaymentRequest,
} from '../services/payments/paymentRequest.service.js';

const meta = (r) => (r?.riskFlags && typeof r.riskFlags === 'object' ? r.riskFlags : {});

/**
 * Who may open a request: Finance, its requester, anyone on its approval
 * chain or history, Compliance for compliance requests, the Super Admin.
 */
export async function canSeeRequest(user, r) {
  if (user.role === 'SUPER_ADMIN') return true;
  if ([r.requesterId, r.createdById].includes(user.id)) return true;
  const ids = await accessibleCompanyIds(user);
  const inCompany = ids === 'ALL' || ids.includes(r.companyId);
  if (inCompany && FINANCE_VIEW_ROLES.includes(user.role)) return true;
  // Compliance runs renewals and insurance: it follows both kinds of request.
  if (inCompany && ['COMPLIANCE', 'INSURANCE'].includes(meta(r).department) && (await hasFleetPermission(user, 'fleet.compliance.view', r.companyId).catch(() => false))) return true;
  const chain = Array.isArray(meta(r).chain) ? meta(r).chain : [];
  if (chain.some((l) => (l.userIds || []).includes(user.id) || (inCompany && (l.roles || []).includes(user.role)))) return true;
  const acted = await prisma.paymentStatusHistory.count({ where: { requestId: r.id, userId: user.id } });
  return acted > 0;
}

async function visible(req) {
  const r = await prisma.paymentRequest.findUnique({ where: { id: String(req.params.id) } });
  if (!r || r.deletedAt) throw ApiError.notFound('Payment request not found');
  if (!(await canSeeRequest(req.user, r))) throw ApiError.forbidden('You cannot open this payment request');
  return r;
}

/* ── Department side ────────────────────────────────────────────────────── */

/** POST /payment-requests  a general request (not tied to a record). */
export const create = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const companyId = String(b.companyId || req.actingCompanyId || req.user.companyId || '');
  const ids = await accessibleCompanyIds(req.user);
  if (!companyId || (ids !== 'ALL' && !ids.includes(companyId))) throw ApiError.forbidden('Choose one of your companies');
  const row = await createPaymentRequest({
    companyId, category: 'GENERAL', source: { type: 'GENERAL', label: b.sourceLabel || null, department: 'GENERAL' },
    description: b.description, justification: b.justification, amount: b.amount, currency: b.currency, dueDate: b.dueDate,
    payee: b.payee, isEmergency: b.isEmergency === true, documents: Array.isArray(b.documents) ? b.documents : [], actor: req.user,
  });
  res.status(201).json({ success: true, data: (await describeRequests([row], req.user))[0] });
});

/** GET /payment-requests/mine */
export const mine = asyncHandler(async (req, res) => {
  const rows = await listRequests({}, { queue: req.query.queue || 'all', mine: req.user.id });
  res.json({ success: true, data: await describeRequests(rows, req.user) });
});

export const detail = asyncHandler(async (req, res) => {
  await visible(req);
  res.json({ success: true, data: await requestDetail(req.params.id, req.user) });
});

export const comment = asyncHandler(async (req, res) => {
  await visible(req);
  res.status(201).json({ success: true, data: await addComment(req.params.id, req.user, req.body || {}) });
});

export const document = asyncHandler(async (req, res) => {
  await visible(req);
  res.status(201).json({ success: true, data: await addDocument(req.params.id, req.user, req.body || {}) });
});

export const resubmit = asyncHandler(async (req, res) => {
  await visible(req);
  res.json({ success: true, data: await resubmitPaymentRequest(req.params.id, req.user, req.body || {}) });
});

export const cancel = asyncHandler(async (req, res) => {
  await visible(req);
  res.json({ success: true, data: await cancelPaymentRequest(req.params.id, req.user, req.body || {}) });
});

export const renewalStarted = asyncHandler(async (req, res) => {
  const r = await visible(req);
  if (!(await hasFleetPermission(req.user, 'fleet.compliance.manage', r.companyId).catch(() => false)) && req.user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only Compliance can start the renewal');
  res.json({ success: true, data: await markRenewalStarted(req.params.id, req.user, req.body || {}) });
});

/* ── Finance queue ──────────────────────────────────────────────────────── */

/** GET /finance/payment-requests?queue=approval|topay|scheduled|paid|returned|closed|all&department=&q= */
export const queue = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const rows = await listRequests(companyWhere, { queue: String(req.query.queue || 'topay'), department: req.query.department || null, search: req.query.q || null });
  res.json({ success: true, data: await describeRequests(rows, req.user) });
});

export const summary = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await queueSummary(await financeScope(req)) });
});

export const financeDetail = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const r = await prisma.paymentRequest.findFirst({ where: { ...companyWhere, id: String(req.params.id), deletedAt: null } });
  if (!r) throw ApiError.notFound('Payment request not found');
  res.json({ success: true, data: await requestDetail(r.id, req.user) });
});

async function own(req) {
  const companyWhere = await financeScope(req);
  const r = await prisma.paymentRequest.findFirst({ where: { ...companyWhere, id: String(req.params.id), deletedAt: null }, select: { id: true } });
  if (!r) throw ApiError.notFound('Payment request not found');
  return r;
}

export const schedule = asyncHandler(async (req, res) => {
  await own(req);
  res.json({ success: true, data: await schedulePaymentRequest(req.params.id, req.user, req.body || {}) });
});

export const pay = asyncHandler(async (req, res) => {
  await own(req);
  const result = await recordPayment(req.params.id, req.user, req.body || {});
  res.status(201).json({ success: true, data: result });
});

export const reverse = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const ex = await prisma.paymentExecution.findFirst({ where: { ...companyWhere, id: String(req.params.executionId) }, select: { id: true } });
  if (!ex) throw ApiError.notFound('Payment not found');
  res.json({ success: true, data: await reversePayment(ex.id, req.user, req.body || {}) });
});

export const forecast = asyncHandler(async (req, res) => {
  const days = Math.min(365, Math.max(30, Number(req.query.days) || 120));
  const scope = await financeScope(req);
  const data = await cachedFinanceData(req, 'renewal-forecast', { scope, days }, () => renewalForecast(scope, { days }));
  res.json({ success: true, data });
});

/** GET/PUT /finance/payment-posting : which accounts each payment category posts to. */
export const getPosting = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  res.json({ success: true, data: { companyId, categories: PAYMENT_CATEGORIES.filter((c) => !c.transfer).map((c) => ({ ...c, sides: SIDES(c) })), accounts: POSTING_KEYS.filter(([k]) => !k.startsWith('CASH')).map(([key, label]) => ({ key, label })), posting: await postingMap(companyId) } });
});

export const putPosting = asyncHandler(async (req, res) => {
  const companyId = String(req.body?.companyId || req.actingCompanyId || req.user.companyId || '');
  const ids = await accessibleCompanyIds(req.user);
  if (!companyId || (ids !== 'ALL' && !ids.includes(companyId))) throw ApiError.forbidden('Choose one of your companies');
  const posting = await savePostingMap(companyId, req.body?.posting || {}, POSTING_KEYS.map(([k]) => k));
  res.json({ success: true, data: { companyId, posting } });
});
