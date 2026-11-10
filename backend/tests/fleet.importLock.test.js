import { describe, expect, it, vi, afterEach } from 'vitest';
import { acquireImportLock, activeImport } from '../src/services/fleet/importLock.service.js';

afterEach(() => vi.useRealTimers());

describe('one bulk import at a time, per company', () => {
  it('refuses a second import while the first is still writing', () => {
    const release = acquireImportLock('company-a', 'OPS', 'user-1');
    try {
      expect(() => acquireImportLock('company-a', 'OPS', 'user-1')).toThrowError(/still running/i);
    } finally {
      release();
    }
  });

  it('tells the operator who re-uploads that a duplicate would be the result', () => {
    const release = acquireImportLock('company-b', 'OPS', 'user-1');
    try {
      expect(() => acquireImportLock('company-b', 'OPS', 'user-1')).toThrowError(/duplicate of every row/i);
    } finally {
      release();
    }
  });

  it('does not hold up a different company', () => {
    const release = acquireImportLock('company-c', 'OPS', 'user-1');
    try {
      const other = acquireImportLock('company-d', 'OPS', 'user-2');
      other();
    } finally {
      release();
    }
  });

  it('frees the company once the run is released, and release is idempotent', () => {
    const release = acquireImportLock('company-e', 'truck', 'user-1');
    release();
    release();
    expect(activeImport('company-e')).toBeNull();
    acquireImportLock('company-e', 'truck', 'user-1')();
  });

  // A crashed run must never lock a company out of importing forever.
  it('lets a stale lock expire', () => {
    vi.useFakeTimers();
    acquireImportLock('company-f', 'OPS', 'user-1'); // deliberately never released
    expect(() => acquireImportLock('company-f', 'OPS', 'user-1')).toThrow();
    vi.advanceTimersByTime(31 * 60 * 1000);
    expect(activeImport('company-f')).toBeNull();
    acquireImportLock('company-f', 'OPS', 'user-1')();
  });

  it('reports a 409 so the client can tell it apart from a validation error', () => {
    const release = acquireImportLock('company-g', 'OPS', 'user-1');
    try {
      acquireImportLock('company-g', 'OPS', 'user-2');
      throw new Error('expected the second import to be refused');
    } catch (error) {
      expect(error.statusCode ?? error.status).toBe(409);
      expect(error.message).toMatch(/another ops import/i);
    } finally {
      release();
    }
  });
});
