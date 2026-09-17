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

const store = new Map(); // key -> { expires, staleUntil, value? , promise?, refreshing? }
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
 * @param {string} key
 * @param {number} ttlMs
 * @param {() => Promise<any>} fn
 * @param {{ staleWhileRevalidate?: number }} [options]
 */
export async function cached(key, ttlMs, fn, { staleWhileRevalidate = 0 } = {}) {
  if (DISABLED) return fn();
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.promise ? hit.promise : hit.value;

  if (hit && 'value' in hit && hit.staleUntil > now) {
    if (!hit.refreshing) {
      hit.refreshing = true;
      // Detached on purpose: the caller must not wait for it, and a failed
      // refresh must leave the usable stale value in place for the next try.
      Promise.resolve().then(fn).then(
        (value) => { store.set(key, { expires: Date.now() + ttlMs, staleUntil: Date.now() + ttlMs + staleWhileRevalidate, value }); },
        () => { hit.refreshing = false; },
      );
    }
    return hit.value;
  }

  const promise = (async () => fn())();
  store.set(key, { expires: now + ttlMs, staleUntil: now + ttlMs + staleWhileRevalidate, promise });
  try {
    const value = await promise;
    store.set(key, { expires: Date.now() + ttlMs, staleUntil: Date.now() + ttlMs + staleWhileRevalidate, value });
    if (store.size > MAX_ENTRIES) prune();
    return value;
  } catch (error) {
    store.delete(key); // never cache a failure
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
    if (hit.expires <= Date.now()) cached(key, ttlMs, fn, options).catch(() => {});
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

// Shared TTLs so the trade-off between freshness and load is set in one place.
export const TTL = {
  PERMISSIONS: 30_000,   // re-reads within 30s of a role change are acceptable
  COMPANY_LIST: 60_000,  // companies are created rarely
  MODULE_VIS: 60_000,    // module subscriptions change rarely
  COMPLIANCE_REQS: 300_000, // default requirement rows are effectively static
  DASHBOARD: 45_000,     // executive dashboard payload
  MORNING_BRIEF: 30_000, // fleet-wide readiness brief
};

/*
 * Dashboard payloads are rebuilt from dozens of aggregates and (for fleet
 * readiness) a per-vehicle evaluation, so a cold build can take seconds. They
 * are also pure read-only summaries, which makes them the ideal candidate for a
 * long stale window: after the first build, opening a dashboard is a memory
 * read and the numbers catch up in the background.
 */
export const DASHBOARD_CACHE = { staleWhileRevalidate: 10 * 60_000 };

export default { cached, cachedSoon, invalidate, TTL, DASHBOARD_CACHE };
