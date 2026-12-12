import { describe, it, expect, beforeEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';

vi.hoisted(() => { process.env.FORCE_QUERY_CACHE = 'true'; });

const { financeReadCache, invalidateFinanceReads } = await import('../src/middleware/financeReadCache.js');
const { affectsFinanceReads, installCacheWatch } = await import('../src/services/cacheWatch.js');
const { resetCacheForTests } = await import('../src/utils/ttlCache.js');

const mw = financeReadCache();
let builds = 0;
const handler = (req, res) => { builds += 1; res.json({ success: true, data: { n: builds, q: req.query } }); };

function call({ user = { id: 'u1', role: 'FINANCE_MANAGER' }, query = {}, headers = {}, fail = false } = {}) {
  return new Promise((resolve) => {
    const req = { method: 'GET', user, query, headers, baseUrl: '/api/finance', path: '/routes' };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ body, status: this.statusCode }); this.emit('close'); return this; },
    });
    mw(req, res, () => (fail ? res.status(500).json({ success: false }) : handler(req, res)));
  });
}

beforeEach(() => { resetCacheForTests(); builds = 0; });

describe('finance read cache', () => {
  it('serves a repeat read from memory', async () => {
    const a = await call({ query: { from: '2026-10-01' } });
    const b = await call({ query: { from: '2026-10-01' } });
    expect(builds).toBe(1);
    expect(b.body).toEqual(a.body);
  });

  it('shares one build between simultaneous identical reads', async () => {
    await Promise.all([call(), call(), call()]);
    expect(builds).toBe(1);
  });

  it('keeps copies apart per user, query and acting company', async () => {
    await call();
    await call({ user: { id: 'u2', role: 'FINANCE_MANAGER' } });
    await call({ query: { currency: 'USD' } });
    await call({ headers: { 'x-acting-company': 'c2' } });
    expect(builds).toBe(4);
  });

  it('rebuilds on an explicit refresh and after a write', async () => {
    await call();
    await call({ headers: { 'cache-control': 'no-cache' } });
    expect(builds).toBe(2);
    invalidateFinanceReads();
    await call();
    expect(builds).toBe(3);
  });

  it('never keeps a failed response', async () => {
    const bad = await call({ fail: true });
    expect(bad.status).toBe(500);
    await call();
    expect(builds).toBe(1);
  });

  it('is cleared by database writes, but not by job tick claims', async () => {
    expect(affectsFinanceReads({ model: 'Setting', action: 'upsert', args: { where: { key: 'finance.settings.c1' } } })).toBe(true);
    expect(affectsFinanceReads({ model: 'Setting', action: 'updateMany', args: { where: { key: 'job.tick.x#1' } } })).toBe(false);

    let hook;
    expect(installCacheWatch({ $use: (fn) => { hook = fn; } })).toBe(true);
    expect(typeof hook).toBe('function');
    await call();
    await hook({ model: 'FinInvoice', action: 'create', args: {} }, async () => ({}));
    await call();
    expect(builds).toBe(2);
    await hook({ model: 'FinInvoice', action: 'findMany', args: {} }, async () => []);
    await call();
    expect(builds).toBe(2);
  });
});
