import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apkCandidates, findApk } from '../src/controllers/mobileAppController.js';

describe('the Android app download', () => {
  it('looks at the configured file first, then the build outputs', () => {
    const list = apkCandidates({ MOBILE_APK_PATH: '/srv/FleetOps.apk' }, '/repo/mobile');
    expect(list[0]).toBe('/srv/FleetOps.apk');
    expect(list.some((f) => f.endsWith('app-arm64-v8a-release.apk'))).toBe(true);
  });
  it('serves the newest APK that exists', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apk-'));
    const old = path.join(dir, 'old.apk'); const fresh = path.join(dir, 'new.apk');
    fs.writeFileSync(old, 'x'); fs.writeFileSync(fresh, 'xy');
    fs.utimesSync(old, new Date('2026-01-01'), new Date('2026-01-01'));
    expect(findApk([path.join(dir, 'missing.apk'), old, fresh]).file).toBe(fresh);
    expect(findApk([path.join(dir, 'missing.apk')])).toBeNull();
  });
});

describe('the Android app from Supabase Storage', async () => {
  const { storedAppBase, storedApkUrl, storedAppManifest, resetStoredAppCache } = await import('../src/controllers/mobileAppController.js');
  const manifest = { version: '0.1.1', build: 2, sizeBytes: 25116995, builtAt: '2026-12-09T00:48:00.000Z' };
  const okFetch = (body) => async () => ({ ok: true, json: async () => body });

  it('finds the public mobile-app folder from the Supabase address', () => {
    expect(storedAppBase({ SUPABASE_URL: 'https://abc.supabase.co/' })).toBe('https://abc.supabase.co/storage/v1/object/public/mobile-app');
    expect(storedAppBase({ MOBILE_APP_STORAGE_URL: 'https://cdn.example/app/', SUPABASE_URL: 'https://abc.supabase.co' })).toBe('https://cdn.example/app');
    expect(storedAppBase({})).toBeNull();
  });
  it('links the APK under its versioned name, with the build to beat stale caches', () => {
    expect(storedApkUrl('https://x/mobile-app', manifest)).toBe('https://x/mobile-app/FleetOps.apk?download=FleetOps-0.1.1.apk&v=2');
  });
  it('reads the manifest, and treats a missing or empty one as not available', async () => {
    resetStoredAppCache();
    expect(await storedAppManifest({ base: 'https://x/a', fetchImpl: okFetch(manifest), now: 1 })).toEqual(manifest);
    resetStoredAppCache();
    expect(await storedAppManifest({ base: 'https://x/b', fetchImpl: async () => ({ ok: false }), now: 1 })).toBeNull();
    resetStoredAppCache();
    expect(await storedAppManifest({ base: 'https://x/c', fetchImpl: okFetch({ version: '1' }), now: 1 })).toBeNull();
    resetStoredAppCache();
    expect(await storedAppManifest({ base: 'https://x/d', fetchImpl: async () => { throw new Error('offline'); }, now: 1 })).toBeNull();
    expect(await storedAppManifest({ base: null })).toBeNull();
  });
  it('caches the manifest for a minute', async () => {
    resetStoredAppCache();
    let calls = 0;
    const f = async () => { calls += 1; return { ok: true, json: async () => manifest }; };
    await storedAppManifest({ base: 'https://x/e', fetchImpl: f, now: 1000 });
    await storedAppManifest({ base: 'https://x/e', fetchImpl: f, now: 30_000 });
    expect(calls).toBe(1);
    await storedAppManifest({ base: 'https://x/e', fetchImpl: f, now: 62_000 });
    expect(calls).toBe(2);
  });
});
