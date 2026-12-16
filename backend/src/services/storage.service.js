import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { env } from '../config/env.js';

/*
 * Storage abstraction. Every upload in the app goes through here so we can swap
 * the backing store without touching controllers.
 *
 * - When Supabase is configured (SUPABASE_URL + SUPABASE_SERVICE_KEY), files are
 *   uploaded to the bucket that matches their media type. Missing buckets are
 *   created on demand.
 * - With both settings blank, uploads use the local uploads/ directory.
 *
 * Public uploads return a URL to store on the record (e.g. asset.imageUrl).
 * For Supabase, that's the object's public URL; for local, it's an /api/... path
 * served by our own routes.
 */

// Public media type -> bucket name.
export const BUCKETS = {
  'asset-image': 'asset-image',
  'asset-document': 'asset-document',
  'user-avatar': 'user-avatar',
  'ticket-image': 'ticket-image',
  'ticket-document': 'ticket-document',
  'qr-code': 'qr-code',
  'company-logo': 'company-logo',
  // Fleet: dedicated bucket for truck/trailer photos shown on the public QR page.
  'truck-image': 'truck-image',
  'driver-image': 'driver-image',
  'fleet-document': 'fleet-document',
  // Fleet: evidence photos/scans attached to a traffic fine.
  'fine-evidence': 'fine-evidence',
  'other-files': 'other-files',
};

// Confidential uploads are served only through permission-checked endpoints.
export const PRIVATE_BUCKETS = new Set(['hr-document', 'fuel-contract', 'doc-centre']);

const supaEnabled = () => !!(env.supabase?.url && env.supabase?.serviceKey);

// Lazily create the Supabase client only if configured (keeps the dep optional).
let _client = null;
async function getClient() {
  if (_client) return _client;
  const { createClient } = await import('@supabase/supabase-js');
  _client = createClient(env.supabase.url, env.supabase.serviceKey, {
    auth: { persistSession: false },
  });
  return _client;
}

function errorCode(error) {
  return String(error?.statusCode ?? error?.status ?? '');
}

function missingBucket(error) {
  const code = errorCode(error);
  return code === 'NoSuchBucket' || (code === '404' && /^bucket not found\.?$/i.test(error.message));
}

async function prepareBucket(client, bucket) {
  const isPublic = !PRIVATE_BUCKETS.has(bucket);
  let { data, error } = await client.storage.getBucket(bucket);
  if (['404', 'NoSuchBucket'].includes(errorCode(error))) {
    const { error: createError } = await client.storage.createBucket(bucket, { public: isPublic });
    if (!createError) return;
    if (!['409', 'BucketAlreadyExists', 'ResourceAlreadyExists'].includes(errorCode(createError))) {
      throw new Error(`Could not create Supabase bucket ${bucket}: ${createError.message}`);
    }
    // An upload on another app instance created it first. Check its visibility.
    ({ data, error } = await client.storage.getBucket(bucket));
  }
  if (error) throw new Error(`Could not check Supabase bucket ${bucket}: ${error.message}`);
  if (data?.public !== isPublic) {
    throw new Error(`Supabase bucket ${bucket} must be ${isPublic ? 'public' : 'private'}`);
  }
}

const bucketChecks = new Map();

function ensureBucket(client, bucket) {
  const pending = bucketChecks.get(bucket);
  if (pending) return pending;
  const check = prepareBucket(client, bucket).finally(() => bucketChecks.delete(bucket));
  bucketChecks.set(bucket, check);
  return check;
}

/** Upload a named object with the same bucket checks used by API uploads. */
export async function uploadToSupabase(bucket, objectPath, buffer, options) {
  if (!supaEnabled()) throw new Error('Set both SUPABASE_URL and SUPABASE_SERVICE_KEY for Supabase uploads');
  const client = await getClient();
  const storage = client.storage.from(bucket);
  await ensureBucket(client, bucket);
  let { error } = await storage.upload(objectPath, buffer, options);
  // A bucket deleted after the check can be restored without retrying other upload errors.
  if (missingBucket(error)) {
    await ensureBucket(client, bucket);
    ({ error } = await storage.upload(objectPath, buffer, options));
  }
  if (error) throw new Error(`Supabase upload failed (${bucket}): ${error.message}`);
  const key = `${bucket}/${objectPath}`;
  if (PRIVATE_BUCKETS.has(bucket)) return { key, storage: 'supabase' };
  return { url: storage.getPublicUrl(objectPath).data.publicUrl, key, storage: 'supabase' };
}

