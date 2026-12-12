import prisma from '../config/prisma.js';

// System maintenance mode. Super Admin can switch it on now, or schedule a
// window (startsAt → endsAt) that switches it on and off by itself. While it
// is active every API call from anyone but Super Admin answers 503, and every
// client shows the maintenance screen; before a scheduled window starts,
// clients show a banner announcing it.
export const MAINTENANCE_KEYS = {
  enabled: 'maintenance.enabled',
  message: 'maintenance.message',
  startsAt: 'maintenance.startsAt',
  endsAt: 'maintenance.endsAt',
};

export const DEFAULT_MAINTENANCE_MESSAGE = 'FleetOps is undergoing scheduled maintenance. Please check back shortly.';

// Read on every authenticated request (auth middleware), so it is cached for
// 30s and concurrent misses share one query. Saving clears it at once here;
// another server instance catches up within the TTL.
const CACHE_TTL_MS = 30_000;
let cache = null;
let rawLoading = null;
let generation = 0; // bumped on save: a read begun before it must not refill the cache

const parseDate = (value) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Derive what clients should show from the stored values. Exported for tests. */
export function describeMaintenance(raw = {}, now = new Date()) {
  const manual = String(raw.enabled).toLowerCase() === 'true';
  const startsAt = parseDate(raw.startsAt);
  const endsAt = parseDate(raw.endsAt);
  const inWindow = !!startsAt && now >= startsAt && (!endsAt || now < endsAt);
  const active = manual || inWindow;
  // A window that has fully passed is no longer worth announcing.
  const windowLive = !!startsAt && (!endsAt || now < endsAt);
  return {
    active,
    manual,
    upcoming: !active && !!startsAt && startsAt > now,
    message: raw.message || DEFAULT_MAINTENANCE_MESSAGE,
    customMessage: raw.message || '',
    startsAt: windowLive ? startsAt.toISOString() : null,
    // For a manual switch-on, endsAt is the "expected back by" time.
    endsAt: (windowLive || manual) && endsAt ? endsAt.toISOString() : null,
  };
}

async function readRaw() {
  const rows = await prisma.setting.findMany({
    where: { key: { in: Object.values(MAINTENANCE_KEYS) } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(Object.entries(MAINTENANCE_KEYS).map(([field, key]) => [field, map.get(key) ?? null]));
}

export async function getMaintenanceStatus(now = new Date()) {
  if (!cache || Date.now() - cache.at > CACHE_TTL_MS) {
    try {
      const gen = generation;
      rawLoading ||= readRaw().finally(() => { rawLoading = null; });
      const raw = await rawLoading;
      if (gen !== generation) return describeMaintenance(raw, now);
      cache = { at: Date.now(), raw };
    } catch {
      // A settings hiccup must never lock everyone out.
      return describeMaintenance({}, now);
    }
  }
  return describeMaintenance(cache.raw, now);
}

export async function saveMaintenance({ enabled, message, startsAt, endsAt }) {
  const values = {
    [MAINTENANCE_KEYS.enabled]: String(!!enabled),
    [MAINTENANCE_KEYS.message]: message || '',
    [MAINTENANCE_KEYS.startsAt]: startsAt ? startsAt.toISOString() : '',
    [MAINTENANCE_KEYS.endsAt]: endsAt ? endsAt.toISOString() : '',
  };
  await prisma.$transaction(Object.entries(values).map(([key, value]) => (
    prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } })
  )));
  generation += 1;
  cache = null;
  rawLoading = null;
  return getMaintenanceStatus();
}

/*
 * Scoped maintenance: one module ("Compliance"), one company, or one module
 * in one company, while everything else keeps working. Stored as one JSON
 * setting: [{ id, companyId|null, module|null, enabled, message, startsAt, endsAt }].
 * companyId null = every company; module null = every module (the whole
 * company is down). At least one of the two is always set — the system-wide
 * switch above covers "everything, everyone".
 */
export const SCOPED_MAINTENANCE_KEY = 'maintenance.scoped';
export const MAINTENANCE_MODULE_LABELS = {
  fleet: 'Fleet & Transport', compliance: 'Compliance', workshop: 'Workshop', sheq: 'SHEQ',
  ict: 'ICT Operations', governance: 'Governance & Audit', finance: 'Finance', fx: 'Exchange Rates',
};
let scopedCache = null;
let scopedLoading = null;

