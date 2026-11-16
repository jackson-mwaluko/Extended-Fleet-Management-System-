/*
 * How often the truck on a dashboard card changes, per card, as the Super
 * Admin set it (Settings → Dashboard truck rotation; GET /settings/dashboard-rotation).
 *
 * Fetched once per page load and shared by every card; until it arrives, and
 * if it cannot be read, a card uses the default. 0 means the card does not
 * change by itself.
 */
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

export const ROTATION_CARDS = ['fleet', 'compliance', 'sheq', 'cargo'];
export const DEFAULT_ROTATION_SECONDS = 5;

let pending = null;
const listeners = new Set();

export function loadRotation({ fresh = false } = {}) {
  if (!pending || fresh) {
    pending = api.get('/settings/dashboard-rotation', { _silent: true })
      .then((r) => r?.data?.data || {})
      .catch(() => ({}));
  }
  return pending;
}

/** After the admin saves: every card on screen picks the new times up at once. */
export function publishRotation(times) {
  pending = Promise.resolve(times || {});
  for (const listener of listeners) listener(times || {});
}

/** Milliseconds between trucks for one card ('fleet' | 'compliance' | 'sheq'). */
export function useRotationMs(card) {
  const [seconds, setSeconds] = useState(null);
  useEffect(() => {
    let live = true;
    const take = (times) => { if (live && times && Number.isFinite(Number(times[card]))) setSeconds(Number(times[card])); };
    loadRotation().then(take);
    listeners.add(take);
    return () => { live = false; listeners.delete(take); };
  }, [card]);
  return (seconds ?? DEFAULT_ROTATION_SECONDS) * 1000;
}
