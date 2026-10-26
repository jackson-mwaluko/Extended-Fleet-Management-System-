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

const CACHE_TTL_MS = 10_000;
let cache = null;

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
      cache = { at: Date.now(), raw: await readRaw() };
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
  cache = null;
  return getMaintenanceStatus();
}

/**
 * Calls that must keep working while maintenance is on: signing in and out,
 * session restore, and the status check itself.
 */
const OPEN_DURING_MAINTENANCE = /^\/api\/(auth|public)\//;

export function maintenanceBlocks(req) {
  return req.user?.role !== 'SUPER_ADMIN' && !OPEN_DURING_MAINTENANCE.test(req.originalUrl || '');
}
