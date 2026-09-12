import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { TREASURY_PERMISSIONS, isTreasuryPermission } from '../../config/treasuryPermissions.js';
import { treasuryPermissionsForUser } from '../../utils/treasuryAccess.js';

// GET /treasury/permissions — the catalog (for the admin UI).
export const permissionCatalog = asyncHandler(async (_req, res) =>
  res.json({ success: true, data: TREASURY_PERMISSIONS }));

// GET /treasury/permissions/me — the caller's effective treasury permissions.
export const myPermissions = asyncHandler(async (req, res) => {
  const permissions = await treasuryPermissionsForUser(req.user, req.actingCompanyId || null);
  res.json({ success: true, data: { permissions } });
});

// GET /treasury/grants — list grants (optionally by user/company).
export const listGrants = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.userId) where.userId = req.query.userId;
  if (req.query.companyId) where.companyId = req.query.companyId;
  const grants = await prisma.treasuryAccessGrant.findMany({ where, orderBy: { createdAt: 'desc' } });
  // hydrate user + company labels for the UI
  const userIds = [...new Set(grants.map((g) => g.userId))];
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true, role: true } });
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  res.json({ success: true, data: grants.map((g) => ({ ...g, user: byId[g.userId] || null })) });
});

// POST /treasury/grants — assign a treasury permission to a user.
export const createGrant = asyncHandler(async (req, res) => {
  const { userId, companyId, permission, reason, effectiveTo } = req.body;
  if (!userId || !permission) throw ApiError.badRequest('userId and permission are required');
  if (!isTreasuryPermission(permission)) throw ApiError.badRequest('Unknown treasury permission');
  const grant = await prisma.treasuryAccessGrant.create({
    data: {
      userId, companyId: companyId || null, permission, reason: reason || null,
      grantedById: req.user.id, effectiveTo: effectiveTo ? new Date(effectiveTo) : null,
    },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'TreasuryAccessGrant', entityId: grant.id, metadata: { userId, permission, companyId: companyId || null }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: grant });
});

// DELETE /treasury/grants/:id — revoke (soft: isActive=false, keeps the audit trail).
export const revokeGrant = asyncHandler(async (req, res) => {
  const grant = await prisma.treasuryAccessGrant.update({ where: { id: req.params.id }, data: { isActive: false } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TreasuryAccessGrant', entityId: grant.id, metadata: { revoked: true }, ipAddress: req.ip });
  res.json({ success: true, data: grant });
});

// ── Company configuration ────────────────────────────────────────────────────
export const getConfiguration = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.query.companyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  let cfg = await prisma.treasuryConfiguration.findUnique({ where: { companyId } });
  if (!cfg) cfg = await prisma.treasuryConfiguration.create({ data: { companyId, createdById: req.user.id } });
  res.json({ success: true, data: cfg });
});

export const upsertConfiguration = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  const b = req.body;
  const data = {
    baseCurrency: b.baseCurrency,
    finalApprovalMode: b.finalApprovalMode,
    requireGeneralManager: b.requireGeneralManager,
    requireFinanceManager: b.requireFinanceManager,
    enforceSeparationOfDuties: b.enforceSeparationOfDuties,
    requireVerification: b.requireVerification,
    lowBalanceThreshold: b.lowBalanceThreshold,
    payrollSkipApprovalChain: b.payrollSkipApprovalChain,
    updatedById: req.user.id,
  };
  Object.keys(data).forEach((k) => data[k] === undefined && delete data[k]);
  const cfg = await prisma.treasuryConfiguration.upsert({
    where: { companyId },
    update: data,
    create: { companyId, createdById: req.user.id, ...data },
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TreasuryConfiguration', entityId: cfg.id, metadata: { companyId }, ipAddress: req.ip });
  res.json({ success: true, data: cfg });
});

// ── Approval rules (configurable thresholds; never hard-coded) ───────────────
export const listRules = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.query.companyId;
  const rules = await prisma.treasuryApprovalRule.findMany({ where: companyId ? { companyId } : {}, orderBy: { priority: 'desc' } });
  res.json({ success: true, data: rules });
});

export const createRule = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  const b = req.body;
  const rule = await prisma.treasuryApprovalRule.create({
    data: {
      companyId, name: b.name, priority: b.priority ?? 0,
      minAmount: b.minAmount ?? null, maxAmount: b.maxAmount ?? null,
      categoryId: b.categoryId || null, sourceModule: b.sourceModule || null, departmentId: b.departmentId || null,
      stages: b.stages || ['FINANCE_MANAGER', 'GENERAL_MANAGER', 'FINAL_APPROVAL'],
      finalMode: b.finalMode || 'ANY_ONE', createdById: req.user.id,
    },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'TreasuryApprovalRule', entityId: rule.id, ipAddress: req.ip });
  res.status(201).json({ success: true, data: rule });
});

export const updateRule = asyncHandler(async (req, res) => {
  const rule = await prisma.treasuryApprovalRule.update({ where: { id: req.params.id }, data: req.body });
  res.json({ success: true, data: rule });
});

export const deleteRule = asyncHandler(async (req, res) => {
  await prisma.treasuryApprovalRule.delete({ where: { id: req.params.id } });
  res.json({ success: true });
});
