import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { ROLE_RANK } from '../../middleware/rbac.js';
import { PAYROLL_PERMISSIONS, isPayrollPermission } from '../../config/payrollPermissions.js';
import { payrollPermissionsForUser, payrollScopeWhere, canAccessPayrollCompany } from '../../utils/payrollAccess.js';

const num = (v) => (v == null ? 0 : Number(v));
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj?.[k] !== undefined).map((k) => [k, obj[k]]));
const norm = (v) => (v == null ? null : typeof v === 'object' && typeof v.toFixed === 'function' ? Number(v) : v instanceof Date ? v.toISOString() : v);
/** Field-by-field before/after, for the settings edit log. */
export function diff(before, after, keys) {
  const out = {};
  for (const k of keys) {
    const a = norm(before?.[k]); const b = norm(after?.[k]);
    if (String(a) !== String(b)) out[k] = { from: a, to: b };
  }
  return out;
}
const toDate = (v) => (v == null || v === '' ? null : new Date(v));
const dayBefore = (d) => new Date(new Date(d).getTime() - 86400000);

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

const CONFIG_FIELDS = ['baseCurrency', 'jurisdiction', 'prorationMethod', 'fixedMonthDays', 'approvalMode', 'requireHrReview', 'requireFinanceReview', 'requireGeneralManagerReview', 'enforceSeparationOfDuties', 'sdlEmployeeThreshold', 'insufficientNetRule', 'sdlExempt', 'wcfExempt', 'maxDeductionPercent', 'roundingMode', 'bankFileFormat', 'payslipFooterNote'];

export const upsertConfiguration = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!companyId || !(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const config = await savePayrollConfiguration(companyId, req.body, req.user);
  res.json({ success: true, data: config });
});

export const PAYROLL_APPROVAL_FIELDS = ['approvalMode', 'requireHrReview', 'requireFinanceReview', 'requireGeneralManagerReview', 'enforceSeparationOfDuties'];

export async function savePayrollConfiguration(companyId, input, actor, fields = CONFIG_FIELDS) {
  const data = pick(input, fields);
  if ('approvalMode' in data && !['ANY_ONE', 'GCFO_ONLY', 'GCEO_ONLY', 'GCFO_THEN_GCEO', 'BOTH_REQUIRED'].includes(data.approvalMode)) {
    throw ApiError.badRequest('Choose a valid payroll final approval mode');
  }
  if (PAYROLL_APPROVAL_FIELDS.slice(1).some((key) => key in data && typeof data[key] !== 'boolean')) throw ApiError.badRequest('Payroll review options must be on or off');
  if (data.roundingMode && !['ROUND_2', 'ROUND_0'].includes(data.roundingMode)) throw ApiError.badRequest('roundingMode must be ROUND_2 or ROUND_0');
  if (data.maxDeductionPercent != null && data.maxDeductionPercent !== '' && (num(data.maxDeductionPercent) <= 0 || num(data.maxDeductionPercent) > 100)) throw ApiError.badRequest('The deduction cap must be between 0 and 100 percent');
  if (data.maxDeductionPercent === '') data.maxDeductionPercent = null;
  const before = await prisma.payrollConfiguration.findUnique({ where: { companyId } });
  const config = await prisma.payrollConfiguration.upsert({
    where: { companyId },
    update: { ...data, updatedById: actor.id },
    create: { companyId, ...data, createdById: actor.id },
  });
  await logActivity({ userId: actor.id, action: 'UPDATE', entity: 'PayrollConfiguration', entityId: config.id, metadata: { companyId, changes: diff(before, config, fields) } });
  return config;
}

// ── Generic scoped list/create/update/archive for config resources ──────────
// Statutory rules and tax rules already in effect are never edited in place:
// a change is a new version from a date (supersede), so past payrolls keep the
// rates they were calculated with.
const RATE_FIELDS = {
  payrollStatutoryRule: ['type', 'variant', 'calculationBasis', 'employeeRate', 'employerRate', 'fixedEmployee', 'fixedEmployer', 'minAmount', 'maxAmount', 'threshold', 'effectiveFrom', 'employeeCategory'],
  payrollTaxRule: ['jurisdiction', 'effectiveFrom'],
};
const LOG_FIELDS = {
  payrollStatutoryRule: [...RATE_FIELDS.payrollStatutoryRule, 'ruleName', 'effectiveTo', 'isActive', 'sourceReference', 'isEmployerCost'],
  payrollTaxRule: [...RATE_FIELDS.payrollTaxRule, 'name', 'effectiveTo', 'isActive', 'sourceReference'],
};
const isVersioned = (model) => Boolean(RATE_FIELDS[model]);
const inEffect = (row) => row.effectiveFrom && new Date(row.effectiveFrom) <= new Date();

function coerceDates(data) {
  for (const k of ['effectiveFrom', 'effectiveTo']) if (k in data) data[k] = toDate(data[k]);
  return data;
}

