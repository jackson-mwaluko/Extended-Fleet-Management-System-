/*
 * E-Office Settings (spec phase 3), per company:
 *
 * - Features: each part of E-Office can be switched off for a company that
 *   does not use it (the backend refuses its routes; menus hide it). The
 *   E-Office module itself stays the company's module switch in Settings.
 * - Escalation rules: when an overdue item is raised, with whom (the person's
 *   managers, the department head, the record's owner, chosen roles), how
 *   often and how many times. Run by escalation.service.js.
 * - The daily action summary: one message a day to each person with
 *   something waiting, at a chosen hour.
 *
 * Stored in Setting under company.<id>.eoffice.settings. Defaults keep the
 * behaviour E-Office had before these settings existed.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { cached, invalidate } from '../../utils/ttlCache.js';
import { canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { ownRole } from './stamps.service.js';

export const FEATURES = {
  correspondence: 'Correspondence',
  notices: 'Memos, circulars and notices',
  meetings: 'Meetings and minutes',
  tasks: 'Tasks and to-do',
  appointments: 'Appointments',
  serviceDesk: 'Service desk',
  resources: 'Room and resource booking',
  knowledge: 'Knowledge centre',
  visitors: 'Visitor management',
  ai: 'AI assistant and drafting',
};
export const ESCALATION_KINDS = {
  TASK: 'Overdue tasks',
  CORRESPONDENCE: 'Overdue correspondence (replies and actions)',
  SERVICE: 'Service requests past their resolution time',
  SIGNING: 'Documents waiting for a signature',
  REVIEW: 'Documents waiting for review',
  APPROVAL: 'Approvals waiting (notices, policies, bookings, service requests)',
};
export const TARGETS = { MANAGER: "The person's managers", DEPARTMENT_HEAD: 'The department head (service requests)', OWNER: 'Who raised it (giver, requester, author)', ROLES: 'Chosen roles' };
export const SETTINGS_ROLES = ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER', 'HR_MANAGER'];

const rule = (enabled, afterHours, to, extra = {}) => ({ enabled, afterHours, to, roles: [], repeatHours: 0, maxTimes: 1, ...extra });
/** Before these settings, correspondence replies went to managers a day late and service requests to the department head when late. */
export const DEFAULT_ESCALATION = {
  TASK: rule(false, 48, ['MANAGER']),
  CORRESPONDENCE: rule(true, 24, ['MANAGER']),
  SERVICE: rule(true, 0, ['DEPARTMENT_HEAD']),
  SIGNING: rule(false, 72, ['OWNER']),
  REVIEW: rule(false, 48, ['OWNER']),
  APPROVAL: rule(false, 72, ['MANAGER']),
};
export const DEFAULTS = {
  features: Object.fromEntries(Object.keys(FEATURES).map((k) => [k, true])),
  escalation: DEFAULT_ESCALATION,
  dailySummary: { enabled: false, hour: 7, email: false },
};

const KEY = (companyId) => `company.${companyId}.eoffice.settings`;
const CACHE = 'eoffice-settings:';

function merge(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    features: { ...DEFAULTS.features, ...(s.features || {}) },
    escalation: Object.fromEntries(Object.keys(ESCALATION_KINDS).map((k) => [k, { ...DEFAULT_ESCALATION[k], ...((s.escalation || {})[k] || {}) }])),
    dailySummary: { ...DEFAULTS.dailySummary, ...(s.dailySummary || {}) },
  };
}

/** A company's settings, defaults filled in (cached briefly). */
export function settingsFor(companyId) {
  if (!companyId) return Promise.resolve(merge(null));
  return cached(`${CACHE}${companyId}`, 30_000, async () => {
    const row = await prisma.setting.findUnique({ where: { key: KEY(companyId) } });
    let parsed = null;
    try { parsed = row ? JSON.parse(row.value) : null; } catch { parsed = null; }
    return merge(parsed);
  });
}

export const requestCompany = (req) => req.actingCompanyId || req.user?.companyId || null;

export async function featureOn(companyId, key) {
  return (await settingsFor(companyId)).features[key] !== false;
}

