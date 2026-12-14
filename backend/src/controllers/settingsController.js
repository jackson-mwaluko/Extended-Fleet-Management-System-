import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { AI_MODELS, AI_MODULES, MAX_DAILY_LIMIT, MODEL_PRICES, aiUsageThisMonth, cleanAiSettings, envDailyLimit, envModel, readAiSettings, saveAiSettings } from '../services/ai/aiSettings.service.js';
import { aiEnabled } from '../services/finance/budgetAi.service.js';
import { MODULE_KEYS, getModuleVisibility, invalidateModuleVisibilityCache, moduleSettingKey } from '../services/moduleVisibility.service.js';
import {
  getMaintenanceStatus, saveMaintenance, listScopedMaintenance, scopedMaintenanceFor, readScopedForEdit,
  saveScopedMaintenance, MAINTENANCE_MODULE_LABELS,
} from '../services/maintenance.service.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { cachedAuthUser } from '../middleware/auth.js';

export { MODULE_KEYS, getModuleVisibility, moduleSettingKey } from '../services/moduleVisibility.service.js';

const DEFAULTS = {
  'assignment.maxPerUser': '5',
  'treasury.emergencyApprovalLimit': '0',
};

export const EMERGENCY_LIMIT_KEY = 'treasury.emergencyApprovalLimit';
const APP_BRAND_PRIMARY_KEY = 'app.brandPrimary';

/*
 * How often the truck on each dashboard card changes to another truck, in
 * seconds, set by the Super Admin per card. 0 = it does not change by itself
 * (people still use "Another →"). Stored as one JSON setting for the install.
 */
const DASHBOARD_ROTATION_KEY = 'dashboard.rotationSeconds';
export const ROTATION_CARDS = ['fleet', 'compliance', 'sheq', 'cargo'];
export const DEFAULT_ROTATION_SECONDS = 5;

/** Clean a seconds value: 0 (off) or 3–300; anything else is refused. */
export function rotationSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return null;
  if (n === 0) return 0;
  return n >= 3 && n <= 300 ? n : null;
}

export async function getDashboardRotation() {
  const row = await prisma.setting.findUnique({ where: { key: DASHBOARD_ROTATION_KEY }, select: { value: true } }).catch(() => null);
  let stored = {};
  try { stored = row?.value ? JSON.parse(row.value) : {}; } catch { stored = {}; }
  return Object.fromEntries(ROTATION_CARDS.map((card) => {
    const seconds = rotationSeconds(stored[card]);
    return [card, seconds == null ? DEFAULT_ROTATION_SECONDS : seconds];
  }));
}
const APP_BRAND_SECONDARY_KEY = 'app.brandSecondary';
const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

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

// The app-wide default brand — distinct from a Company's own brandPrimary/
// brandSecondary. This is the colour every user sees when no company (or a
// company with no branding of its own) is in focus; a company's own colours
// still take precedence over it while that company is focused. Stored as a
// key/value Setting (not a Company column) because it is genuinely global —
// one value shared by the whole install, not scoped to any tenant.
export async function getAppBrand() {
  const [primary, secondary] = await Promise.all([
    getSetting(APP_BRAND_PRIMARY_KEY),
    getSetting(APP_BRAND_SECONDARY_KEY),
  ]);
  return { primary: primary || null, secondary: secondary || null };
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
  const [maxPerUser, emergencyApprovalLimit, modules, company, appBrand] = await Promise.all([
    getMaxAssignments(),
    getEmergencyApprovalLimit(),
    getModuleVisibility(companyId),
    companyId ? assertCompany(companyId) : Promise.resolve(null),
    // Not scoped by companyId — the app brand is the same for every viewer.
    getAppBrand(),
  ]);
  res.json({
    success: true,
    data: {
      assignment: { maxPerUser },
      treasury: { emergencyApprovalLimit },
      modules,
      moduleScope: company ? { type: 'COMPANY', company } : { type: 'GLOBAL', company: null },
      appBrand,
      dashboardRotation: await getDashboardRotation(),
    },
  });
});

// GET /api/settings/dashboard-rotation — any signed-in user: every dashboard needs it.
export const dashboardRotation = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await getDashboardRotation() });
});

