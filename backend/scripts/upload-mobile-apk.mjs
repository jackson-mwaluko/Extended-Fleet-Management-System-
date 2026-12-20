#!/usr/bin/env node
/*
 * Put the Android app in Supabase Storage, so the live site's "Get the mobile
 * app" download (GET /api/public/app/android/apk) hands it out.
 *
 *   cd mobile  && flutter build apk --release --split-per-abi --obfuscate --split-debug-info=build/app/outputs/symbols
 *   cd backend && node scripts/upload-mobile-apk.mjs [path/to/app.apk] [--same-build]
 *
 * Phones update themselves when the build number here is higher than theirs
 * (mobile/lib/core/app_update.dart), so raise `version:` in pubspec.yaml
 * (0.1.3+4 → 0.1.4+5) before each release build. The script refuses a build
 * number that is not higher than the live one; --same-build replaces it
 * anyway (phones that already have that build are not offered it).
 *
 * Uses SUPABASE_URL and SUPABASE_SERVICE_KEY from backend/.env. Creates the
 * public bucket "mobile-app" if it is not there, then uploads (replacing the
 * older copy):
 *   FleetOps.apk   the app (default: backend/downloads/FleetOps.apk, else the
 *                  newest Flutter build, 64-bit phone build first)
 *   FleetOps.json  { version, build, sizeBytes, builtAt, sha1 } — the version
 *                  comes from mobile/pubspec.yaml
 * The APK goes up first, so the manifest never points at a file not yet there.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { env } from '../src/config/env.js';
import { APP_BUCKET, apkCandidates, findApk } from '../src/controllers/mobileAppController.js';
import { uploadToSupabase } from '../src/services/storage.service.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const pubspec = path.resolve(here, '../../mobile/pubspec.yaml');

if (!env.supabase?.url || !env.supabase?.serviceKey) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in backend/.env');
  process.exit(1);
}

const args = process.argv.slice(2);
const sameBuild = args.includes('--same-build');
const arg = args.find((a) => !a.startsWith('--'));
const apk = arg ? { file: path.resolve(arg), stat: fs.existsSync(arg) ? fs.statSync(arg) : null } : findApk(apkCandidates({}));
if (!apk?.stat?.isFile()) {
  console.error(arg ? `APK not found: ${arg}` : 'No APK found. Build the app first (see the top of this file).');
  process.exit(1);
}

const m = fs.readFileSync(pubspec, 'utf8').match(/^version:\s*([^\s+]+)(?:\+(\d+))?/m);
if (!m) { console.error(`No version line in ${pubspec}`); process.exit(1); }

const body = fs.readFileSync(apk.file);
const manifest = {
  version: m[1],
  build: m[2] ? Number(m[2]) : null,
  sizeBytes: body.length,
  builtAt: apk.stat.mtime.toISOString(),
  sha1: crypto.createHash('sha1').update(body).digest('hex'),
};

// What the phones have now: a new release needs a higher build number.
const base = `${env.supabase.url.replace(/\/+$/, '')}/storage/v1/object/public/${APP_BUCKET}`;
const live = await fetch(`${base}/FleetOps.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
if (live && live.sha1 === manifest.sha1) {
  console.log(`This APK is already live (FleetOps ${live.version}+${live.build}). Nothing to do.`);
  process.exit(0);
}
if (live?.build != null && manifest.build != null && manifest.build <= live.build && !sameBuild) {
  console.error(`The live app is already build ${live.build} (${live.version}); this one is build ${manifest.build}.`);
  console.error('Phones only update to a higher build. Raise `version:` in mobile/pubspec.yaml, rebuild, and run this again');
  console.error('(or add --same-build to replace it anyway).');
  process.exit(1);
}

console.log(`Uploading ${path.basename(apk.file)} (${(body.length / 1048576).toFixed(1)} MB) as FleetOps ${manifest.version}+${manifest.build ?? '?'}…`);
const { url } = await uploadToSupabase(APP_BUCKET, 'FleetOps.apk', body, {
  contentType: 'application/vnd.android.package-archive',
  cacheControl: '300',
  upsert: true,
});
await uploadToSupabase(APP_BUCKET, 'FleetOps.json', Buffer.from(JSON.stringify(manifest, null, 2)), {
  contentType: 'application/json',
  cacheControl: '60',
  upsert: true,
});
// Read it back from the public address, as the live server will.
const check = await fetch(url, { method: 'HEAD' });
const size = Number(check.headers.get('content-length'));
if (!check.ok || size !== body.length) {
  console.error(`Uploaded, but the public copy does not match (HTTP ${check.status}, ${size} bytes). Check the bucket is public.`);
  process.exit(1);
}
console.log(`Done. sha1 ${manifest.sha1}`);
console.log(`Public file: ${url}`);
console.log('The live site serves it at /api/public/app/android/apk (it reads FleetOps.json, cached for a minute).');
