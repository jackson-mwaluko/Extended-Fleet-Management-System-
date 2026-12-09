/*
 * The FleetOps Android app, for the "Get the mobile app" card in the sidebar.
 *
 *   GET /api/public/app/android        → { available, version, sizeBytes, builtAt, downloadUrl }
 *   GET /api/public/app/android/apk    → the APK file (FleetOps.apk)
 *
 * The APK is the newest of: MOBILE_APK_PATH (if set), then the Flutter build
 * copy in backend/downloads/FleetOps.apk, then the Flutter build outputs in
 * ../mobile/build (the 64-bit phone build first). Rebuild the app
 * (`flutter build apk --split-per-abi`) and the new one is served at once; copy
 * it to backend/downloads/FleetOps.apk so a `flutter clean` cannot take it away.
 *
 * The live server has none of those files: there the app comes from Supabase
 * Storage (bucket "mobile-app"), put there by `node scripts/upload-mobile-apk.mjs`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileDir = path.resolve(here, '../../../mobile');

/** The APK files to look at, best first. Exported for the tests. */
export function apkCandidates(env = process.env, root = mobileDir) {
  const out = path.join(root, 'build', 'app', 'outputs');
  return [
    env.MOBILE_APK_PATH,
    // A stable copy that a `flutter clean` does not remove (see the note at the top).
    path.resolve(root, '..', 'backend', 'downloads', 'FleetOps.apk'),
    path.join(out, 'flutter-apk', 'app-arm64-v8a-release.apk'),
    path.join(out, 'apk', 'release', 'app-arm64-v8a-release.apk'),
    path.join(out, 'flutter-apk', 'app-release.apk'),
    path.join(out, 'flutter-apk', 'Fleet.apk'),
    path.join(out, 'apk', 'release', 'app-release.apk'),
  ].filter(Boolean);
}

/** The newest APK that exists, or null. */
export function findApk(candidates = apkCandidates()) {
  let best = null;
  for (const file of candidates) {
    try {
      const st = fs.statSync(file);
      if (st.isFile() && st.size > 0 && (!best || st.mtimeMs > best.stat.mtimeMs)) best = { file, stat: st };
    } catch { /* not built */ }
  }
  return best;
}

function appVersion(root = mobileDir) {
  try {
    const m = fs.readFileSync(path.join(root, 'pubspec.yaml'), 'utf8').match(/^version:\s*([^\s+]+)(?:\+(\d+))?/m);
    return m ? { version: m[1], build: m[2] ? Number(m[2]) : null } : null;
  } catch { return null; }
}

// ── The copy in Supabase Storage (what the live server serves) ──────────────
// scripts/upload-mobile-apk.mjs puts FleetOps.apk and FleetOps.json
// ({ version, build, sizeBytes, builtAt, sha1 }) in the public bucket
// "mobile-app". The live server has no APK on its disk, so it reads that
// manifest and sends the phone to the file there.
export const APP_BUCKET = 'mobile-app';

/** The public folder holding FleetOps.apk / FleetOps.json, or null when not set up. */
export function storedAppBase(env = process.env) {
  if (env.MOBILE_APP_STORAGE_URL) return env.MOBILE_APP_STORAGE_URL.replace(/\/+$/, '');
  const url = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  return url ? `${url}/storage/v1/object/public/${APP_BUCKET}` : null;
}

/** The public address of the stored APK, saved under a name with its version. */
export function storedApkUrl(base, manifest) {
  const name = `FleetOps${manifest?.version ? `-${manifest.version}` : ''}.apk`;
  // ?download= makes Supabase send it as an attachment with that name; the
  // build number keeps phones and CDNs from handing out an older copy.
  return `${base}/FleetOps.apk?download=${encodeURIComponent(name)}&v=${encodeURIComponent(manifest?.build ?? manifest?.builtAt ?? '')}`;
}

let manifestCache = { at: 0, value: null };
const MANIFEST_TTL_MS = 60 * 1000;

/** FleetOps.json from storage (cached a minute), or null when there is none. */
export async function storedAppManifest({ base = storedAppBase(), fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (!base || !fetchImpl) return null;
  if (manifestCache.base === base && now - manifestCache.at < MANIFEST_TTL_MS) return manifestCache.value;
  let value = null;
  try {
    const res = await fetchImpl(`${base}/FleetOps.json?t=${now}`, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const json = await res.json();
      if (json && typeof json === 'object' && Number(json.sizeBytes) > 0) value = json;
    }
  } catch { /* storage unreachable: report the app as not available */ }
  manifestCache = { at: now, base, value };
  return value;
}

export function resetStoredAppCache() { manifestCache = { at: 0, value: null }; }

export const androidAppInfo = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const apk = findApk();
  if (apk) {
    const v = appVersion();
    return res.json({ success: true, data: {
      available: true, version: v?.version || null, build: v?.build || null,
      sizeBytes: apk.stat.size, builtAt: apk.stat.mtime,
      downloadUrl: '/api/public/app/android/apk',
    } });
  }
  const stored = await storedAppManifest();
  res.json({ success: true, data: {
    available: Boolean(stored), version: stored?.version || null, build: stored?.build ?? null,
    sizeBytes: stored?.sizeBytes || null, builtAt: stored?.builtAt || null,
    downloadUrl: stored ? '/api/public/app/android/apk' : null,
  } });
});

export const downloadAndroidApp = asyncHandler(async (req, res) => {
  const apk = findApk();
  if (!apk) {
    const base = storedAppBase();
    const stored = await storedAppManifest({ base });
    if (!stored) throw ApiError.notFound('The Android app has not been built yet');
    res.set('Cache-Control', 'no-store');
    return res.redirect(302, storedApkUrl(base, stored));
  }
  const v = appVersion();
  res.set('Content-Type', 'application/vnd.android.package-archive');
  res.set('Content-Length', String(apk.stat.size));
  res.set('Content-Disposition', `attachment; filename="FleetOps${v?.version ? `-${v.version}` : ''}.apk"`);
  res.set('Cache-Control', 'no-store');
  fs.createReadStream(apk.file).on('error', () => res.destroy()).pipe(res);
});
