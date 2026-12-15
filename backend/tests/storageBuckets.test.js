import { beforeEach, describe, expect, it, vi } from 'vitest';

const { env, storage, upload, getPublicUrl } = vi.hoisted(() => {
  const upload = vi.fn();
  const getPublicUrl = vi.fn();
  return {
    env: { supabase: {} },
    storage: {
      getBucket: vi.fn(),
      createBucket: vi.fn(),
      from: vi.fn(() => ({ upload, getPublicUrl })),
    },
    upload,
    getPublicUrl,
  };
});

vi.mock('../src/config/env.js', () => ({ env }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ storage }) }));

import { BUCKETS, storeFile, storePrivateFile, uploadToSupabase } from '../src/services/storage.service.js';

const file = { buffer: Buffer.from('test upload'), originalName: 'upload.png', mimeType: 'image/png' };
const absent = { error: { status: 400, statusCode: '404', message: 'Bucket not found' } };
const existing = (isPublic) => ({ data: { public: isPublic }, error: null });

beforeEach(() => {
  env.supabase = { url: 'https://test.supabase.co', serviceKey: 'test' };
  storage.getBucket.mockReset().mockResolvedValue(absent);
  storage.createBucket.mockReset().mockResolvedValue({ error: null });
  upload.mockReset().mockResolvedValue({ error: null });
  getPublicUrl.mockReset().mockReturnValue({ data: { publicUrl: 'https://example.test/file' } });
  storage.from.mockClear();
});

describe('Supabase bucket provisioning', () => {
  it.each(Object.entries(BUCKETS))('stores %s in its public %s bucket', async (mediaType, bucket) => {
    const result = await storeFile({ mediaType, ...file });
    expect(storage.getBucket).toHaveBeenCalledWith(bucket);
    expect(storage.createBucket).toHaveBeenCalledWith(bucket, { public: true });
    expect(storage.from).toHaveBeenCalledWith(bucket);
    expect(result.key).toMatch(new RegExp(`^${bucket}/.+\\.png$`));
    expect(result.url).toBe('https://example.test/file');
    expect(storage.createBucket.mock.invocationCallOrder[0]).toBeLessThan(upload.mock.invocationCallOrder[0]);
  });

  it.each(['hr-document', 'fuel-contract'])('creates %s as private and returns only its key', async (bucket) => {
    const result = await storePrivateFile({ bucket, ...file });
    expect(storage.createBucket).toHaveBeenCalledWith(bucket, { public: false });
    expect(result).toEqual({ key: expect.stringMatching(`^${bucket}/`), storage: 'supabase' });
    expect(getPublicUrl).not.toHaveBeenCalled();
  });

  it('rejects confidential writes to a public bucket with the same name', async () => {
    storage.getBucket.mockResolvedValue(existing(true));
    await expect(storePrivateFile(file)).rejects.toThrow('hr-document must be private');
    expect(storage.createBucket).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it('checks visibility when a different app instance wins the creation race', async () => {
    storage.getBucket.mockResolvedValueOnce(absent).mockResolvedValueOnce(existing(false));
    storage.createBucket.mockResolvedValueOnce({ error: { statusCode: 'ResourceAlreadyExists' } });
    await expect(storePrivateFile(file)).resolves.toMatchObject({ storage: 'supabase' });
    expect(storage.getBucket).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('shares one bucket check for simultaneous uploads and keeps the object names distinct', async () => {
    const files = await Promise.all(Array.from({ length: 8 }, () => storeFile({ mediaType: 'driver-image', ...file })));
    expect(storage.getBucket).toHaveBeenCalledTimes(1);
    expect(storage.createBucket).toHaveBeenCalledTimes(1);
    expect(new Set(files.map(({ key }) => key)).size).toBe(8);
  });

  it.each(['mobile-app', 'fleet-models'])('recreates the %s bucket if it disappears mid-upload', async (bucket) => {
    storage.getBucket.mockResolvedValueOnce(existing(true));
    upload.mockResolvedValueOnce(absent);
    const options = { contentType: 'application/vnd.android.package-archive', upsert: true };
    await uploadToSupabase(bucket, 'release.bin', file.buffer, options);
    expect(storage.createBucket.mock.calls).toEqual([[bucket, { public: true }]]);
    expect(upload.mock.calls).toEqual(Array.from({ length: 2 }, () => ['release.bin', file.buffer, options]));
  });

  it('surfaces permission failures and allows a later upload to check again', async () => {
    storage.getBucket.mockResolvedValueOnce({ error: { status: 400, statusCode: '403', message: 'Invalid credential' } });
    await expect(storeFile({ mediaType: 'company-logo', ...file })).rejects.toThrow('Invalid credential');
    expect(storage.createBucket).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    await expect(storeFile({ mediaType: 'company-logo', ...file })).resolves.toMatchObject({ storage: 'supabase' });
  });

  it('rejects a partial Storage configuration', async () => {
    env.supabase.serviceKey = '';
    await expect(storeFile({ mediaType: 'company-logo', ...file })).rejects.toThrow('Set both SUPABASE_URL and SUPABASE_SERVICE_KEY');
    expect(storage.getBucket).not.toHaveBeenCalled();
  });
});