// PATCH /api/settings/dashboard-rotation — super admin only. { fleet, compliance, sheq, cargo } in seconds.
export const updateDashboardRotation = asyncHandler(async (req, res) => {
  const current = await getDashboardRotation();
  const next = { ...current };
  for (const card of ROTATION_CARDS) {
    if (req.body?.[card] === undefined) continue;
    const seconds = rotationSeconds(req.body[card]);
    if (seconds == null) throw ApiError.badRequest(`${card}: use 0 (don't change by itself) or 3 to 300 seconds`);
    next[card] = seconds;
  }
  const value = JSON.stringify(next);
  await prisma.setting.upsert({ where: { key: DASHBOARD_ROTATION_KEY }, update: { value }, create: { key: DASHBOARD_ROTATION_KEY, value } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: DASHBOARD_ROTATION_KEY, metadata: next });
  res.json({ success: true, data: next });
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
  // A key the client does not send keeps its current value, so an older
  // client that predates a newly added module never switches it off.
  const current = await getModuleVisibility(companyId);
  const modules = {};
  for (const key of MODULE_KEYS) {
    const value = req.body[key] ?? current[key];
    if (typeof value !== 'boolean') throw ApiError.badRequest(`${key} must be a boolean value`);
    modules[key] = value;
  }

  // Write only the keys this request sent. Writing back every key from the
  // value read above let two admins toggling different modules at once undo
  // each other's change.
  const sent = MODULE_KEYS.filter((key) => req.body[key] !== undefined);
  await prisma.$transaction(sent.map((key) => {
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

// PATCH /api/settings/app-brand — super admin only. Everyone else can only
// read the effective colour (via GET /settings); a company's own branding
// (Company.brandPrimary/brandSecondary, managed separately per company) still
// wins over this while that company is focused.
export const updateAppBrand = asyncHandler(async (req, res) => {
  const { primary = null, secondary = null } = req.body;
  for (const [label, value] of [['primary', primary], ['secondary', secondary]]) {
    if (value !== null && value !== undefined && value !== '' && !HEX_COLOR.test(value)) {
      throw ApiError.badRequest(`${label} must be a hex colour like #6366f1, or empty/null to clear it`);
    }
  }
  await prisma.$transaction([
    prisma.setting.upsert({ where: { key: APP_BRAND_PRIMARY_KEY }, update: { value: primary || '' }, create: { key: APP_BRAND_PRIMARY_KEY, value: primary || '' } }),
    prisma.setting.upsert({ where: { key: APP_BRAND_SECONDARY_KEY }, update: { value: secondary || '' }, create: { key: APP_BRAND_SECONDARY_KEY, value: secondary || '' } }),
  ]);
  const appBrand = { primary: primary || null, secondary: secondary || null };
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: 'app.brand', metadata: appBrand });
  res.json({ success: true, data: { appBrand } });
});

// GET /api/public/system-status — no auth, so the login page can show it too.
export const systemStatus = asyncHandler(async (req, res) => {
  const maintenance = await getMaintenanceStatus();
  // Signed in: add the module / company maintenance that applies to this person.
  let scoped = [];
  let companyDown = null;
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try {
      const payload = verifyAccessToken(header.slice(7));
      // Polled every minute by every open screen: the same cached identity the API uses, not a fresh query.
      const user = await cachedAuthUser(payload.sub);
      if (user) {
        const acting = req.get('X-Acting-Company');
        const companyIds = [user.companyId, acting && acting !== 'ALL' ? acting : null].filter(Boolean);
        // Super Admin sees every window (for the banner); others only their company's.
        scoped = user.role === 'SUPER_ADMIN'
          ? (await listScopedMaintenance()).filter((entry) => entry.live)
          : await scopedMaintenanceFor(companyIds);
        if (user.role !== 'SUPER_ADMIN') companyDown = scoped.find((entry) => entry.active && !entry.module) || null;
      }
    } catch { /* signed out or expired: system status only */ }
  }
  const view = (entry) => ({
    id: entry.id, companyId: entry.companyId, module: entry.module, moduleLabel: entry.moduleLabel,
    active: entry.active, upcoming: entry.upcoming, message: entry.message, customMessage: entry.customMessage,
    startsAt: entry.startsAt, endsAt: entry.endsAt,
  });
  // A whole-company window shows the same full maintenance screen as the system switch.
  const merged = !maintenance.active && companyDown
    ? { ...maintenance, active: true, upcoming: false, message: companyDown.message, customMessage: companyDown.customMessage, endsAt: companyDown.endsAt, scope: 'company' }
    : maintenance;
  res.json({ success: true, data: { maintenance: { ...merged, scoped: scoped.map(view) } } });
});

// GET /api/settings/maintenance/scoped — super admin: module / company windows, for editing.
export const getScopedMaintenance = asyncHandler(async (_req, res) => {
  const entries = await readScopedForEdit();
  const companies = await prisma.company.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const described = await listScopedMaintenance();
  const statusById = new Map(described.map((entry) => [entry.id, entry]));
  res.json({
    success: true,
    data: {
      entries: entries.map((entry) => ({ ...entry, active: !!statusById.get(entry.id)?.active, upcoming: !!statusById.get(entry.id)?.upcoming })),
      companies,
      modules: Object.entries(MAINTENANCE_MODULE_LABELS).map(([key, label]) => ({ key, label })),
    },
  });
});

// PUT /api/settings/maintenance/scoped — super admin: { entries: [...] } replaces the list.
export const updateScopedMaintenance = asyncHandler(async (req, res) => {
  const input = Array.isArray(req.body?.entries) ? req.body.entries : null;
  if (!input) throw ApiError.badRequest('entries must be a list');
  if (input.length > 100) throw ApiError.badRequest('Keep it under 100 maintenance windows');
  const companyIds = new Set((await prisma.company.findMany({ select: { id: true } })).map((c) => c.id));
  const toDate = (value, label) => {
    if (value == null || value === '') return null;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) throw ApiError.badRequest(`${label} is not a valid date and time`);
    return d;
  };
  const entries = input.map((raw, i) => {
    const n = i + 1;
    const module = raw.module || null;
    const companyId = raw.companyId || null;
    if (module && !MAINTENANCE_MODULE_LABELS[module]) throw ApiError.badRequest(`Window ${n}: unknown module "${module}"`);
    if (companyId && !companyIds.has(companyId)) throw ApiError.badRequest(`Window ${n}: that company no longer exists`);
    if (!module && !companyId) throw ApiError.badRequest(`Window ${n}: pick a module or a company — for everything, use System maintenance above`);
    const message = String(raw.message || '').trim();
    if (message.length > 500) throw ApiError.badRequest(`Window ${n}: keep the message under 500 characters`);
    const startsAt = toDate(raw.startsAt, `Window ${n} start`);
    const endsAt = toDate(raw.endsAt, `Window ${n} end`);
    if (startsAt && endsAt && endsAt <= startsAt) throw ApiError.badRequest(`Window ${n}: the end must be after the start`);
    if (!raw.enabled && !startsAt) throw ApiError.badRequest(`Window ${n}: switch it on now, or give it a start time`);
    return { id: String(raw.id || `mw_${Date.now().toString(36)}_${i}`), companyId, module, enabled: !!raw.enabled, message, startsAt, endsAt };
  });
  await saveScopedMaintenance(entries);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: 'maintenance.scoped', metadata: { entries } });
  return getScopedMaintenance(req, res);
});

