/*
 * Tiny in-process TTL cache.
 *
 * Deliberately not Redis: the goal is to stop the same request re-asking the
 * database for things that change rarely (a user's permission set, the list of
 * active companies, a company's module visibility) on every single API call.
 * Single-process, bounded, and always safe to lose — a miss just costs a query.
 *
 * In-flight de-duplication matters as much as the TTL here: a dashboard fans out
 * dozens of parallel calls that all want the same permission set, and we want
 * one query for all of them, not one each.
 *
 * Dashboards (DASHBOARD_CACHE) also follow the data: a write to a table they
 * are built from marks them out of date (markDashboardsStale, from
 * services/cacheWatch.js), and the next viewer gets the copy at once while one
 * rebuild runs behind them — never more often than every MIN_REBUILD_MS. So
 * their TTL can be long: when nothing changes, nothing is re-read.
 */

import { createHash } from 'node:crypto';

const store = new Map(); // key -> { expires, staleUntil, builtAt, value?, promise?, refreshing?, watch?, dirtyAt? }
const MAX_ENTRIES = 5000;

/*
 * Caching is a pure optimisation, so it is switched off where a stale read would
 * be confusing rather than merely slow:
 *   - under test, so each case sees exactly the data it mocked;
 *   - when DISABLE_QUERY_CACHE is set, as an escape hatch if a stale dashboard
 *     is ever suspected in production.
 */
const DISABLED = ((process.env.NODE_ENV === 'test' || process.env.VITEST === 'true') && process.env.FORCE_QUERY_CACHE !== 'true')
  || String(process.env.DISABLE_QUERY_CACHE || '').toLowerCase() === 'true';

/* A dashboard marked out of date is rebuilt at most this often while writes keep coming. */
export const MIN_REBUILD_MS = 30_000;

// ── Counters for GET /api/dashboard/cache-stats ─────────────────────────────
const startedAt = Date.now();
const stats = new Map(); // group -> { hits, stale, waits, rebuilds, writeRefreshes }

/** "fleet:dash:3f2a…" → "fleet:dash"; "perm:<user id>:…" → "perm". */
export function statGroup(key) {
  const parts = String(key).split(':');
  const out = [parts[0]];
  if (parts[1] && /^[a-z][a-z-]{0,23}$/.test(parts[1])) out.push(parts[1]);
  return out.join(':');
}

function count(key, field) {
  const group = statGroup(key);
  if (!stats.has(group)) stats.set(group, { hits: 0, stale: 0, waits: 0, rebuilds: 0, writeRefreshes: 0 });
  stats.get(group)[field] += 1;
}

function prune() {
  const now = Date.now();
  // An expired entry is still worth keeping until its stale window closes —
  // that is what lets the next caller be served instantly while it refreshes.
  for (const [key, entry] of store) if ((entry.staleUntil ?? entry.expires) <= now) store.delete(key);
  if (store.size > MAX_ENTRIES) {
    // Oldest-inserted first — Map preserves insertion order.
    const excess = store.size - MAX_ENTRIES;
    let i = 0;
    for (const key of store.keys()) { store.delete(key); if (++i >= excess) break; }
  }
}

function entryFor(value, ttlMs, staleWhileRevalidate, watch, startedBuildAt, previous) {
  const now = Date.now();
  const entry = { expires: now + ttlMs, staleUntil: now + ttlMs + staleWhileRevalidate, builtAt: now, value, watch };
  // A write landed while this was being built: the result may predate it.
  if (previous?.dirtyAt && previous.dirtyAt >= startedBuildAt) entry.dirtyAt = previous.dirtyAt;
  return entry;
}

/* Rebuild `key` behind the caller; a failure leaves the usable copy in place. */
function refreshBehind(key, hit, ttlMs, fn, staleWhileRevalidate, watch) {
  if (hit.refreshing) return;
  hit.refreshing = true;
  const started = Date.now();
  Promise.resolve().then(fn).then(
    (value) => {
      // Dropped (invalidate) while rebuilding: the result may predate that change.
      if (store.get(key) === hit) store.set(key, entryFor(value, ttlMs, staleWhileRevalidate, watch, started, hit));
    },
    () => { hit.refreshing = false; },
  );
}

/**
 * Resolve `key` from cache, otherwise call `fn` and cache its result.
 * Concurrent callers for the same key share one in-flight promise.
 *
 * `staleWhileRevalidate` is what keeps a dashboard feeling instant. A payload
 * that costs seconds to rebuild should be paid for by a background refresh, not
 * by whoever happens to arrive just after the TTL lapsed: within the stale
 * window the previous value is returned immediately and a single refresh runs
 * behind it. Freshness is therefore bounded by `ttlMs` + one rebuild, and only
 * the very first caller for a key ever waits for the full computation.
 *
 * `refreshOnWrites` makes the entry follow the data (see markDashboardsStale).
 *
 * @param {string} key
 * @param {number} ttlMs
 * @param {() => Promise<any>} fn
 * @param {{ staleWhileRevalidate?: number, refreshOnWrites?: boolean }} [options]
 */
