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
import { env } from '../src/config/env.js';
import { uploadToSupabase } from '../src/services/storage.service.js';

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

const body = fs.readFileSync(file);
const { url } = await uploadToSupabase(BUCKET, 'fleet-truck.glb', body, {
  contentType: 'model/gltf-binary',
  cacheControl: '86400',
  upsert: true,
});
console.log(`Uploaded ${(body.length / 1048576).toFixed(1)} MB`);
console.log('\nPut this in the frontend environment (frontend/.env, and your build settings), then rebuild:\n');
console.log(`VITE_TRUCK_MODEL_URL=${url}\n`);
