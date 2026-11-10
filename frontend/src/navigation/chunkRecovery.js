/*
 * Recover from stale Vite chunks after a deploy (and from a service worker
 * that used to serve index.html as JavaScript).
 *
 * A browser holding the previous index.html asks for chunk filenames that no
 * longer exist on the CDN, so every lazy route it has not yet loaded fails.
 * Reloading once picks up the new index.html and fixes the tab.
 *
 * The budget for those reloads is deliberately GLOBAL, not per route. Keying it
 * by pathname meant each new page was allowed its own reload, so a tab on a
 * stale deploy reloaded again every two or three clicks — the reload is only
 * ever useful once, and after that it is just an interruption. A second chunk
 * failure means reloading did not help, so the error screen is the honest
 * outcome and the viewer can choose to reload by hand.
 */

const RELOAD_KEY = 'fleetops.chunk-reload';
/** Never auto-reload twice in quick succession, whatever route triggered it. */
const COOLDOWN_MS = 60_000;
/** Hard ceiling per tab, so a persistently broken deploy cannot loop. */
const MAX_RELOADS_PER_SESSION = 2;

export function isChunkLoadError(error) {
  const msg = String(error?.message || error || '');
  const name = String(error?.name || '');
  return name === 'ChunkLoadError'
    || /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w.-]+ failed|Unable to preload CSS/i.test(msg);
}

function readState() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(RELOAD_KEY) || 'null');
    if (!raw) return { count: 0, at: 0 };
    // Tolerate the older {path, at} shape left in a tab from a previous build.
    return { count: Number(raw.count) || (raw.path ? 1 : 0), at: Number(raw.at) || 0 };
  } catch {
    return null;
  }
}

/**
 * True at most once per cooldown, and at most MAX_RELOADS_PER_SESSION times per
 * tab. Takes no arguments: the budget is for the tab, not for a single route.
 */
export function consumeSafeReload() {
  const state = readState();
  if (!state) return false; // sessionStorage unavailable — never risk a loop
  if (state.count >= MAX_RELOADS_PER_SESSION) return false;
  if (state.at && Date.now() - state.at < COOLDOWN_MS) return false;
  try {
    sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ count: state.count + 1, at: Date.now() }));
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
      }
      throw second;
    }
  }
}

export function installChunkRecovery() {
  window.addEventListener('vite:preloadError', (event) => {
    if (consumeSafeReload()) {
      event.preventDefault?.();
      window.location.reload();
    }
  });
}
