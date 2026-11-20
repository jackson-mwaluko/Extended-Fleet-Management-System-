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

export const androidAppInfo = asyncHandler(async (req, res) => {
  const apk = findApk();
  const v = appVersion();
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: {
    available: Boolean(apk), version: v?.version || null, build: v?.build || null,
    sizeBytes: apk?.stat.size || null, builtAt: apk?.stat.mtime || null,
    downloadUrl: apk ? '/api/public/app/android/apk' : null,
  } });
});

export const downloadAndroidApp = asyncHandler(async (req, res) => {
  const apk = findApk();
  if (!apk) throw ApiError.notFound('The Android app has not been built yet');
  const v = appVersion();
  res.set('Content-Type', 'application/vnd.android.package-archive');
  res.set('Content-Length', String(apk.stat.size));
  res.set('Content-Disposition', `attachment; filename="FleetOps${v?.version ? `-${v.version}` : ''}.apk"`);
  res.set('Cache-Control', 'no-store');
  fs.createReadStream(apk.file).on('error', () => res.destroy()).pipe(res);
});
