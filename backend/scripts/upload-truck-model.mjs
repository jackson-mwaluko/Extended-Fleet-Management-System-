#!/usr/bin/env node
/*
 * Put the 3D truck model in Supabase Storage, so the website loads it from
 * there instead of from the static host.
 *
 *   cd backend && node scripts/upload-truck-model.mjs
 *
 * Uses SUPABASE_URL and SUPABASE_SERVICE_KEY from backend/.env. Creates the
 * public bucket "fleet-models" if it is not there, uploads
 * frontend/public/models/fleet-truck.glb with the right content type
 * (replacing an older copy), and prints the address to put in the frontend's
 * VITE_TRUCK_MODEL_URL.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import { env } from '../src/config/env.js';

const BUCKET = 'fleet-models';
const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.resolve(here, '../../frontend/public/models/fleet-truck.glb');

if (!env.supabase?.url || !env.supabase?.serviceKey) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in backend/.env');
  process.exit(1);
}
if (!fs.existsSync(file)) {
  console.error(`Model not found: ${file}`);
  process.exit(1);
}

const client = createClient(env.supabase.url, env.supabase.serviceKey, { auth: { persistSession: false } });

// A public bucket: the website fetches the model without signing in.
const { data: buckets, error: listError } = await client.storage.listBuckets();
if (listError) { console.error(`Could not list buckets: ${listError.message}`); process.exit(1); }
if (!buckets.some((b) => b.name === BUCKET)) {
  const { error } = await client.storage.createBucket(BUCKET, { public: true });
  if (error) { console.error(`Could not create bucket "${BUCKET}": ${error.message}`); process.exit(1); }
  console.log(`Created public bucket "${BUCKET}"`);
}

const body = fs.readFileSync(file);
const { error } = await client.storage.from(BUCKET).upload('fleet-truck.glb', body, {
  contentType: 'model/gltf-binary',
  cacheControl: '86400',
  upsert: true,
});
if (error) { console.error(`Upload failed: ${error.message}`); process.exit(1); }

const { data } = client.storage.from(BUCKET).getPublicUrl('fleet-truck.glb');
console.log(`Uploaded ${(body.length / 1048576).toFixed(1)} MB`);
console.log('\nPut this in the frontend environment (frontend/.env, and your build settings), then rebuild:\n');
console.log(`VITE_TRUCK_MODEL_URL=${data.publicUrl}\n`);
