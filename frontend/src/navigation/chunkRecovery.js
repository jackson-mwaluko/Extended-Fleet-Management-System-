/*
 * Recover from stale Vite chunks after a deploy (and from a service worker
 * that used to serve index.html as JavaScript). Retry the import once, then
 * reload the tab once per path. A second failure in the same minute stays on
 * the in-app error screen so we never loop.
 */

const RELOAD_KEY = 'fleetops.chunk-reload';

export function isChunkLoadError(error) {
  const msg = String(error?.message || error || '');
  const name = String(error?.name || '');
  return name === 'ChunkLoadError'
    || /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w.-]+ failed|Unable to preload CSS/i.test(msg);
}

export function consumeSafeReload(path = window.location.pathname) {
  try {
    const prev = JSON.parse(sessionStorage.getItem(RELOAD_KEY) || 'null');
    if (prev?.path === path && Date.now() - Number(prev.at) < 60_000) return false;
    sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ path, at: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

export async function importWithRecovery(importer) {
  try {
    return await importer();
  } catch (first) {
    try {
      return await importer();
    } catch (second) {
      if ((isChunkLoadError(first) || isChunkLoadError(second)) && consumeSafeReload()) {
        window.location.reload();
        return new Promise(() => {});
      }
      throw second;
    }
  }
}

export function installChunkRecovery() {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault?.();
    if (consumeSafeReload()) window.location.reload();
  });
}