function safeName(originalName) {
  const ext = path.extname(originalName || '').toLowerCase().replace(/[^.a-z0-9]/g, '');
  const stamp = Date.now();
  const rand = crypto.randomBytes(6).toString('hex');
  return `${stamp}-${rand}${ext}`;
}

async function storeUpload(bucket, { buffer, originalName, mimeType }) {
  const filename = safeName(originalName);
  if (env.supabase?.url || env.supabase?.serviceKey) {
    return uploadToSupabase(bucket, filename, buffer, {
      contentType: mimeType || 'application/octet-stream',
      upsert: false,
    });
  }
  const dir = path.join(env.uploadDir || 'uploads', bucket);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buffer);
  const key = `${bucket}/${filename}`;
  if (PRIVATE_BUCKETS.has(bucket)) return { key, storage: 'local' };
  return { url: `/api/files/${key}`, key, storage: 'local' };
}

/** Store a public upload in the bucket assigned to its media type. */
export async function storeFile({ mediaType, ...file }) {
  const bucket = Object.hasOwn(BUCKETS, mediaType) ? BUCKETS[mediaType] : BUCKETS['other-files'];
  return storeUpload(bucket, file);
}

/** Store a confidential file and return its key. */
export async function storePrivateFile({ bucket = 'hr-document', ...file }) {
  if (!PRIVATE_BUCKETS.has(bucket)) throw new Error(`${bucket} is not a private bucket`);
  return storeUpload(bucket, file);
}

/** Read a confidential file back as a Buffer. Callers must check access first. */
export async function readPrivateFile(key) {
  const [bucket, ...rest] = String(key || '').split('/');
  const objectPath = path.basename(rest.join('/'));
  if (!PRIVATE_BUCKETS.has(bucket) || !objectPath) return null;
  if (supaEnabled()) {
    const client = await getClient();
    const { data, error } = await client.storage.from(bucket).download(objectPath);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
  }
  const p = path.join(env.uploadDir || 'uploads', bucket, objectPath);
  return fs.existsSync(p) ? fs.readFileSync(p) : null;
}

/** Remove a previously stored file by its key ("bucket/filename"). Best-effort. */
export async function deleteFile(key) {
  if (!key) return;
  const [bucket, ...rest] = key.split('/');
  const objectPath = rest.join('/');
  if (!bucket || !objectPath) return;

  if (supaEnabled()) {
    try {
      const client = await getClient();
      await client.storage.from(bucket).remove([objectPath]);
    } catch { /* best effort */ }
    return;
  }
  const LOCAL_ROOT = env.uploadDir || 'uploads';
  const p = path.join(LOCAL_ROOT, bucket, objectPath);
  if (fs.existsSync(p)) { try { fs.unlinkSync(p); } catch { /* ignore */ } }
}

/** Derive the storage key from a stored URL, for either backend. */
export function keyFromUrl(url) {
  if (!url) return null;
  // Local: /api/files/<bucket>/<filename>
  const local = url.match(/\/api\/files\/([^/]+)\/([^/?#]+)/);
  if (local) return `${local[1]}/${local[2]}`;
  // Supabase public: .../object/public/<bucket>/<filename>
  const supa = url.match(/\/object\/public\/([^/]+)\/([^/?#]+)/);
  if (supa) return `${supa[1]}/${supa[2]}`;
  return null;
}

export function usingSupabase() { return supaEnabled(); }

/** The link to open a stored file from its key ("bucket/filename"), for either backend. */
export function urlForKey(key) {
  if (!key) return null;
  if (/^https?:\/\//i.test(key) || key.startsWith('/api/')) return key;
  const [bucket, ...rest] = String(key).split('/');
  const objectPath = rest.join('/');
  if (!bucket || !objectPath) return null;
  if (supaEnabled()) return `${String(env.supabase.url).replace(/\/$/, '')}/storage/v1/object/public/${bucket}/${objectPath}`;
  return `/api/files/${bucket}/${objectPath}`;
}