export async function cached(key, ttlMs, fn, { staleWhileRevalidate = 0, refreshOnWrites = false } = {}) {
  if (DISABLED) return fn();
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) {
    if (hit.promise) { count(key, 'hits'); return hit.promise; }
    if (hit.dirtyAt && now - hit.builtAt >= MIN_REBUILD_MS) {
      count(key, 'writeRefreshes');
      refreshBehind(key, hit, ttlMs, fn, staleWhileRevalidate, refreshOnWrites);
    }
    count(key, 'hits');
    return hit.value;
  }

  if (hit && 'value' in hit && hit.staleUntil > now) {
    if (!hit.refreshing) count(key, 'rebuilds');
    refreshBehind(key, hit, ttlMs, fn, staleWhileRevalidate, refreshOnWrites);
    count(key, 'stale');
    return hit.value;
  }

  count(key, 'waits');
  const promise = (async () => fn())();
  const pending = { expires: now + ttlMs, staleUntil: now + ttlMs + staleWhileRevalidate, builtAt: now, promise, watch: refreshOnWrites };
  store.set(key, pending);
  try {
    const value = await promise;
    // Only keep it if nobody invalidated this key while it was being built —
    // otherwise a write that landed mid-build would be hidden behind it.
    if (store.get(key) === pending) store.set(key, entryFor(value, ttlMs, staleWhileRevalidate, refreshOnWrites, now, pending));
    if (store.size > MAX_ENTRIES) prune();
    return value;
  } catch (error) {
    if (store.get(key) === pending) store.delete(key); // never cache a failure
    throw error;
  }
}

/**
 * Never-waiting variant: returns the cached value if one exists (refreshing it
 * behind the caller when stale), and otherwise starts the computation in the
 * background and returns `undefined` immediately.
 *
 * This is for a figure that is genuinely expensive to derive — fleet-wide
 * readiness costs ~8 queries per vehicle — and that a page can honestly render
 * as "still being calculated" rather than make the whole page wait for it. The
 * background build populates the same key, so the follow-up request that asks
 * for it properly joins the in-flight promise instead of starting a second one.
 */
export function cachedSoon(key, ttlMs, fn, options) {
  if (DISABLED) return undefined;
  const hit = store.get(key);
  if (hit && 'value' in hit) {
    if (hit.expires <= Date.now() || hit.dirtyAt) cached(key, ttlMs, fn, options).catch(() => {});
    return hit.value;
  }
  if (!hit) cached(key, ttlMs, fn, options).catch(() => {}); // nothing yet — start it
  return undefined;
}

/** Drop cache entries whose key starts with `prefix` (or everything if omitted). */
export function invalidate(prefix = '') {
  if (!prefix) return store.clear();
  for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key);
}

/**
 * Data a dashboard is built from has changed: mark every dashboard entry out
 * of date. Nothing is thrown away — the next viewer still gets the copy at
 * once, and one rebuild runs behind them (at most every MIN_REBUILD_MS).
 */
export function markDashboardsStale(at = Date.now()) {
  for (const entry of store.values()) if (entry.watch) entry.dirtyAt = at;
}

/** Hit / rebuild counts per key group since the server started. */
export function cacheStats() {
  const groups = Object.fromEntries([...stats.entries()].sort(([a], [b]) => a.localeCompare(b)));
  const totals = { hits: 0, stale: 0, waits: 0, rebuilds: 0, writeRefreshes: 0 };
  for (const g of stats.values()) for (const k of Object.keys(totals)) totals[k] += g[k];
  return { since: new Date(startedAt).toISOString(), disabled: DISABLED, entries: store.size, totals, groups };
}

/*
 * A short, stable fingerprint of what a dashboard is built from — the scope
 * the viewer resolves to (their companies, a TC's own trucks…), and the role
 * where the payload differs by role. Viewers who resolve to the same scope see
 * the same figures, so they share one cached copy instead of one each; anyone
 * whose scope differs gets a different key, so nothing leaks across scopes.
 */
function stable(value) {
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => [k, stable(value[k])]));
  }
  return value;
}

export function scopeKey(...parts) {
  return createHash('sha1').update(JSON.stringify(stable(parts))).digest('base64url').slice(0, 22);
}

/** For tests: forget every entry and counter. */
export function resetCacheForTests() { store.clear(); stats.clear(); }

// Shared TTLs so the trade-off between freshness and load is set in one place.
export const TTL = {
  PERMISSIONS: 30_000,   // re-reads within 30s of a role change are acceptable
  COMPANY_LIST: 60_000,  // companies are created rarely
  MODULE_VIS: 60_000,    // module subscriptions change rarely
  COMPLIANCE_REQS: 300_000, // default requirement rows are effectively static
  // A company's current truck/trailer documents. Every write to
  // ComplianceDocument clears it (see installComplianceDocCache), so this only
  // bounds how stale another server instance can be.
  COMPLIANCE_DOCS: 120_000,
  // Dashboards follow writes (markDashboardsStale), so this only bounds figures
  // that move with the clock alone ("overdue", "today") and other server instances.
  DASHBOARD: 10 * 60_000,
  MORNING_BRIEF: 30_000, // fleet-wide readiness brief
};

/*
 * Dashboard payloads are rebuilt from dozens of aggregates and (for fleet
 * readiness) a per-vehicle evaluation, so a cold build can take seconds. They
 * are also pure read-only summaries, which makes them the ideal candidate for a
 * long stale window: after the first build, opening a dashboard is a memory
 * read and the numbers catch up in the background.
 */
export const DASHBOARD_CACHE = { staleWhileRevalidate: 10 * 60_000, refreshOnWrites: true };

export default { cached, cachedSoon, invalidate, markDashboardsStale, cacheStats, TTL, DASHBOARD_CACHE };
