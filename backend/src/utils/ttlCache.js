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
 */

const store = new Map(); // key -> { expires, value } | { expires, promise }
const MAX_ENTRIES = 5000;

/*
 * Caching is a pure optimisation, so it is switched off where a stale read would
 * be confusing rather than merely slow:
 *   - under test, so each case sees exactly the data it mocked;
 *   - when DISABLE_QUERY_CACHE is set, as an escape hatch if a stale dashboard
 *     is ever suspected in production.
 */
const DISABLED = process.env.NODE_ENV === 'test'
  || process.env.VITEST === 'true'
  || String(process.env.DISABLE_QUERY_CACHE || '').toLowerCase() === 'true';

function prune() {
  const now = Date.now();
  for (const [key, entry] of store) if (entry.expires <= now) store.delete(key);
  if (store.size > MAX_ENTRIES) {
    // Oldest-inserted first — Map preserves insertion order.
    const excess = store.size - MAX_ENTRIES;
    let i = 0;
    for (const key of store.keys()) { store.delete(key); if (++i >= excess) break; }
  }
}

/**
 * Resolve `key` from cache, otherwise call `fn` and cache its result.
 * Concurrent callers for the same key share one in-flight promise.
 *
 * @param {string} key
 * @param {number} ttlMs
 * @param {() => Promise<any>} fn
 */
export async function cached(key, ttlMs, fn) {
  if (DISABLED) return fn();
  const hit = store.get(key);
  if (hit && hit.expires > Date.now()) return hit.promise ? hit.promise : hit.value;

  const promise = (async () => fn())();
  store.set(key, { expires: Date.now() + ttlMs, promise });
  try {
    const value = await promise;
    store.set(key, { expires: Date.now() + ttlMs, value });
    if (store.size > MAX_ENTRIES) prune();
    return value;
  } catch (error) {
    store.delete(key); // never cache a failure
    throw error;
  }
}

/** Drop cache entries whose key starts with `prefix` (or everything if omitted). */
export function invalidate(prefix = '') {
  if (!prefix) return store.clear();
  for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key);
}

// Shared TTLs so the trade-off between freshness and load is set in one place.
export const TTL = {
  PERMISSIONS: 30_000,   // re-reads within 30s of a role change are acceptable
  COMPANY_LIST: 60_000,  // companies are created rarely
  MODULE_VIS: 60_000,    // module subscriptions change rarely
  COMPLIANCE_REQS: 300_000, // default requirement rows are effectively static
  DASHBOARD: 45_000,     // executive dashboard payload
  MORNING_BRIEF: 30_000, // fleet-wide readiness brief
};

export default { cached, invalidate, TTL };