const parseList = (value) => {
  try {
    const list = JSON.parse(value || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
};

/** One stored entry plus whether it is on now / coming up. Exported for tests. */
export function describeScoped(entry = {}, now = new Date()) {
  const base = describeMaintenance({ enabled: entry.enabled, message: entry.message, startsAt: entry.startsAt, endsAt: entry.endsAt }, now);
  const moduleLabel = entry.module ? (MAINTENANCE_MODULE_LABELS[entry.module] || entry.module) : null;
  const defaultMessage = moduleLabel
    ? `${moduleLabel} is undergoing maintenance. The rest of FleetOps is working as normal.`
    : 'FleetOps is undergoing maintenance for your company. Please check back shortly.';
  return {
    ...base,
    id: entry.id,
    companyId: entry.companyId || null,
    module: entry.module || null,
    moduleLabel,
    message: entry.message || defaultMessage,
    // A finished window is history; keep the entry only while it matters.
    live: base.active || base.upcoming,
  };
}

async function readScoped() {
  if (!scopedCache || Date.now() - scopedCache.at > CACHE_TTL_MS) {
    scopedLoading ||= prisma.setting.findUnique({ where: { key: SCOPED_MAINTENANCE_KEY }, select: { value: true } })
      .finally(() => { scopedLoading = null; });
    const gen = generation;
    const row = await scopedLoading;
    const list = parseList(row?.value);
    if (gen !== generation) return list;
    scopedCache = { at: Date.now(), list };
  }
  return scopedCache.list;
}

/** Every stored scoped window, described. Never throws: a hiccup must not lock anyone out. */
export async function listScopedMaintenance(now = new Date()) {
  try {
    return (await readScoped()).map((entry) => describeScoped(entry, now));
  } catch { return []; }
}

const companyMatches = (entry, companyIds) => !entry.companyId || companyIds.includes(entry.companyId);

/** Scoped windows that apply to these companies (active or upcoming). */
export async function scopedMaintenanceFor(companyIds = [], now = new Date()) {
  const ids = [...new Set(companyIds.filter(Boolean))];
  return (await listScopedMaintenance(now)).filter((entry) => entry.live && companyMatches(entry, ids));
}

/** The active window that takes the whole company down, if any. */
export async function activeCompanyMaintenance(companyIds = [], now = new Date()) {
  return (await scopedMaintenanceFor(companyIds, now)).find((entry) => entry.active && !entry.module) || null;
}

/**
 * The active window that closes this request's module(s). With several
 * acceptable modules (shared endpoints), it is closed only when all are.
 */
export async function activeModuleMaintenance(companyIds = [], modules = [], now = new Date()) {
  const wanted = (Array.isArray(modules) ? modules : [modules]).filter(Boolean);
  if (!wanted.length) return null;
  const active = (await scopedMaintenanceFor(companyIds, now)).filter((entry) => entry.active && entry.module);
  const hits = wanted.map((moduleKey) => active.find((entry) => entry.module === moduleKey));
  return hits.every(Boolean) ? hits[0] : null;
}

export async function saveScopedMaintenance(list) {
  const value = JSON.stringify(list.map((entry) => ({
    id: entry.id,
    companyId: entry.companyId || null,
    module: entry.module || null,
    enabled: !!entry.enabled,
    message: entry.message || '',
    startsAt: entry.startsAt ? new Date(entry.startsAt).toISOString() : null,
    endsAt: entry.endsAt ? new Date(entry.endsAt).toISOString() : null,
  })));
  await prisma.setting.upsert({ where: { key: SCOPED_MAINTENANCE_KEY }, update: { value }, create: { key: SCOPED_MAINTENANCE_KEY, value } });
  generation += 1;
  scopedCache = null;
  scopedLoading = null;
  return listScopedMaintenance();
}

/** Stored entries as saved (for editing), dropping windows that have fully passed. */
export async function readScopedForEdit(now = new Date()) {
  return (await readScoped()).filter((entry) => describeScoped(entry, now).live);
}

/** The 503 every client recognises; company-wide windows use the full-screen code. */
export function scopedMaintenanceError(entry) {
  const info = {
    active: true, manual: entry.manual, upcoming: false, message: entry.message, customMessage: entry.customMessage,
    startsAt: entry.startsAt, endsAt: entry.endsAt, scope: entry.module ? 'module' : 'company',
    module: entry.module, moduleLabel: entry.moduleLabel, companyId: entry.companyId,
  };
  // MODULE_MAINTENANCE: the module is closed, the rest of the app is not —
  // clients must not show the full maintenance screen for it.
  return { code: entry.module ? 'MODULE_MAINTENANCE' : 'MAINTENANCE', maintenance: info };
}

/** Companies a request speaks for: the user's own, and the one they act for. */
export function requestCompanyIds(req) {
  const header = req.get?.('X-Acting-Company');
  return [req.user?.companyId, header && header !== 'ALL' ? header : null].filter(Boolean);
}

/**
 * Calls that must keep working while maintenance is on: signing in and out,
 * session restore, and the status check itself.
 */
const OPEN_DURING_MAINTENANCE = /^\/api\/(auth|public)\//;

export function maintenanceBlocks(req) {
  return req.user?.role !== 'SUPER_ADMIN' && !OPEN_DURING_MAINTENANCE.test(req.originalUrl || '');
}
