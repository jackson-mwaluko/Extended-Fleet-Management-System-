/*
 * Switches that change what people see, read once per page load from
 * /fleet/features (for example the Compliance insurance review stage).
 * Until they arrive, everything shows as before.
 */
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

let cache = null;
let pending = null;
const listeners = new Set();

function fetchFeatures() {
  if (!pending) {
    pending = api.get('/fleet/features', { _silent: true })
      .then((r) => { cache = r.data?.data || {}; })
      .catch(() => { cache = {}; })
      .finally(() => { listeners.forEach((fn) => fn(cache)); });
  }
  return pending;
}

/** Call after changing a switch, so menus follow without a reload. */
export function refreshFleetFeatures(next) {
  if (next) { cache = { ...(cache || {}), ...next }; listeners.forEach((fn) => fn(cache)); return; }
  pending = null; fetchFeatures();
}

export function useFleetFeatures(enabled = true) {
  const [features, setFeatures] = useState(cache);
  useEffect(() => {
    if (!enabled) return undefined;
    listeners.add(setFeatures);
    if (!cache) fetchFeatures();
    return () => { listeners.delete(setFeatures); };
  }, [enabled]);
  return features;
}
