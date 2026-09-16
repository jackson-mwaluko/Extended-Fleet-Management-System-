/*
 * Bounded-concurrency helpers.
 *
 * The dashboards fan out per-vehicle / per-company work. Doing that with
 * `for (const x of xs) rows.push(await f(x))` costs one full DB round trip per
 * item, which on a remote Postgres (~250ms RTT) turns 300 vehicles into minutes
 * of wall clock. Doing it with a bare Promise.all instead floods the Prisma
 * connection pool and just queues. mapLimit keeps a fixed number of operations
 * in flight, which is the sweet spot.
 */

/** Run `fn` over `items` with at most `limit` in flight; preserves input order. */
export async function mapLimit(items, limit, fn) {
  const list = Array.from(items || []);
  if (!list.length) return [];
  const size = Math.max(1, Math.min(limit, list.length));
  const results = new Array(list.length);
  let cursor = 0;

  const worker = async () => {
    for (;;) {
      const index = cursor++;
      if (index >= list.length) return;
      results[index] = await fn(list[index], index);
    }
  };

  await Promise.all(Array.from({ length: size }, worker));
  return results;
}

// Default fan-out for dashboard work. Kept below the Prisma pool size so a
// dashboard request can never starve the rest of the API of connections.
export const DASHBOARD_CONCURRENCY = 8;

export default { mapLimit, DASHBOARD_CONCURRENCY };
