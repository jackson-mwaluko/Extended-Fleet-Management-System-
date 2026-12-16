import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import prisma from '../config/prisma.js';
import {
  DEFAULT_ICT_PURCHASE_CHAIN, LEVEL_ROLES, PAYMENT_DEPARTMENTS, PURCHASE_CATEGORIES, approvalsInbox, approveExpense, chainWithSource, getChain, peopleFor, returnExpense, saveChain, statesFor,
} from '../services/approvals/chain.service.js';
import { approvePaymentRequest, describeRequests, paymentInbox, returnPaymentRequest } from '../services/payments/paymentRequest.service.js';
import { canSeeRequest } from './paymentRequestsController.js';
import { accessibleCompanyIds, canAccessCompany } from '../utils/companyScope.js';
import { approvePurchaseRequisition, purchaseInbox, purchaseStates, returnPurchaseRequisition } from '../services/procurement/procurement.service.js';
import { approveAward, awardInbox, awardStates, returnAward } from '../services/procurement/award.service.js';
import { OPERATIONAL_ROLES, operationalLevels, saveOperationalLevels } from '../services/approvals/operational.service.js';
import { PAYROLL_APPROVAL_FIELDS, savePayrollConfiguration } from './payroll/accessConfigController.js';
import { getHrChains, saveHrChains } from '../services/approvals/hrChains.service.js';
import { releaseInbox } from '../services/treasury/treasury.service.js';
import { releaseInbox as transferInbox } from '../services/treasury/transfers.service.js';

// Who sees every purchase requisition waiting for approval, not only their own turn.
const PURCHASE_OVERSIGHT = ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'WORKSHOP_MANAGER', 'PROCUREMENT_MANAGER'];

