#!/usr/bin/env node
/*
 * Put the Android app in Supabase Storage, so the live site's "Get the mobile
 * app" download (GET /api/public/app/android/apk) hands it out.
 *
 *   cd mobile  && flutter build apk --release --split-per-abi --obfuscate --split-debug-info=build/app/outputs/symbols
 *   cd backend && node scripts/upload-mobile-apk.mjs [path/to/app.apk]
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
import { createClient } from '@supabase/supabase-js';
import { env } from '../src/config/env.js';
import { APP_BUCKET, apkCandidates, findApk } from '../src/controllers/mobileAppController.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const pubspec = path.resolve(here, '../../mobile/pubspec.yaml');

if (!env.supabase?.url || !env.supabase?.serviceKey) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in backend/.env');
  process.exit(1);
}

const arg = process.argv[2];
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

const client = createClient(env.supabase.url, env.supabase.serviceKey, { auth: { persistSession: false } });

// A public bucket: phones download the app without signing in.
const { data: buckets, error: listError } = await client.storage.listBuckets();
if (listError) { console.error(`Could not list buckets: ${listError.message}`); process.exit(1); }
if (!buckets.some((b) => b.name === APP_BUCKET)) {
  const { error } = await client.storage.createBucket(APP_BUCKET, { public: true });
  if (error) { console.error(`Could not create bucket "${APP_BUCKET}": ${error.message}`); process.exit(1); }
  console.log(`Created public bucket "${APP_BUCKET}"`);
}

console.log(`Uploading ${path.basename(apk.file)} (${(body.length / 1048576).toFixed(1)} MB) as FleetOps ${manifest.version}+${manifest.build ?? '?'}…`);
const up = await client.storage.from(APP_BUCKET).upload('FleetOps.apk', body, {
  contentType: 'application/vnd.android.package-archive',
  cacheControl: '300',
  upsert: true,
});
if (up.error) { console.error(`APK upload failed: ${up.error.message}`); process.exit(1); }

const meta = await client.storage.from(APP_BUCKET).upload('FleetOps.json', Buffer.from(JSON.stringify(manifest, null, 2)), {
  contentType: 'application/json',
  cacheControl: '60',
  upsert: true,
});
if (meta.error) { console.error(`Manifest upload failed: ${meta.error.message}`); process.exit(1); }

// Read it back from the public address, as the live server will.
const { data } = client.storage.from(APP_BUCKET).getPublicUrl('FleetOps.apk');
const check = await fetch(data.publicUrl, { method: 'HEAD' });
const size = Number(check.headers.get('content-length'));
if (!check.ok || size !== body.length) {
  console.error(`Uploaded, but the public copy does not match (HTTP ${check.status}, ${size} bytes). Check the bucket is public.`);
  process.exit(1);
}
console.log(`Done. sha1 ${manifest.sha1}`);
console.log(`Public file: ${data.publicUrl}`);
console.log('The live site serves it at /api/public/app/android/apk (it reads FleetOps.json, cached for a minute).');
