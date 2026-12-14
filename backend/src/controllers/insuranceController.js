/*
 * Insurance (/insurance). Compliance runs it: anyone who may see compliance
 * may read it, and those who manage compliance may change it. Finance may read
 * it (premiums, instalments, prepaid, claims). Rules: services/insurance/insurance.service.js
 * and, for claims, services/insurance/claims.service.js.
 */
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { canAccessCompany } from '../utils/companyScope.js';
import { fleetScopeWhere, hasFleetPermission } from '../utils/fleetAccess.js';
import { financeScope } from '../services/finance/guards.js';
import { FINANCE_RECORD_ROLES, FINANCE_VIEW_ROLES } from '../services/finance/constants.js';
import * as ins from '../services/insurance/insurance.service.js';
import * as claims from '../services/insurance/claims.service.js';

const isFinance = (u) => FINANCE_VIEW_ROLES.includes(u.role);

async function readScope(req) {
  if (req.user.role === 'SUPER_ADMIN' || isFinance(req.user)) return financeScope(req);
  if (await hasFleetPermission(req.user, 'fleet.compliance.view')) return fleetScopeWhere(req.user, req.actingCompanyId);
  throw ApiError.forbidden('Insurance is for Compliance and Finance');
}

async function canRead(user, companyId) {
  if (user.role === 'SUPER_ADMIN') return true;
  if (isFinance(user) && (await canAccessCompany(user, companyId))) return true;
  return hasFleetPermission(user, 'fleet.compliance.view', companyId);
}

async function assertManage(user, companyId) {
  if (user.role === 'SUPER_ADMIN') return;
  if (!(await hasFleetPermission(user, 'fleet.compliance.manage', companyId))) throw ApiError.forbidden('Only Compliance can change insurance');
}

async function policyCompany(id) {
  const p = await prisma.insurancePolicy.findUnique({ where: { id: String(id) }, select: { companyId: true, deletedAt: true } });
  if (!p || p.deletedAt) throw ApiError.notFound('Policy not found');
  return p.companyId;
}

const writeCompany = (req) => String(req.body?.companyId || req.actingCompanyId || req.user.companyId || '');

export const meta = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { policyTypes: ins.POLICY_TYPES, assetTypes: ins.ASSET_TYPES } });
});

export const summary = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await ins.insuranceSummary(await readScope(req)) });
});

export const providers = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await ins.listProviders(await readScope(req)) });
});

export const createProvider = asyncHandler(async (req, res) => {
  const companyId = writeCompany(req);
  await assertManage(req.user, companyId);
  res.status(201).json({ success: true, data: await ins.saveProvider(companyId, req.body || {}, req.user) });
});

export const updateProvider = asyncHandler(async (req, res) => {
  const row = await prisma.insuranceProvider.findUnique({ where: { id: String(req.params.id) } });
  if (!row) throw ApiError.notFound('Insurer not found');
  await assertManage(req.user, row.companyId);
  res.json({ success: true, data: await ins.saveProvider(row.companyId, req.body || {}, req.user, row.id) });
});

export const policies = asyncHandler(async (req, res) => {
  const q = req.query;
  res.json({ success: true, data: await ins.listPolicies(await readScope(req), { status: q.status || null, q: q.q || null, expiringDays: q.expiring || null, vehicleId: q.vehicleId || null, trailerId: q.trailerId || null }) });
});

export const createPolicy = asyncHandler(async (req, res) => {
  const companyId = writeCompany(req);
  await assertManage(req.user, companyId);
  res.status(201).json({ success: true, data: await ins.createPolicy(companyId, req.body || {}, req.user) });
});

export const policy = asyncHandler(async (req, res) => {
  const companyId = await policyCompany(req.params.id);
  if (!(await canRead(req.user, companyId))) throw ApiError.forbidden('No access to this policy');
  res.json({ success: true, data: await ins.policyDetail(req.params.id, req.user) });
});

/** The policy actions: the user must manage compliance in the policy's company. */
const managed = (fn, status = 200) => asyncHandler(async (req, res) => {
  await assertManage(req.user, await policyCompany(req.params.id));
  res.status(status).json({ success: true, data: await fn(req) });
});

export const updatePolicy = managed((req) => ins.updatePolicy(req.params.id, req.body || {}, req.user));
export const deletePolicy = managed((req) => ins.deleteDraft(req.params.id, req.user));
export const activate = managed((req) => ins.activatePolicy(req.params.id, req.user));
export const cancel = managed((req) => ins.cancelPolicy(req.params.id, req.user, req.body || {}));
export const renew = managed((req) => ins.renewPolicy(req.params.id, req.user), 201);
export const addQuotation = managed((req) => ins.addQuotation(req.params.id, req.body || {}, req.user), 201);
export const addEndorsement = managed((req) => ins.addEndorsement(req.params.id, req.body || {}, req.user), 201);

export const decideQuotation = asyncHandler(async (req, res) => {
  const q = await prisma.insuranceQuotation.findUnique({ where: { id: String(req.params.id) }, select: { companyId: true } });
  if (!q) throw ApiError.notFound('Quotation not found');
  await assertManage(req.user, q.companyId);
  const decision = req.path.endsWith('/accept') ? 'ACCEPTED' : 'DECLINED';
  res.json({ success: true, data: await ins.decideQuotation(req.params.id, decision, req.user) });
});

