import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The cache is off under test unless asked for; this file tests the cache itself.
process.env.FORCE_QUERY_CACHE = 'true';
let C;
let W;
beforeAll(async () => {
  C = await import('../src/utils/ttlCache.js');
  W = await import('../src/services/cacheWatch.js');
});
afterEach(() => { vi.useRealTimers(); });
afterAll(() => { delete process.env.FORCE_QUERY_CACHE; });

const flush = () => new Promise((r) => setImmediate(r));

describe('dashboards follow the data', () => {
  beforeEach(() => { C.resetCacheForTests(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T08:00:00Z')); });

  it('keeps serving the copy for the whole TTL when nothing changes', async () => {
    const build = vi.fn(async () => 'v1');
    expect(await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE)).toBe('v1');
    vi.setSystemTime(new Date('2026-12-09T08:09:00Z')); // 9 minutes on
    expect(await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE)).toBe('v1');
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('after a write: serves the copy at once and rebuilds behind it, at most every 30s', async () => {
    let n = 0;
    const build = vi.fn(async () => `v${++n}`);
    await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE);
    C.markDashboardsStale();
    // Within 30s of the build: no rebuild yet.
    expect(await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE)).toBe('v1');
    expect(build).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-09T08:00:31Z'));
    expect(await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE)).toBe('v1'); // nobody waits
    await flush();
    expect(build).toHaveBeenCalledTimes(2);
    expect(await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE)).toBe('v2');
    // Clean again: no further rebuilds without another write.
    vi.setSystemTime(new Date('2026-12-09T08:02:00Z'));
    await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE);
    await flush();
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('a write during a rebuild leaves the new copy marked out of date', async () => {
    let release;
    let n = 0;
    const build = vi.fn(() => { n += 1; return n === 1 ? Promise.resolve('v1') : new Promise((r) => { release = () => r(`v${n}`); }); });
    await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE);
    C.markDashboardsStale();
    vi.setSystemTime(new Date('2026-12-09T08:00:31Z'));
    await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE); // starts rebuild 2
    await flush();
    C.markDashboardsStale(); // a write lands while it runs
    release();
    await flush();
    vi.setSystemTime(new Date('2026-12-09T08:01:05Z'));
    expect(await C.cached('fleet:dash:a', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE)).toBe('v2');
    await flush();
    expect(build).toHaveBeenCalledTimes(3); // rebuilt once more for the late write
  });

  it('only dashboard entries follow writes, not permissions or identities', async () => {
    const build = vi.fn(async () => 'p');
    await C.cached('perm:u1:GLOBAL', C.TTL.PERMISSIONS, build);
    C.markDashboardsStale();
    vi.setSystemTime(new Date('2026-12-09T08:00:20Z'));
    await C.cached('perm:u1:GLOBAL', C.TTL.PERMISSIONS, build);
    await flush();
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('counts hits and rebuilds per key group', async () => {
    await C.cached('fleet:dash:abc', C.TTL.DASHBOARD, async () => 1, C.DASHBOARD_CACHE);
    await C.cached('fleet:dash:abc', C.TTL.DASHBOARD, async () => 1, C.DASHBOARD_CACHE);
    await C.cached('perm:user-1:x', C.TTL.PERMISSIONS, async () => 1);
    const s = C.cacheStats();
    expect(s.groups['fleet:dash']).toMatchObject({ waits: 1, hits: 1 });
    expect(s.groups.perm).toMatchObject({ waits: 1 });
    expect(s.totals).toMatchObject({ waits: 2, hits: 1 });
  });
});

