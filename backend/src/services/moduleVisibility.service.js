import prisma from '../config/prisma.js';
import { cached, invalidate } from '../utils/ttlCache.js';

// Retired product modules — kept for route/API guards but never enabled in UI.
export const RETIRED_MODULE_KEYS = [];

export const MODULE_KEYS = ['fleet', 'fuel', 'compliance', 'workshop', 'stores', 'sheq', 'ict', 'governance', 'finance', 'fx', 'hr', 'documents', 'treasury'];

// Stores & Procurement used to be part of Workshop: until a company (or the product
// default) sets it, it follows Workshop, so nobody loses Stores when it became a module.
export const FOLLOWS_MODULE = { stores: 'workshop' };

// Modules a company must opt into: missing settings mean OFF, not on.
// 'hr' is the in-app HR & Payroll module, still being rolled out.
// 'treasury' moves payment execution from Finance to Treasury: on company by company.
export const OPT_IN_MODULE_KEYS = new Set(['hr', 'treasury']);

export const moduleSettingKey = (moduleKey, companyId = null) => companyId
  ? `company.${companyId}.module.${moduleKey}.enabled`
  : `module.${moduleKey}.enabled`;

const CACHE_TTL_MS = 15_000;
const CACHE_PREFIX = 'module-visibility:';

const settingBoolean = (value, fallback = true) => {
  if (value == null) return fallback;
  return String(value).toLowerCase() !== 'false';
};

/**
 * Effective enterprise module subscription for one company.
 * Company values override global product defaults. Missing values default true
 * so existing installations remain backward compatible after upgrading.
 */
export function getModuleVisibility(companyId = null) {
  return cached(`${CACHE_PREFIX}company:${companyId ?? ''}`, CACHE_TTL_MS, () => readModuleVisibility(companyId));
}

async function readModuleVisibility(companyId) {
  const globalKeys = MODULE_KEYS.map((key) => moduleSettingKey(key));
  const companyKeys = companyId ? MODULE_KEYS.map((key) => moduleSettingKey(key, companyId)) : [];
  const rows = await prisma.setting.findMany({
    where: { key: { in: [...globalKeys, ...companyKeys] } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const own = (key) => {
    const companyValue = companyId ? map.get(moduleSettingKey(key, companyId)) : null;
    return companyValue ?? map.get(moduleSettingKey(key)) ?? null;
  };
  const value = {};
  for (const key of MODULE_KEYS.filter((k) => !FOLLOWS_MODULE[k])) {
    const fallback = OPT_IN_MODULE_KEYS.has(key) ? 'false' : 'true';
    value[key] = settingBoolean(own(key) ?? fallback, true);
  }
  for (const [key, parent] of Object.entries(FOLLOWS_MODULE)) {
    const set = own(key);
    value[key] = set == null ? value[parent] : settingBoolean(set, true);
  }
  for (const key of RETIRED_MODULE_KEYS) value[key] = false;
  return value;
}

export function invalidateModuleVisibilityCache() {
  invalidate(CACHE_PREFIX);
}

/**
 * For background jobs: which companies have a module switched on?
 * Returns a predicate over companyId plus `any`, from one settings read.
 */
export function moduleEnabledResolver(moduleKey) {
  return cached(`${CACHE_PREFIX}resolver:${moduleKey}`, CACHE_TTL_MS, () => readEnabledResolver(moduleKey));
}

async function readEnabledResolver(moduleKey) {
  const optIn = OPT_IN_MODULE_KEYS.has(moduleKey);
  const rows = await prisma.setting.findMany({
    where: { OR: [{ key: moduleSettingKey(moduleKey) }, { key: { startsWith: 'company.', endsWith: `.module.${moduleKey}.enabled` } }] },
    select: { key: true, value: true },
  });
  const globalRow = rows.find((r) => r.key === moduleSettingKey(moduleKey));
  const globalOn = settingBoolean(globalRow?.value ?? (optIn ? 'false' : 'true'), true);
  const perCompany = new Map();
  for (const r of rows) {
    const m = r.key.match(/^company\.(.+)\.module\.[^.]+\.enabled$/);
    if (m) perCompany.set(m[1], settingBoolean(r.value, true));
  }
  const isEnabled = (companyId) => (companyId && perCompany.has(companyId) ? perCompany.get(companyId) : globalOn);
  const any = globalOn ? true : [...perCompany.values()].some(Boolean);
  return { isEnabled, any };
}
