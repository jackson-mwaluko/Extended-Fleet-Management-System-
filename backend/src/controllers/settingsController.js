import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { MODULE_KEYS, getModuleVisibility, invalidateModuleVisibilityCache, moduleSettingKey } from '../services/moduleVisibility.service.js';

export { MODULE_KEYS, getModuleVisibility, moduleSettingKey } from '../services/moduleVisibility.service.js';

const DEFAULTS = {
  'assignment.maxPerUser': '5',
  'treasury.emergencyApprovalLimit': '0',
};

export const EMERGENCY_LIMIT_KEY = 'treasury.emergencyApprovalLimit';

// Read a scalar setting safely and fall back to the controller defaults.
// V31 referenced getSetting() below but the helper was accidentally omitted,
// which caused GET /api/settings to throw a ReferenceError and return HTTP 500.
export async function getSetting(key) {
  const row = await prisma.setting.findUnique({ where: { key }, select: { value: true } });
  return row?.value ?? DEFAULTS[key] ?? null;
}
export async function getMaxAssignments() {
  const v = Number(await getSetting('assignment.maxPerUser'));
  return Number.isFinite(v) && v > 0 ? v : 5;
}

export async function getEmergencyApprovalLimit() {
  const v = Number(await getSetting(EMERGENCY_LIMIT_KEY));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function requestedCompanyId(req) {
  const explicit = req.query?.companyId ?? req.body?.companyId;
  if (explicit === 'GLOBAL' || explicit === '') return null;
  if (explicit) return explicit;
  const focused = req.get?.('X-Acting-Company');
  if (focused && focused !== 'ALL') return focused;
  // Ordinary single-company users should receive their tenant subscription even
  // if a client did not send the focus header. Super Admin at ALL sees defaults.
  if (req.user?.role !== 'SUPER_ADMIN') return req.user?.companyId || null;
  return null;
}

async function assertCompany(companyId) {
  if (!companyId) return null;
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, shortName: true, code: true } });
  if (!company) throw ApiError.badRequest('Selected company does not exist');
  return company;
}

// GET /api/settings — expose the settings the UI needs (any authenticated user)
export const listSettings = asyncHandler(async (req, res) => {
  const companyId = requestedCompanyId(req);
  const [maxPerUser, emergencyApprovalLimit, modules, company] = await Promise.all([
    getMaxAssignments(),
    getEmergencyApprovalLimit(),
    getModuleVisibility(companyId),
    companyId ? assertCompany(companyId) : Promise.resolve(null),
  ]);
  res.json({
    success: true,
    data: {
      assignment: { maxPerUser },
      treasury: { emergencyApprovalLimit },
      modules,
      moduleScope: company ? { type: 'COMPANY', company } : { type: 'GLOBAL', company: null },
    },
  });
});

// PATCH /api/settings/treasury-emergency — super admin only
export const updateEmergencyLimit = asyncHandler(async (req, res) => {
  const limit = Number(req.body.emergencyApprovalLimit);
  if (!Number.isFinite(limit) || limit < 0 || limit > 1_000_000_000) throw ApiError.badRequest('Enter a valid emergency approval limit (0 disables it)');
  const value = String(Math.floor(limit));
  await prisma.setting.upsert({ where: { key: EMERGENCY_LIMIT_KEY }, update: { value }, create: { key: EMERGENCY_LIMIT_KEY, value } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: EMERGENCY_LIMIT_KEY, metadata: { emergencyApprovalLimit: Math.floor(limit) } });
  res.json({ success: true, data: { treasury: { emergencyApprovalLimit: Math.floor(limit) } } });
});

// PATCH /api/settings/assignment — super admin only
export const updateAssignmentSettings = asyncHandler(async (req, res) => {
  const max = Number(req.body.maxPerUser);
  if (!Number.isFinite(max) || max < 1 || max > 999) throw ApiError.badRequest('maxPerUser must be between 1 and 999');
  await prisma.setting.upsert({
    where: { key: 'assignment.maxPerUser' },
    update: { value: String(Math.floor(max)) },
    create: { key: 'assignment.maxPerUser', value: String(Math.floor(max)) },
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: 'assignment.maxPerUser', metadata: { maxPerUser: Math.floor(max) } });
  res.json({ success: true, data: { assignment: { maxPerUser: Math.floor(max) } } });
});

// PATCH /api/settings/module-visibility — super admin only
export const updateModuleVisibility = asyncHandler(async (req, res) => {
  const companyId = requestedCompanyId(req);
  const company = await assertCompany(companyId);
  const modules = {};
  for (const key of MODULE_KEYS) {
    if (typeof req.body[key] !== 'boolean') throw ApiError.badRequest(`${key} must be a boolean value`);
    modules[key] = req.body[key];
  }

  await prisma.$transaction(MODULE_KEYS.map((key) => {
    const settingKey = moduleSettingKey(key, companyId);
    const value = String(modules[key]);
    return prisma.setting.upsert({ where: { key: settingKey }, update: { value }, create: { key: settingKey, value } });
  }));
  invalidateModuleVisibilityCache();

  await logActivity({
    userId: req.user.id,
    action: 'UPDATE',
    entity: 'Setting',
    entityId: companyId ? `module.visibility:${companyId}` : 'module.visibility:global',
    metadata: { companyId, companyName: company?.name || null, modules },
  });
  res.json({ success: true, data: { modules, moduleScope: company ? { type: 'COMPANY', company } : { type: 'GLOBAL', company: null } } });
});