describe('the shared key', () => {
  it('is the same for the same scope, whatever the key order, and differs otherwise', () => {
    const a = C.scopeKey({ companyId: { in: ['c1', 'c2'] }, deletedAt: null });
    expect(C.scopeKey({ deletedAt: null, companyId: { in: ['c1', 'c2'] } })).toBe(a);
    expect(C.scopeKey({ companyId: { in: ['c1'] }, deletedAt: null })).not.toBe(a);
    // A TC's own trucks never share with a manager's company-wide view.
    expect(C.scopeKey({ companyId: 'c1', assignedCoordinatorId: 'e9' })).not.toBe(C.scopeKey({ companyId: 'c1' }));
    expect(C.scopeKey('GCEO', { companyIds: ['c1'] })).not.toBe(C.scopeKey('GENERAL_MANAGER', { companyIds: ['c1'] }));
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});

describe('which writes refresh dashboards', () => {
  it('trip, truck, driver, cargo and compliance writes do; reads and noisy tables do not', () => {
    for (const model of ['Trip', 'Vehicle', 'DriverProfile', 'LoadingRecord', 'ComplianceDocument', 'TripDailyUpdate']) {
      expect(W.shouldRefreshDashboards(model, 'update')).toBe(true);
    }
    expect(W.shouldRefreshDashboards('Trip', 'findMany')).toBe(false);
    for (const model of ['LocationPing', 'ActivityLog', 'Notification', 'Message', 'RefreshToken']) {
      expect(W.shouldRefreshDashboards(model, 'create')).toBe(false);
    }
  });

  it('counts reads and writes per table, and marks dashboards after a write', async () => {
    W.resetCacheWatchForTests();
    C.resetCacheForTests();
    let hook;
    W.installCacheWatch({ $use: (fn) => { hook = fn; } });
    const build = vi.fn(async () => 'x');
    await C.cached('fleet:dash:z', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE);
    await hook({ model: 'Trip', action: 'findMany' }, async () => []);
    await hook({ model: 'Trip', action: 'update' }, async () => ({}));
    await hook({ model: 'LocationPing', action: 'create' }, async () => ({}));
    const stats = W.databaseStats();
    expect(stats.reads).toBe(1);
    expect(stats.writes).toBe(2);
    expect(stats.tables.find((t) => t.table === 'Trip')).toMatchObject({ reads: 1, writes: 1 });
    // The Trip write marked the dashboard: past 30s it rebuilds behind the caller.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31_000);
    await C.cached('fleet:dash:z', C.TTL.DASHBOARD, build, C.DASHBOARD_CACHE);
    await flush();
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('clears cached access at once when grants, delegations or users change', async () => {
    C.resetCacheForTests();
    let hook;
    W.installCacheWatch({ $use: (fn) => { hook = fn; } });
    let n = 0;
    const read = () => C.cached('fleetaccess:u1', C.TTL.PERMISSIONS, async () => ++n);
    expect(await read()).toBe(1);
    expect(await read()).toBe(1);
    await hook({ model: 'FleetAccessGrant', action: 'create' }, async () => ({}));
    expect(await read()).toBe(2);
    await hook({ model: 'FleetAccessGrant', action: 'findMany' }, async () => []);
    expect(await read()).toBe(2);
    await hook({ model: 'User', action: 'update' }, async () => ({}));
    expect(await read()).toBe(3);
  });

  it('keeps company counts and the signed-in identity warm through preference changes', async () => {
    C.resetCacheForTests();
    let hook;
    W.installCacheWatch({ $use: (fn) => { hook = fn; } });
    const load = vi.fn(async () => ({}));
    const read = () => Promise.all(['auth:user:u1', 'useraccess:u1', 'companies:list:full'].map((key) => C.cached(key, 30_000, load)));
    await read();
    await hook({ model: 'User', action: 'update', args: { where: { id: 'u1' }, data: { lastLoginAt: new Date() } } }, async () => ({}));
    await hook({ model: 'Asset', action: 'update', args: { data: { status: 'IN_STOCK' } } }, async () => ({}));
    await read();
    expect(load).toHaveBeenCalledTimes(3);
    await hook({ model: 'User', action: 'update', args: { where: { id: 'u1' }, data: { isActive: false } } }, async () => ({}));
    await read();
    expect(load).toHaveBeenCalledTimes(5);
    await hook({ model: 'Asset', action: 'update', args: { data: { companyId: 'c2' } } }, async () => ({}));
    await read();
    expect(load).toHaveBeenCalledTimes(6);
  });

  it('invalidates only the affected operational settings cache', async () => {
    C.resetCacheForTests();
    let hook;
    W.installCacheWatch({ $use: (fn) => { hook = fn; } });
    const maintenance = vi.fn(async () => ({}));
    const module = vi.fn(async () => ({}));
    const readSettingCaches = () => Promise.all([
      C.cached('maintenance:settings', 30_000, maintenance),
      C.cached('module-visibility:company:c1', 15_000, module),
      C.cached('module-visibility:resolver:hr', 15_000, module),
    ]);
    const change = (key) => hook({ model: 'Setting', action: 'upsert', args: { where: { key } } }, async () => ({}));
    await readSettingCaches();
    await change('job.tick.notes');
    await readSettingCaches();
    expect(maintenance).toHaveBeenCalledTimes(1);
    expect(module).toHaveBeenCalledTimes(2);
    await change('maintenance.scoped');
    await readSettingCaches();
    expect(maintenance).toHaveBeenCalledTimes(2);
    expect(module).toHaveBeenCalledTimes(2);
    await change('company.c1.module.hr.enabled');
    await readSettingCaches();
    expect(maintenance).toHaveBeenCalledTimes(2);
    expect(module).toHaveBeenCalledTimes(4);
  });
});
