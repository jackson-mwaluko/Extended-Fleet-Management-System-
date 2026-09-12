import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { ROLE_RANK } from '../../middleware/rbac.js';
import { PAYROLL_PERMISSIONS, isPayrollPermission } from '../../config/payrollPermissions.js';
import { payrollPermissionsForUser, payrollScopeWhere, canAccessPayrollCompany } from '../../utils/payrollAccess.js';

const num = (v) => (v == null ? 0 : Number(v));

// Governance: assigning payroll access is an IAM/admin function (NOT payroll data
// access). Admins may administer grants but this confers no payroll data access.
function canAdministerGrants(user) {
  return user.role === 'SUPER_ADMIN' || ROLE_RANK[user.role] >= ROLE_RANK.ICT_ADMIN;
}

// GET /payroll/permissions — catalog
export const permissionCatalog = asyncHandler(async (_req, res) => res.json({ success: true, data: PAYROLL_PERMISSIONS }));

// GET /payroll/permissions/me — caller's effective payroll permissions
export const myPermissions = asyncHandler(async (req, res) => {
  const permissions = await payrollPermissionsForUser(req.user, req.actingCompanyId || null);
  res.json({ success: true, data: { permissions } });
});

// ── Access grants ─────────────────────────────────────────────────────────
export const listGrants = asyncHandler(async (req, res) => {
  if (!canAdministerGrants(req.user)) throw ApiError.forbidden('Only administrators can view payroll access grants');
  const where = {};
  if (req.query.userId) where.userId = req.query.userId;
  if (req.query.companyId) where.companyId = req.query.companyId;
  const grants = await prisma.payrollAccessGrant.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
  res.json({ success: true, data: grants });
});

export const createGrant = asyncHandler(async (req, res) => {
  if (!canAdministerGrants(req.user)) throw ApiError.forbidden('Only administrators can grant payroll access');
  const { userId, companyId = null, permission, reason, effectiveTo } = req.body;
  if (!isPayrollPermission(permission)) throw ApiError.badRequest('Unknown payroll permission');
  const grant = await prisma.payrollAccessGrant.create({
    data: { userId, companyId, permission, reason, grantedById: req.user.id, effectiveTo: effectiveTo ? new Date(effectiveTo) : null },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PayrollAccessGrant', entityId: grant.id, metadata: { userId, permission, companyId } });
  res.status(201).json({ success: true, data: grant });
});

export const revokeGrant = asyncHandler(async (req, res) => {
  if (!canAdministerGrants(req.user)) throw ApiError.forbidden('Only administrators can revoke payroll access');
  const grant = await prisma.payrollAccessGrant.update({ where: { id: req.params.id }, data: { isActive: false } });
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'PayrollAccessGrant', entityId: grant.id });
  res.json({ success: true, message: 'Grant revoked' });
});

// ── Company configuration ───────────────────────────────────────────────────
export const getConfiguration = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.query.companyId;
  if (!companyId || !(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const config = await prisma.payrollConfiguration.findUnique({ where: { companyId } });
  res.json({ success: true, data: config });
});

export const upsertConfiguration = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!companyId || !(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const { companyId: _c, ...data } = req.body;
  const config = await prisma.payrollConfiguration.upsert({
    where: { companyId },
    update: { ...data, updatedById: req.user.id },
    create: { companyId, ...data, createdById: req.user.id },
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollConfiguration', entityId: config.id });
  res.json({ success: true, data: config });
});

// ── Generic scoped list/create/update/archive for config resources ──────────
function configResource(model, { entity, defaults = {} } = {}) {
  const delegate = () => prisma[model];
  return {
    list: asyncHandler(async (req, res) => {
      const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
      // Allow global templates (companyId null) to be visible alongside company rows.
      const where = { OR: [scope, { companyId: null }] };
      const data = await delegate().findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, ...(model === 'payrollTaxRule' ? { include: { bands: { orderBy: { sequence: 'asc' } } } } : {}) });
      res.json({ success: true, data });
    }),
    create: asyncHandler(async (req, res) => {
      const companyId = req.body.companyId || req.actingCompanyId;
      if (companyId && !(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
      const item = await delegate().create({ data: { ...defaults, ...req.body, companyId: companyId || null, createdById: req.user.id } });
      await logActivity({ userId: req.user.id, action: 'CREATE', entity, entityId: item.id });
      res.status(201).json({ success: true, data: item });
    }),
    update: asyncHandler(async (req, res) => {
      const existing = await delegate().findUnique({ where: { id: req.params.id } });
      if (!existing) throw ApiError.notFound(`${entity} not found`);
      if (existing.companyId && !(await canAccessPayrollCompany(req.user, existing.companyId))) throw ApiError.forbidden('Not permitted');
      const { companyId: _c, id: _i, ...data } = req.body;
      const item = await delegate().update({ where: { id: req.params.id }, data });
      await logActivity({ userId: req.user.id, action: 'UPDATE', entity, entityId: item.id });
      res.json({ success: true, data: item });
    }),
    remove: asyncHandler(async (req, res) => {
      const existing = await delegate().findUnique({ where: { id: req.params.id } });
      if (!existing) throw ApiError.notFound(`${entity} not found`);
      if (existing.companyId && !(await canAccessPayrollCompany(req.user, existing.companyId))) throw ApiError.forbidden('Not permitted');
      if (Object.prototype.hasOwnProperty.call(existing, 'isActive')) await delegate().update({ where: { id: req.params.id }, data: { isActive: false } });
      else await delegate().delete({ where: { id: req.params.id } });
      await logActivity({ userId: req.user.id, action: 'DELETE', entity, entityId: req.params.id });
      res.json({ success: true, message: `${entity} archived` });
    }),
  };
}

export const authorities = configResource('payrollStatutoryAuthority', { entity: 'PayrollStatutoryAuthority' });
export const statutoryRules = configResource('payrollStatutoryRule', { entity: 'PayrollStatutoryRule' });
export const components = configResource('payrollComponent', { entity: 'PayrollComponent' });
export const driverRates = configResource('driverRate', { entity: 'DriverRate' });

// Tax rules need band management.
export const taxRules = configResource('payrollTaxRule', { entity: 'PayrollTaxRule' });

export const setTaxBands = asyncHandler(async (req, res) => {
  const rule = await prisma.payrollTaxRule.findUnique({ where: { id: req.params.id } });
  if (!rule) throw ApiError.notFound('Tax rule not found');
  if (rule.companyId && !(await canAccessPayrollCompany(req.user, rule.companyId))) throw ApiError.forbidden('Not permitted');
  const bands = req.body.bands || [];
  await prisma.$transaction(async (tx) => {
    await tx.payrollTaxBand.deleteMany({ where: { taxRuleId: rule.id } });
    await tx.payrollTaxBand.createMany({ data: bands.map((b, i) => ({ taxRuleId: rule.id, sequence: i, lowerBound: num(b.lowerBound).toFixed(2), upperBound: b.upperBound == null ? null : num(b.upperBound).toFixed(2), rate: num(b.rate).toFixed(4), baseTax: num(b.baseTax).toFixed(2) })) });
  });
  const updated = await prisma.payrollTaxRule.findUnique({ where: { id: rule.id }, include: { bands: { orderBy: { sequence: 'asc' } } } });
  res.json({ success: true, data: updated });
});
