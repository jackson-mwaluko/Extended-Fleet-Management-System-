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
