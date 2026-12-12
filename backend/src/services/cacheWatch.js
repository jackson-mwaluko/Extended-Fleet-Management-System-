/*
 * Two jobs on every database call, installed once at start-up (index.js):
 *
 * 1. Dashboards follow the data. A write to a table a dashboard could be built
 *    from marks the cached dashboards out of date (ttlCache.markDashboardsStale);
 *    the next viewer still gets the copy at once and a rebuild runs behind them.
 *    It is marked again shortly after, so a dashboard rebuilt from rows read
 *    while the write's transaction was still open does not keep them.
 *    Tables that change all the time and feed no dashboard (GPS pings, the
 *    activity log, notifications, chat, sign-in tokens, number counters) are
 *    left out, so they do not keep the dashboards rebuilding.
 *
 * 2. Counting. How many reads and writes reached the database, per table, since
 *    the server started — next to the cache's own hit counts in
 *    GET /api/dashboard/cache-stats, so the effect of caching can be seen.
 */
import { invalidate, markDashboardsStale } from '../utils/ttlCache.js';
import { invalidateFinanceReads } from '../middleware/financeReadCache.js';

/*
 * Who-may-see-what lookups cached per user (fleetAccess.js, companyScope.js).
 * A change to the rows behind them clears them at once rather than after 30s.
 */
const ACCESS_CACHES = {
  FleetAccessGrant: ['fleetaccess:'],
  FleetAccessDelegation: ['fleetaccess:'],
  User: ['useraccess:', 'fleetaccess:', 'companies:list:'],
  Company: ['companies:'],
  Asset: ['companies:list:'],
  UserCompanyAccess: ['useraccess:'],
  Employee: ['fleetaccess:'],
};

const WRITES = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);

/* Writes here never change a dashboard figure. */
export const QUIET_TABLES = new Set([
  'LocationPing', 'ActivityLog', 'Notification', 'DeviceToken', 'RefreshToken',
  'Message', 'MessageThread', 'MessageThreadRead', 'OperationalUserState', 'DashboardPreference',
  'Note', 'SheqReportNumberSequence', 'ShipmentNumberSequence', 'Setting',
]);

const startedAt = Date.now();
const tables = new Map(); // model -> { reads, writes, ms }
let raw = 0;
let followUp = null;

/*
 * Finance report reads (middleware/financeReadCache.js) are dropped outright on
 * a write, not served stale. Settings are "quiet" for dashboards but hold
 * finance settings and exchange rates, so they count here — except the
 * scheduler's own tick claims, written every minute.
 */
export function affectsFinanceReads(params) {
  if (params?.model !== 'Setting' || !WRITES.has(params.action)) return false;
  const key = params.args?.where?.key;
  return !(typeof key === 'string' && key.startsWith('job.tick.'));
}

export function shouldRefreshDashboards(model, action) {
  return Boolean(model) && WRITES.has(action) && !QUIET_TABLES.has(model);
}

function tally(model, action, ms) {
  if (!model) { raw += 1; return; }
  if (!tables.has(model)) tables.set(model, { reads: 0, writes: 0, ms: 0 });
  const row = tables.get(model);
  if (WRITES.has(action)) row.writes += 1; else row.reads += 1;
  row.ms += ms;
}

export function dataChanged() {
  markDashboardsStale();
  // One follow-up for a burst of writes (an import), not one timer per row.
  if (!followUp) {
    followUp = setTimeout(() => { followUp = null; markDashboardsStale(); }, 3000);
    followUp.unref?.();
  }
}

export function installCacheWatch(client) {
  if (typeof client?.$use !== 'function' || client.__cacheWatch) return false;
  client.__cacheWatch = true;
  client.$use(async (params, next) => {
    const started = Date.now();
    const result = await next(params);
    tally(params.model, params.action, Date.now() - started);
    if (WRITES.has(params.action) && ACCESS_CACHES[params.model]) for (const prefix of ACCESS_CACHES[params.model]) invalidate(prefix);
    // The signed-in identity (middleware/auth.js): drop that user's copy, or
    // everyone's when the write is not by id, so a role change or deactivation
    // takes effect on the next request however it was made.
    if (WRITES.has(params.action) && params.model === 'User') {
      const id = params.args?.where?.id;
      invalidate(typeof id === 'string' ? `auth:user:${id}` : 'auth:user:');
    }
    if (shouldRefreshDashboards(params.model, params.action)) { dataChanged(); invalidateFinanceReads(); }
    else if (affectsFinanceReads(params)) invalidateFinanceReads();
    return result;
  });
  return true;
}

/** Database calls since the server started, busiest tables first. */
export function databaseStats() {
  const rows = [...tables.entries()]
    .map(([table, r]) => ({ table, reads: r.reads, writes: r.writes, totalMs: r.ms, avgMs: r.reads + r.writes ? Math.round(r.ms / (r.reads + r.writes)) : 0 }))
    .sort((a, b) => b.totalMs - a.totalMs);
  const reads = rows.reduce((n, r) => n + r.reads, 0);
  const writes = rows.reduce((n, r) => n + r.writes, 0);
  return { since: new Date(startedAt).toISOString(), reads, writes, rawQueries: raw, tables: rows };
}

export function resetCacheWatchForTests() { tables.clear(); raw = 0; }