export const instalmentsDue = asyncHandler(async (req, res) => {
  const days = Math.min(365, Math.max(7, Number(req.query.days) || 60));
  res.json({ success: true, data: await ins.instalmentsDue(await readScope(req), { days, user: req.user }) });
});

export const requestInstalment = asyncHandler(async (req, res) => {
  const i = await prisma.insuranceInstalment.findUnique({ where: { id: String(req.params.id) }, select: { companyId: true } });
  if (!i) throw ApiError.notFound('Instalment not found');
  await assertManage(req.user, i.companyId);
  res.status(201).json({ success: true, data: await ins.requestInstalmentPayment(req.params.id, req.user, req.body || {}) });
});

export const requestEndorsement = asyncHandler(async (req, res) => {
  const e = await prisma.insuranceEndorsement.findUnique({ where: { id: String(req.params.id) }, select: { companyId: true } });
  if (!e) throw ApiError.notFound('Endorsement not found');
  await assertManage(req.user, e.companyId);
  res.status(201).json({ success: true, data: await ins.requestEndorsementPayment(req.params.id, req.user, req.body || {}) });
});

/* ── Claims (services/insurance/claims.service.js) ─────────────────────────
 * Compliance runs a claim; Finance records the money the insurer pays into a
 * bank account, reverses it, and closes a claim with money left unpaid. */
async function claimCompany(id) {
  const c = await prisma.insuranceClaim.findUnique({ where: { id: String(id) }, select: { companyId: true, deletedAt: true } });
  if (!c || c.deletedAt) throw ApiError.notFound('Claim not found');
  return c.companyId;
}

async function assertManageOrFinance(user, companyId) {
  if (user.role === 'SUPER_ADMIN') return;
  if (FINANCE_RECORD_ROLES.includes(user.role) && (await canAccessCompany(user, companyId))) return;
  await assertManage(user, companyId);
}

export const claimMeta = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { claimTypes: claims.CLAIM_TYPES, statuses: claims.CLAIM_STATUSES, docTypes: claims.CLAIM_DOC_TYPES } });
});

export const claimList = asyncHandler(async (req, res) => {
  const q = req.query;
  res.json({ success: true, data: await claims.listClaims(await readScope(req), { status: q.status || null, q: q.q || null, vehicleId: q.vehicleId || null, outstanding: q.outstanding === 'true' }) });
});

export const claimSummary = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await claims.claimsSummary(await readScope(req)) });
});

export const claimCandidates = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await claims.claimCandidates(await readScope(req)) });
});

export const createClaim = asyncHandler(async (req, res) => {
  const companyId = writeCompany(req);
  await assertManage(req.user, companyId);
  res.status(201).json({ success: true, data: await claims.createClaim(companyId, req.body || {}, req.user) });
});

export const claim = asyncHandler(async (req, res) => {
  const companyId = await claimCompany(req.params.id);
  if (!(await canRead(req.user, companyId))) throw ApiError.forbidden('No access to this claim');
  res.json({ success: true, data: await claims.claimDetail(req.params.id) });
});

const claimManaged = (fn, status = 200) => asyncHandler(async (req, res) => {
  await assertManage(req.user, await claimCompany(req.params.id));
  res.status(status).json({ success: true, data: await fn(req) });
});
const claimMoney = (fn) => asyncHandler(async (req, res) => {
  await assertManageOrFinance(req.user, await claimCompany(req.params.id));
  res.json({ success: true, data: await fn(req) });
});

export const updateClaim = claimManaged((req) => claims.updateClaim(req.params.id, req.body || {}, req.user));
export const submitClaim = claimManaged((req) => claims.submitClaim(req.params.id, req.user, req.body || {}));
export const assessClaim = claimManaged((req) => claims.recordAssessment(req.params.id, req.body || {}, req.user));
export const approveClaim = claimManaged((req) => claims.approveClaim(req.params.id, req.body || {}, req.user));
export const rejectClaim = claimManaged((req) => claims.rejectClaim(req.params.id, req.user, req.body || {}));
export const withdrawClaim = claimManaged((req) => claims.withdrawClaim(req.params.id, req.user, req.body || {}));
export const addClaimDocument = claimManaged((req) => claims.addClaimDocument(req.params.id, req.body || {}, req.user), 201);
export const settleClaim = claimMoney((req) => claims.recordSettlement(req.params.id, req.body || {}, req.user));
export const closeClaim = claimMoney((req) => claims.closeClaim(req.params.id, req.user, req.body || {}));

export const reverseSettlement = asyncHandler(async (req, res) => {
  const s = await prisma.insuranceClaimSettlement.findUnique({ where: { id: String(req.params.id) }, select: { companyId: true } });
  if (!s) throw ApiError.notFound('Settlement not found');
  await assertManageOrFinance(req.user, s.companyId);
  res.json({ success: true, data: await claims.reverseSettlement(req.params.id, req.user, req.body || {}) });
});