function configResource(model, { entity, defaults = {} } = {}) {
  const delegate = () => prisma[model];
  const versioned = isVersioned(model);
  return {
    list: asyncHandler(async (req, res) => {
      const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
      // Allow global templates (companyId null) to be visible alongside company rows.
      const where = { OR: [scope, { companyId: null }] };
      const data = await delegate().findMany({ where, orderBy: versioned ? [{ effectiveFrom: 'desc' }] : { createdAt: 'desc' }, take: 500, ...(model === 'payrollTaxRule' ? { include: { bands: { orderBy: { sequence: 'asc' } } } } : {}) });
      res.json({ success: true, data });
    }),
    create: asyncHandler(async (req, res) => {
      const companyId = req.body.companyId || req.actingCompanyId;
      if (!companyId) throw ApiError.badRequest('Pick a company');
      if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
      const { id: _i, bands: _b, ...body } = req.body;
      const item = await delegate().create({ data: coerceDates({ ...defaults, ...body, companyId, createdById: req.user.id }) });
      await logActivity({ userId: req.user.id, action: 'CREATE', entity, entityId: item.id, metadata: { companyId, values: versioned ? diff({}, item, LOG_FIELDS[model]) : undefined } });
      res.status(201).json({ success: true, data: item });
    }),
    update: asyncHandler(async (req, res) => {
      const existing = await delegate().findUnique({ where: { id: req.params.id } });
      if (!existing) throw ApiError.notFound(`${entity} not found`);
      if (versioned && !existing.companyId) throw ApiError.badRequest('This is the shared statutory template. Supersede it to make your company\'s own version from a date.');
      if (existing.companyId && !(await canAccessPayrollCompany(req.user, existing.companyId))) throw ApiError.forbidden('Not permitted');
      const { companyId: _c, id: _i, bands: _b, createdById: _cb, ...body } = req.body;
      const data = coerceDates(body);
      if (versioned && inEffect(existing)) {
        const touched = RATE_FIELDS[model].filter((k) => k in data && String(norm(data[k])) !== String(norm(existing[k])));
        if (touched.length) throw ApiError.badRequest(`This rule is already in effect, so ${touched.join(', ')} cannot be changed in place. Supersede it with a new version from a date.`);
      }
      const item = await delegate().update({ where: { id: req.params.id }, data });
      await logActivity({ userId: req.user.id, action: 'UPDATE', entity, entityId: item.id, metadata: { companyId: existing.companyId, changes: versioned ? diff(existing, item, LOG_FIELDS[model]) : undefined } });
      res.json({ success: true, data: item });
    }),
    remove: asyncHandler(async (req, res) => {
      const existing = await delegate().findUnique({ where: { id: req.params.id } });
      if (!existing) throw ApiError.notFound(`${entity} not found`);
      if (versioned && !existing.companyId) throw ApiError.badRequest('The shared statutory template cannot be archived from a company.');
      if (existing.companyId && !(await canAccessPayrollCompany(req.user, existing.companyId))) throw ApiError.forbidden('Not permitted');
      if (Object.prototype.hasOwnProperty.call(existing, 'isActive')) await delegate().update({ where: { id: req.params.id }, data: { isActive: false } });
      else await delegate().delete({ where: { id: req.params.id } });
      await logActivity({ userId: req.user.id, action: 'DELETE', entity, entityId: req.params.id, metadata: { companyId: existing.companyId } });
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

const bandRows = (bands) => bands.map((b, i) => ({ sequence: i, lowerBound: num(b.lowerBound).toFixed(2), upperBound: b.upperBound == null || b.upperBound === '' ? null : num(b.upperBound).toFixed(2), rate: num(b.rate).toFixed(4), baseTax: num(b.baseTax).toFixed(2) }));

/** Bands must start at 0, run upwards without gaps, and only the last may be open. */
export function validateBands(bands) {
  if (!Array.isArray(bands) || !bands.length) return 'Add at least one band';
  const rows = bandRows(bands);
  if (Number(rows[0].lowerBound) !== 0) return 'The first band must start at 0';
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const last = i === rows.length - 1;
    if (Number(r.rate) < 0 || Number(r.rate) > 100) return `Band ${i + 1}: the rate must be between 0 and 100`;
    if (!last && r.upperBound == null) return `Band ${i + 1}: only the last band can have no upper limit`;
    if (r.upperBound != null && Number(r.upperBound) <= Number(r.lowerBound)) return `Band ${i + 1}: the upper limit must be above the lower one`;
    if (!last && Number(rows[i + 1].lowerBound) !== Number(r.upperBound)) return `Band ${i + 2} must start where band ${i + 1} ends`;
  }
  return null;
}

export const setTaxBands = asyncHandler(async (req, res) => {
  const rule = await prisma.payrollTaxRule.findUnique({ where: { id: req.params.id }, include: { bands: { orderBy: { sequence: 'asc' } } } });
  if (!rule) throw ApiError.notFound('Tax rule not found');
  if (!rule.companyId) throw ApiError.badRequest('This is the shared PAYE template. Supersede it to make your company\'s own version from a date.');
  if (!(await canAccessPayrollCompany(req.user, rule.companyId))) throw ApiError.forbidden('Not permitted');
  if (inEffect(rule) && rule.bands.length) throw ApiError.badRequest('These bands are already in effect. Supersede the rule with a new version from a date.');
  const bands = req.body.bands || [];
  const problem = validateBands(bands);
  if (problem) throw ApiError.badRequest(problem);
  await prisma.$transaction(async (tx) => {
    await tx.payrollTaxBand.deleteMany({ where: { taxRuleId: rule.id } });
    await tx.payrollTaxBand.createMany({ data: bandRows(bands).map((b) => ({ taxRuleId: rule.id, ...b })) });
  });
  const updated = await prisma.payrollTaxRule.findUnique({ where: { id: rule.id }, include: { bands: { orderBy: { sequence: 'asc' } } } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollTaxRule', entityId: rule.id, metadata: { companyId: rule.companyId, bands: { from: rule.bands.map((b) => [num(b.lowerBound), num(b.rate), num(b.baseTax)]), to: updated.bands.map((b) => [num(b.lowerBound), num(b.rate), num(b.baseTax)]) } } });
  res.json({ success: true, data: updated });
});

/**
 * New version of a rule from a date. A company rule is closed the day before;
 * the shared template stays as it is and the new row becomes the company's
 * own version, which wins from that date.
 */
async function supersede(req, model) {
  const isTax = model === 'payrollTaxRule';
  const existing = await prisma[model].findUnique({ where: { id: req.params.id }, ...(isTax ? { include: { bands: { orderBy: { sequence: 'asc' } } } } : {}) });
  if (!existing) throw ApiError.notFound('Rule not found');
  const companyId = existing.companyId || req.actingCompanyId || req.body.companyId;
  if (!companyId || !(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const from = toDate(req.body.effectiveFrom);
  if (!from || Number.isNaN(from.getTime())) throw ApiError.badRequest('effectiveFrom is required');
  if (from <= new Date(existing.effectiveFrom)) throw ApiError.badRequest('The new version must start after the current one');

  const bands = isTax ? (req.body.bands || existing.bands) : null;
  if (isTax) { const problem = validateBands(bands); if (problem) throw ApiError.badRequest(problem); }

  const { id: _i, companyId: _c, createdAt: _ca, updatedAt: _ua, bands: _b, approvedById: _a, ...carry } = existing;
  const changes = pick(req.body, LOG_FIELDS[model].filter((k) => !['effectiveFrom', 'effectiveTo', 'isActive'].includes(k)));
  const created = await prisma.$transaction(async (tx) => {
    if (existing.companyId) await tx[model].update({ where: { id: existing.id }, data: { effectiveTo: dayBefore(from) } });
    const row = await tx[model].create({ data: { ...carry, ...changes, companyId, effectiveFrom: from, effectiveTo: null, isActive: true, createdById: req.user.id } });
    if (isTax) await tx.payrollTaxBand.createMany({ data: bandRows(bands).map((b) => ({ taxRuleId: row.id, ...b })) });
    return row;
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: isTax ? 'PayrollTaxRule' : 'PayrollStatutoryRule', entityId: created.id, metadata: { companyId, supersedes: existing.id, effectiveFrom: from.toISOString(), changes: diff(existing, { ...existing, ...changes }, LOG_FIELDS[model]) } });
  return prisma[model].findUnique({ where: { id: created.id }, ...(isTax ? { include: { bands: { orderBy: { sequence: 'asc' } } } } : {}) });
}

export const supersedeTaxRule = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await supersede(req, 'payrollTaxRule') }));
export const supersedeStatutoryRule = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await supersede(req, 'payrollStatutoryRule') }));

// GET /payroll/settings-history — who changed which statutory setting, when, from what to what.
export const settingsHistory = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.query.companyId || null;
  if (companyId && !(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const logs = await prisma.activityLog.findMany({
    where: { entity: { in: ['PayrollTaxRule', 'PayrollStatutoryRule', 'PayrollConfiguration'] } },
    orderBy: { createdAt: 'desc' }, take: 300,
    include: { user: { select: { firstName: true, lastName: true } } },
  });
  const visible = companyId ? logs.filter((l) => !l.metadata?.companyId || l.metadata.companyId === companyId) : logs;
  res.json({ success: true, data: visible.map((l) => ({ id: l.id, at: l.createdAt, action: l.action, entity: l.entity, entityId: l.entityId, by: l.user ? `${l.user.firstName || ''} ${l.user.lastName || ''}`.trim() : null, metadata: l.metadata })) });
});
