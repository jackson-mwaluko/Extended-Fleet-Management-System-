import { beforeEach, describe, expect, it, vi } from 'vitest';
import { importWithRecovery, installChunkRecovery } from './chunkRecovery.js';

const reloadKey = 'fleetops.chunk-reload';
const chunkError = new Error('Failed to fetch dynamically imported module');

beforeEach(() => {
  sessionStorage.clear();
});

describe('chunk recovery after a reload has already been attempted', () => {
  it('rejects a second failed import so the page error boundary can render', async () => {
    sessionStorage.setItem(reloadKey, JSON.stringify({ path: window.location.pathname, at: Date.now() }));
    const importer = vi.fn().mockRejectedValue(chunkError);
    await expect(importWithRecovery(importer)).rejects.toBe(chunkError);
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('lets a preload error reach the page error boundary', () => {
    sessionStorage.setItem(reloadKey, JSON.stringify({ path: window.location.pathname, at: Date.now() }));
    installChunkRecovery();
    const event = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});
