/*
 * E-Office feature switches for the person's company (E-Office Settings),
 * read once per page load from /doc-centre/features. Until they arrive,
 * everything shows as before; the backend refuses a switched-off feature anyway.
 */
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

let cache = null;
let pending = null;
const listeners = new Set();

function fetchFeatures() {
  if (!pending) {
    pending = api.get('/doc-centre/features', { _silent: true })
      .then((r) => { cache = r.data?.data || {}; })
      .catch(() => { cache = {}; })
      .finally(() => { listeners.forEach((fn) => fn(cache)); });
  }
  return pending;
}

/** Call after saving E-Office Settings, so menus follow without a reload. */
export function refreshOfficeFeatures(next) {
  if (next) { cache = { ...(cache || {}), ...next }; listeners.forEach((fn) => fn(cache)); return; }
  pending = null; fetchFeatures();
}

export function useOfficeFeatures(enabled = true) {
  const [features, setFeatures] = useState(cache);
  useEffect(() => {
    if (!enabled) return undefined;
    listeners.add(setFeatures);
    if (!cache) fetchFeatures();
    return () => { listeners.delete(setFeatures); };
  }, [enabled]);
  return features;
}

/** Whether a feature is on (true until the switches arrive). */
export const officeOn = (features, key) => !features || features[key] !== false;