// PATCH /api/settings/maintenance — super admin only.
// { enabled, message?, startsAt?, endsAt? } — enabled switches it on now;
// startsAt/endsAt schedule a window that switches on and off by itself.
export const updateMaintenance = asyncHandler(async (req, res) => {
  const { enabled = false, message = '' } = req.body;
  if (typeof enabled !== 'boolean') throw ApiError.badRequest('enabled must be true or false');
  const text = String(message || '').trim();
  if (text.length > 500) throw ApiError.badRequest('Keep the maintenance message under 500 characters');
  const toDate = (value, label) => {
    if (value == null || value === '') return null;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) throw ApiError.badRequest(`${label} is not a valid date and time`);
    return d;
  };
  const startsAt = toDate(req.body.startsAt, 'Start time');
  const endsAt = toDate(req.body.endsAt, 'End time');
  if (startsAt && endsAt && endsAt <= startsAt) throw ApiError.badRequest('End time must be after the start time');
  if (!startsAt && endsAt && !enabled) throw ApiError.badRequest('Set a start time for the scheduled maintenance');
  if (startsAt && endsAt && endsAt <= new Date() && !enabled) throw ApiError.badRequest('That maintenance window has already ended');

  const maintenance = await saveMaintenance({ enabled, message: text, startsAt, endsAt });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: 'maintenance', metadata: { enabled, message: text, startsAt, endsAt } });
  res.json({ success: true, data: { maintenance } });
});