// Who sees every payment request waiting for approval, not only their own turn.
const PAYMENT_OVERSIGHT = ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER', 'FINANCE_MANAGER'];
const superAdmin = (req) => { if (req.user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the Super Admin sets approval chains'); };
const companyOf = (req) => String(req.query.companyId || req.body?.companyId || req.actingCompanyId || req.user.companyId || '') || null;

/** GET /approvals/chains?companyId= */
export const getChains = asyncHandler(async (req, res) => {
  superAdmin(req);
  const companyId = companyOf(req);
  if (!companyId) throw ApiError.badRequest('Choose a company');
  const [chain, payment, companies, ...overrides] = await Promise.all([
    getChain(companyId),
    chainWithSource(companyId, { kind: 'payment' }),
    prisma.company.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ...Object.keys(PAYMENT_DEPARTMENTS).map((d) => chainWithSource(companyId, { kind: 'payment', department: d })),
  ]);
  const departments = Object.fromEntries(Object.keys(PAYMENT_DEPARTMENTS).map((d, i) => [d, overrides[i].source === 'department' ? overrides[i].chain : null]));
  const purchase = await chainWithSource(companyId, { kind: 'purchase' });
  const release = await chainWithSource(companyId, { kind: 'release' });
  const catChains = await Promise.all(Object.keys(PURCHASE_CATEGORIES).map((c) => chainWithSource(companyId, { kind: 'purchase', department: c })));
  const purchaseCategories = Object.fromEntries(Object.keys(PURCHASE_CATEGORIES).map((c, i) => [c, catChains[i].source === 'department' ? catChains[i].chain : null]));
  const [payroll, operational, hr] = await Promise.all([
    prisma.payrollConfiguration.findUnique({ where: { companyId }, select: Object.fromEntries(PAYROLL_APPROVAL_FIELDS.map((field) => [field, true])) }),
    Promise.all(Object.keys(OPERATIONAL_ROLES).map(async (kind) => [kind, await operationalLevels(prisma, companyId, kind)])),
    getHrChains(companyId),
  ]);
  res.json({ success: true, data: { companyId, expense: chain, payment: payment.chain, paymentDepartments: departments, departmentLabels: PAYMENT_DEPARTMENTS, purchase: purchase.chain, release: release.chain, purchaseCategories, purchaseCategoryLabels: PURCHASE_CATEGORIES, ictPurchaseDefault: DEFAULT_ICT_PURCHASE_CHAIN, roles: LEVEL_ROLES, payroll, operational: Object.fromEntries(operational), operationalRoles: OPERATIONAL_ROLES, hr, companies } });
});

/**
 * PUT /approvals/chains { companyId, expense?, payment?, paymentDepartments?: { COMPLIANCE: chain|null } }
 * A department set to null follows the payment-request chain again.
 */
export const putChains = asyncHandler(async (req, res) => {
  superAdmin(req);
  const companyId = companyOf(req);
  const b = req.body || {};
  const out = {};
  if (b.payroll !== undefined || b.operational !== undefined || b.hr !== undefined) {
    const company = companyId && await prisma.company.findFirst({ where: { id: companyId, deletedAt: null }, select: { id: true } });
    if (!company) throw ApiError.notFound('Company not found');
  }
  if (b.payroll !== undefined) {
    if (!b.payroll || typeof b.payroll !== 'object' || Array.isArray(b.payroll)) throw ApiError.badRequest('Choose payroll approval options');
    const config = await savePayrollConfiguration(companyId, b.payroll, req.user, PAYROLL_APPROVAL_FIELDS);
    out.payroll = Object.fromEntries(PAYROLL_APPROVAL_FIELDS.map((field) => [field, config[field]]));
  }
  // HR: leave, salary advance, loan, overtime and attendance correction steps.
  if (b.hr !== undefined) out.hr = await saveHrChains(companyId, b.hr, req.user);
  if (b.operational !== undefined) {
    if (!b.operational || typeof b.operational !== 'object' || Array.isArray(b.operational)) throw ApiError.badRequest('Choose a workflow approval chain');
    out.operational = {};
    for (const [kind, levels] of Object.entries(b.operational)) out.operational[kind] = await saveOperationalLevels(prisma, companyId, kind, levels, req.user);
  }
  if (b.expense !== undefined) out.expense = await saveChain(companyId, b.expense, req.user);
  if (b.payment !== undefined) out.payment = await saveChain(companyId, b.payment, req.user, { kind: 'payment' });
  if (b.paymentDepartments && typeof b.paymentDepartments === 'object') {
    out.paymentDepartments = {};
    for (const [d, chain] of Object.entries(b.paymentDepartments)) {
      out.paymentDepartments[d] = await saveChain(companyId, chain, req.user, { kind: 'payment', department: d });
    }
  }
  if (b.purchase !== undefined) out.purchase = await saveChain(companyId, b.purchase, req.user, { kind: 'purchase' });
  // Treasury: who releases a prepared payment (maker-checker).
  if (b.release !== undefined) out.release = await saveChain(companyId, b.release, req.user, { kind: 'release' });
  if (b.purchaseCategories && typeof b.purchaseCategories === 'object') {
    out.purchaseCategories = {};
    for (const [c, chain] of Object.entries(b.purchaseCategories)) {
      out.purchaseCategories[c] = await saveChain(companyId, chain, req.user, { kind: 'purchase', department: c });
    }
  }
  res.json({ success: true, data: out });
});

/** GET /approvals/people?companyId= : who can be named on a level. */
export const people = asyncHandler(async (req, res) => {
  superAdmin(req);
  const companyId = companyOf(req);
  if (!companyId) throw ApiError.badRequest('Choose a company');
  res.json({ success: true, data: await peopleFor(companyId) });
});

/** GET /approvals/inbox?tripId= */
export const inbox = asyncHandler(async (req, res) => {
  const tripId = req.query.tripId || null;
  const companyId = req.query.companyId || null;
  const expenses = await approvalsInbox(req.user, { tripId, companyId });
  if (tripId) return res.json({ success: true, data: expenses });
  // Payment requests from Compliance, Insurance and others wait in the same inbox.
  const payments = await paymentInbox(req.user, { companyId }).catch(() => []);
  const ids = await accessibleCompanyIds(req.user);
  const inScope = (x) => ids === 'ALL' || ids.includes(x.companyId);
  const oversees = PAYMENT_OVERSIGHT.includes(req.user.role);
  const seen = payments.filter((x) => !x.yourTurn && (x.canAct || (oversees && inScope(x)) || x.createdBy?.id === req.user.id || x.approvals.some((ap) => ap.by?.id === req.user.id)));
  // Workshop & Stores purchase requisitions, on the purchase chain.
  // ...and the second approval: the supplier chosen after comparing quotes.
  const purchases = [
    ...(await purchaseInbox(req.user, { companyId }).catch(() => [])),
    ...(await awardInbox(req.user, { companyId }).catch(() => [])),
  ].filter(inScope);
  const overseesPurchases = PURCHASE_OVERSIGHT.includes(req.user.role);
  const seenPurchases = purchases.filter((x) => !x.yourTurn && (x.canAct || overseesPurchases || x.createdBy?.id === req.user.id || x.approvals.some((ap) => ap.by?.id === req.user.id)));
  // Treasury: prepared payments waiting to be released (maker-checker).
  const releases = [
    ...(await releaseInbox(req.user, { companyId }).catch(() => [])),
    ...(await transferInbox(req.user, { companyId }).catch(() => [])),
  ].filter(inScope);
  res.json({ success: true, data: {
    mine: [...expenses.mine, ...payments.filter((x) => x.yourTurn), ...purchases.filter((x) => x.yourTurn), ...releases.filter((x) => x.canAct)],
    others: [...expenses.others, ...seen, ...seenPurchases, ...releases.filter((x) => !x.canAct)],
  } });
});

/** GET /approvals/purchase/:id and its actions. */
async function purchaseInScope(req) {
  const r = await prisma.purchaseRequisition.findUnique({ where: { id: req.params.id } });
  if (!r || !(await canAccessCompany(req.user, r.companyId))) throw ApiError.notFound('Purchase requisition not found');
  return r;
}
export const purchaseChain = asyncHandler(async (req, res) => {
  const r = await purchaseInScope(req);
  res.json({ success: true, data: { id: r.id, number: r.number, status: r.status, ...(await purchaseStates([r], req.user)).get(r.id) } });
});
export const approvePurchase = asyncHandler(async (req, res) => {
  await purchaseInScope(req);
  res.json({ success: true, data: await approvePurchaseRequisition(req.params.id, req.user, { note: req.body?.note || null, ip: req.ip }) });
});
export const returnPurchase = asyncHandler(async (req, res) => {
  await purchaseInScope(req);
  res.json({ success: true, data: await returnPurchaseRequisition(req.params.id, req.user, { reason: req.body?.reason, ip: req.ip }) });
});
export const rejectPurchase = asyncHandler(async (req, res) => {
  await purchaseInScope(req);
  res.json({ success: true, data: await returnPurchaseRequisition(req.params.id, req.user, { reject: true, reason: req.body?.reason, ip: req.ip }) });
});

/** GET /approvals/award/:id and its actions: the supplier recommended after comparing quotes. */
async function awardInScope(req) {
  const r = await prisma.purchaseRfq.findUnique({ where: { id: req.params.id } });
  if (!r || !(await canAccessCompany(req.user, r.companyId))) throw ApiError.notFound('Supplier choice not found');
  return r;
}
export const awardChain = asyncHandler(async (req, res) => {
  const r = await awardInScope(req);
  res.json({ success: true, data: { id: r.id, number: r.number, status: r.status, ...(await awardStates([r], req.user)).get(r.id) } });
});
export const approveAwardStep = asyncHandler(async (req, res) => {
  await awardInScope(req);
  const out = await approveAward(req.params.id, req.user, { note: req.body?.note || null, ip: req.ip });
  res.json({ success: true, data: { id: out.rfq.id, status: out.rfq.status, order: out.order ? { id: out.order.id, number: out.order.number } : null } });
});
export const returnAwardStep = asyncHandler(async (req, res) => {
  await awardInScope(req);
  const out = await returnAward(req.params.id, req.user, { reason: req.body?.reason, ip: req.ip });
  res.json({ success: true, data: { id: out.rfq.id, status: out.rfq.status } });
});
export const rejectAwardStep = asyncHandler(async (req, res) => {
  await awardInScope(req);
  const out = await returnAward(req.params.id, req.user, { reject: true, reason: req.body?.reason, ip: req.ip });
  res.json({ success: true, data: { id: out.rfq.id, status: out.rfq.status } });
});

/** GET /approvals/payment/:id */
export const paymentChain = asyncHandler(async (req, res) => {
  const r = await prisma.paymentRequest.findUnique({ where: { id: req.params.id } });
  if (!r) throw ApiError.notFound('Payment request not found');
  if (!(await canSeeRequest(req.user, r))) throw ApiError.forbidden('You cannot open this payment request');
  res.json({ success: true, data: (await describeRequests([r], req.user))[0] });
});
export const approvePayment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await approvePaymentRequest(req.params.id, req.user, { note: req.body?.note || null, ip: req.ip }) });
});
export const returnPayment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await returnPaymentRequest(req.params.id, req.user, { reason: req.body?.reason, ip: req.ip }) });
});
export const rejectPayment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await returnPaymentRequest(req.params.id, req.user, { reject: true, reason: req.body?.reason, ip: req.ip }) });
});

/** GET /approvals/expense/:id : the chain and its history for one expense. */
export const expenseChain = asyncHandler(async (req, res) => {
  const e = await prisma.tripExpense.findUnique({ where: { id: req.params.id } });
  if (!e) throw ApiError.notFound('Expense not found');
  const st = (await statesFor([e], req.user)).get(e.id);
  res.json({ success: true, data: { id: e.id, status: e.status, ...st } });
});

export const approve = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await approveExpense(req.params.id, req.user, { note: req.body?.note || null, ip: req.ip }) });
});
export const sendBack = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await returnExpense(req.params.id, req.user, { reason: req.body?.reason, ip: req.ip }) });
});
export const reject = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await returnExpense(req.params.id, req.user, { reject: true, reason: req.body?.reason, ip: req.ip }) });
});
