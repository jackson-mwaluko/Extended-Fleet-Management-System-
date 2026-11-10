import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeSafeReload, importWithRecovery, installChunkRecovery } from './chunkRecovery.js';

const reloadKey = 'fleetops.chunk-reload';
const chunkError = new Error('Failed to fetch dynamically imported module');
const spent = (count, at = Date.now()) => sessionStorage.setItem(reloadKey, JSON.stringify({ count, at }));

beforeEach(() => {
  sessionStorage.clear();
});

describe('chunk recovery after a reload has already been attempted', () => {
  it('rejects a second failed import so the page error boundary can render', async () => {
    spent(1);
    const importer = vi.fn().mockRejectedValue(chunkError);
    await expect(importWithRecovery(importer)).rejects.toBe(chunkError);
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('lets a preload error reach the page error boundary', () => {
    spent(1);
    installChunkRecovery();
    const event = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('the reload budget belongs to the tab, not the route', () => {
  it('does not grant a fresh reload just because the path changed', () => {
    window.history.pushState({}, '', '/compliance');
    expect(consumeSafeReload()).toBe(true);

    // Navigating on used to reset the budget, so a stale deploy reloaded the
    // whole app again every couple of clicks.
    window.history.pushState({}, '', '/sheq');
    expect(consumeSafeReload()).toBe(false);
    window.history.pushState({}, '', '/fleet/trips');
    expect(consumeSafeReload()).toBe(false);
  });

  it('allows a second reload once the cooldown has passed, then stops', () => {
    spent(1, Date.now() - 61_000);
    expect(consumeSafeReload()).toBe(true); // second, cooldown elapsed

    spent(2, Date.now() - 61_000);
    expect(consumeSafeReload()).toBe(false); // ceiling reached, never loops
  });

  it('reads the older per-path record as one reload already spent', () => {
    sessionStorage.setItem(reloadKey, JSON.stringify({ path: '/compliance', at: Date.now() }));
    expect(consumeSafeReload()).toBe(false);
  });
});