/** Route guard: the feature must be on for the request's company. */
export const requireOfficeFeature = (key) => async (req, _res, next) => {
  try {
    const companyId = requestCompany(req);
    if (companyId && !(await featureOn(companyId, key))) return next(ApiError.forbidden(`${FEATURES[key]} is switched off for your company in E-Office Settings.`));
    return next();
  } catch (e) { return next(e); }
};

/** The switches for the menus. */
export async function features(req) {
  return (await settingsFor(requestCompany(req))).features;
}

/* ── Editing ──────────────────────────────────────────────────────────── */

const ROLE_RE = /^[A-Z][A-Z_]{1,40}$/;
const int = (v, min, max, where) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw ApiError.badRequest(`${where}: a whole number from ${min} to ${max}.`);
  return n;
};

/** Checks and tidies what the settings page sends (pure). */
export function cleanSettings(body = {}) {
  const out = merge(null);
  for (const [k, v] of Object.entries(body.features || {})) {
    if (!(k in FEATURES)) throw ApiError.badRequest(`Unknown feature "${k}".`);
    out.features[k] = v !== false;
  }
  for (const [k, v] of Object.entries(body.escalation || {})) {
    if (!(k in ESCALATION_KINDS)) throw ApiError.badRequest(`Unknown escalation rule "${k}".`);
    const where = ESCALATION_KINDS[k];
    const to = Array.isArray(v?.to) ? [...new Set(v.to.map(String))] : out.escalation[k].to;
    for (const t of to) if (!(t in TARGETS)) throw ApiError.badRequest(`${where}: unknown recipient "${t}".`);
    if (to.includes('DEPARTMENT_HEAD') && k !== 'SERVICE') throw ApiError.badRequest(`${where}: the department head applies to service requests only.`);
    const roles = Array.isArray(v?.roles) ? [...new Set(v.roles.map(String))] : [];
    for (const r of roles) if (!ROLE_RE.test(r)) throw ApiError.badRequest(`${where}: "${r}" is not a role.`);
    if (to.includes('ROLES') && !roles.length) throw ApiError.badRequest(`${where}: choose at least one role, or untick "Chosen roles".`);
    const enabled = v?.enabled === true;
    if (enabled && !to.length) throw ApiError.badRequest(`${where}: choose who it goes to.`);
    out.escalation[k] = {
      enabled,
      afterHours: int(v?.afterHours ?? out.escalation[k].afterHours, 0, 720, `${where}, after how many hours`),
      to,
      roles: to.includes('ROLES') ? roles : [],
      repeatHours: int(v?.repeatHours ?? 0, 0, 720, `${where}, repeat every`),
      maxTimes: int(v?.maxTimes ?? 1, 1, 10, `${where}, how many times`),
    };
  }
  if (body.dailySummary) {
    out.dailySummary = {
      enabled: body.dailySummary.enabled === true,
      hour: int(body.dailySummary.hour ?? 7, 0, 23, 'Daily summary hour'),
      email: body.dailySummary.email === true,
    };
  }
  return out;
}

export function canEdit(user) { return SETTINGS_ROLES.includes(ownRole(user)); }

export async function getSettings(req) {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.query?.companyId, actingCompanyId: req.actingCompanyId }).catch(() => requestCompany(req));
  if (companyId && !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('Not your company.');
  return {
    companyId, settings: await settingsFor(companyId), canEdit: canEdit(req.user),
    labels: { features: FEATURES, escalation: ESCALATION_KINDS, targets: TARGETS },
  };
}

export async function saveSettings(req, body = {}) {
  if (!canEdit(req.user)) throw ApiError.forbidden('Only the Super Admin, Group CEO, General Manager or HR Manager change E-Office Settings.');
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const before = await settingsFor(companyId);
  const next = cleanSettings({ ...before, ...body, escalation: { ...before.escalation, ...(body.escalation || {}) }, features: { ...before.features, ...(body.features || {}) } });
  await prisma.setting.upsert({ where: { key: KEY(companyId) }, create: { key: KEY(companyId), value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } });
  invalidate(`${CACHE}${companyId}`);
  return { companyId, settings: next, before };
}
