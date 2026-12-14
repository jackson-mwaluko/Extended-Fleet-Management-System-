import { cached, invalidate, scopeKey } from '../utils/ttlCache.js';

/*
 * Cache for Finance report reads (dashboards, profitability, statements,
 * ledgers, summaries). Each of these rebuilds its figures from scratch with a
 * dozen or more round trips to the remote database, so opening a page, coming
 * back to it, or two cards asking for the same thing used to pay that again
 * every time.
 *
 * How fresh it stays:
 *  - Any write on this server to data finance reports read (trips, expenses,
 *    invoices, cash, fuel, settings…) drops every cached finance read at once
 *    (services/cacheWatch.js → invalidateFinanceReads). The next read rebuilds,
 *    so a figure is never served from before a change made here.
 *  - FINANCE_READ_TTL_MS bounds changes made by another server instance and
 *    figures that move with the clock alone ("overdue").
 *  - An explicit refresh (Cache-Control: no-cache, or ?fresh=1) rebuilds now.
 *
 * Copies are per user (their role, salary visibility and company scope can
 * all change what they see) and per query string, acting company and salary
 * reveal header. Concurrent identical requests share one build.
 */
export const FINANCE_READ_TTL_MS = 2 * 60_000;
const PREFIX = 'finance:read:';

export function invalidateFinanceReads() {
  invalidate(PREFIX);
}

const wantsFresh = (req) => /no-cache|no-store/i.test(String(req.headers?.['cache-control'] || ''))
  || req.query?.fresh === '1' || req.query?.fresh === 'true';

export function cachedFinanceData(req, name, scope, load) {
  const key = `${PREFIX}data:${name}:${scopeKey(scope)}`;
  if (wantsFresh(req)) invalidate(key);
  return cached(key, FINANCE_READ_TTL_MS, load);
}

export function financeReadCache(ttlMs = FINANCE_READ_TTL_MS) {
  return async (req, res, next) => {
    if (req.method !== 'GET' || !req.user) return next();
    const { fresh: _fresh, ...query } = req.query || {};
    const key = PREFIX + scopeKey(
      req.baseUrl + req.path,
      req.user.id,
      req.user.role,
      req.actingCompanyId || req.headers?.['x-acting-company'] || null,
      req.headers?.['x-salary-reveal'] || null,
      query,
    );
    if (wantsFresh(req)) invalidate(key);

    let build = null;
    const pending = cached(key, ttlMs, () => new Promise((resolve, reject) => { build = { resolve, reject }; }));

    if (!build) {
      // Someone already has it, or is building it: use theirs.
      try {
        const body = await pending;
        return res.json(body);
      } catch {
        return next(); // their build failed — build our own, uncached
      }
    }

    // This request builds it: keep what the handler sends, if it succeeded.
    pending.catch(() => {}); // a failed build must not surface as an unhandled rejection
    const send = res.json.bind(res);
    let settled = false;
    res.json = (body) => {
      if (!settled) {
        settled = true;
        if (res.statusCode < 300 && body && body.success !== false) build.resolve(body);
        else build.reject(new Error('not cacheable'));
      }
      return send(body);
    };
    res.on('close', () => { if (!settled) { settled = true; build.reject(new Error('no response')); } });
    return next();
  };
}

export default financeReadCache;