// ── QR codes and the mobile app download ──
// One setting (JSON): the colours of the truck / trailer QR labels and of the
// app-download QR, and where "Get the mobile app" shows (the sidebar card, and
// for which roles — empty = everyone). Empty colours = the app colour.
const QR_APP_KEY = 'app.qrAndDownload';
export const QR_APP_DEFAULTS = { fleetQr: { primary: null, secondary: null }, appQr: { primary: null, secondary: null }, appDownload: { sidebar: true, roles: [] } };

/** The stored setting merged over the defaults. Exported for the tests. */
export function mergeQrApp(stored) {
  const s = stored && typeof stored === 'object' ? stored : {};
  const colours = (c) => ({ primary: HEX_COLOR.test(c?.primary || '') ? c.primary : null, secondary: HEX_COLOR.test(c?.secondary || '') ? c.secondary : null });
  return {
    fleetQr: colours(s.fleetQr),
    appQr: colours(s.appQr),
    appDownload: {
      sidebar: s.appDownload?.sidebar !== false,
      roles: Array.isArray(s.appDownload?.roles) ? s.appDownload.roles.filter((r) => typeof r === 'string' && /^[A-Z_]+$/.test(r)) : [],
    },
  };
}

export async function getQrAndAppSettings() {
  const raw = await getSetting(QR_APP_KEY);
  try { return mergeQrApp(raw ? JSON.parse(raw) : null); } catch { return mergeQrApp(null); }
}

// GET /api/settings/qr-and-app — any signed-in user (the pages use it to draw).
export const qrAndApp = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await getQrAndAppSettings() });
});

// PATCH /api/settings/qr-and-app — Super Admin. Any part may be sent on its own.
export const updateQrAndApp = asyncHandler(async (req, res) => {
  const b = req.body || {};
  for (const part of ['fleetQr', 'appQr']) {
    for (const k of ['primary', 'secondary']) {
      const v = b[part]?.[k];
      if (v !== undefined && v !== null && v !== '' && !HEX_COLOR.test(v)) throw ApiError.badRequest(`${part} ${k} must be a hex colour like #6366f1, or empty for the app colour`);
    }
  }
  // Lock the setting row across read-merge-write so two admins saving
  // different parts at once don't overwrite each other's part. The row is
  // created first if missing (there is nothing to lock otherwise).
  await prisma.setting.upsert({ where: { key: QR_APP_KEY }, update: {}, create: { key: QR_APP_KEY, value: '' } });
  const next = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT key FROM "Setting" WHERE key = ${QR_APP_KEY} FOR UPDATE`;
    const raw = (await tx.setting.findUnique({ where: { key: QR_APP_KEY } }))?.value;
    let current;
    try { current = mergeQrApp(raw ? JSON.parse(raw) : null); } catch { current = mergeQrApp(null); }
    const merged = mergeQrApp({
      fleetQr: { ...current.fleetQr, ...(b.fleetQr || {}) },
      appQr: { ...current.appQr, ...(b.appQr || {}) },
      appDownload: { ...current.appDownload, ...(b.appDownload || {}) },
    });
    await tx.setting.update({ where: { key: QR_APP_KEY }, data: { value: JSON.stringify(merged) } });
    return merged;
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: QR_APP_KEY, metadata: next });
  res.json({ success: true, data: next });
});

// ── AI assistant switches and limits (Super Admin) ───────────────────────────

async function aiSettingsPayload() {
  const [settings, companies, usage] = await Promise.all([
    readAiSettings(),
    prisma.company.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    aiUsageThisMonth(),
  ]);
  return {
    settings,
    keySet: aiEnabled(),
    defaultLimit: envDailyLimit(),
    defaultModel: envModel(),
    models: AI_MODELS.map((m) => ({ ...m, price: MODEL_PRICES[m.id] })),
    maxLimit: MAX_DAILY_LIMIT,
    modules: AI_MODULES,
    companies,
    usage,
  };
}

// GET /api/settings/ai — Super Admin: the switches, limits, companies and this month's use.
export const getAiSettings = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await aiSettingsPayload() });
});

// PUT /api/settings/ai — Super Admin: { settings } replaces the AI switches and limits.
export const updateAiSettings = asyncHandler(async (req, res) => {
  const companies = await prisma.company.findMany({ select: { id: true, name: true } });
  const value = cleanAiSettings(req.body?.settings, new Map(companies.map((c) => [c.id, c.name])));
  await saveAiSettings(value);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: 'ai.settings', ipAddress: req.ip, metadata: { settings: value } });
  res.json({ success: true, data: await aiSettingsPayload() });
});
