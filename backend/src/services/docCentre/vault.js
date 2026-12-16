/*
 * Document Centre vault: every signature, stamp and document file is encrypted
 * (AES-256-GCM) before it reaches the private "doc-centre" bucket, and is only
 * ever decrypted on the server. Nothing in the bucket is readable on its own.
 *
 * The key comes from DOC_ENCRYPTION_KEY. Set it once in production and never
 * change it: files sealed with one key cannot be opened with another. Without
 * it, a key is derived from JWT_ACCESS_SECRET (fine for development).
 */
import crypto from 'crypto';
import { env } from '../../config/env.js';
import { storePrivateFile, readPrivateFile, deleteFile } from '../storage.service.js';
import ApiError from '../../utils/ApiError.js';

const MAGIC = Buffer.from('DCV1');
const BUCKET = 'doc-centre';

const key = () => crypto.createHash('sha256').update(process.env.DOC_ENCRYPTION_KEY || `doc-centre:${env.jwt.accessSecret}`).digest();

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function seal(buf) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(buf), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function unseal(buf) {
  if (!buf || buf.length < 32 || !buf.subarray(0, 4).equals(MAGIC)) throw new Error('Not a Document Centre file');
  const iv = buf.subarray(4, 16);
  const tag = buf.subarray(16, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(buf.subarray(32)), decipher.final()]);
}

/** Encrypts and stores; returns the storage key. */
export async function putSecret(buffer, name = 'file.bin') {
  const { key: k } = await storePrivateFile({ bucket: BUCKET, buffer: seal(buffer), originalName: name, mimeType: 'application/octet-stream' });
  return k;
}

/** Reads and decrypts a stored file. */
export async function getSecret(storageKey) {
  const raw = await readPrivateFile(storageKey);
  if (!raw) throw ApiError.notFound('The file could not be found in storage');
  try {
    return unseal(raw);
  } catch {
    throw new ApiError(500, 'The file could not be opened. Check DOC_ENCRYPTION_KEY has not changed.');
  }
}

export const dropSecret = (storageKey) => deleteFile(storageKey).catch(() => {});
