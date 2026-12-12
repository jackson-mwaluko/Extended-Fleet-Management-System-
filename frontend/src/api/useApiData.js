import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getActingCompany } from './client.js';

/*
 * In-memory GET cache + the hook that reads through it.
 *
 * Without this, every visit to a page is a cold visit: the component mounts
 * with no data, shows a skeleton, and waits for the network even though the
 * same payload was fetched seconds earlier. That is what makes navigating
 * between cards and tabs feel like loading rather than opening.
 *
 * So a payload is kept after the first fetch and handed to the next mount
 * synchronously — the page paints real content immediately — while a refresh
 * runs quietly behind it. The cache is memory-only and per-tab: it is never
 * persisted, is keyed by the acting company, and is emptied whenever the
 * session changes, so one user's (or company's) figures can never be shown
 * under another.
 */

const store = new Map(); // key -> { value, at }
const pendingReads = new Map(); // key -> Promise<value>
const MAX_ENTRIES = 200;

export function clearApiCache() {
  store.clear();
  pendingReads.clear();
}

/** Drop a payload into the GET cache so the next mount paints immediately. */
export function primeApiCache(url, value, params = null) {
  writeCache(keyFor(url, params ? JSON.stringify(params) : ''), value);
}

/** Read a cached payload synchronously (undefined when not cached). */
export function peekApiCache(url, params = null) {
  return store.get(keyFor(url, params ? JSON.stringify(params) : ''))?.value;
}

/** Fetch in the background and cache. Safe to fire-and-forget after login. */
export function prefetchApi(url, params = null) {
  const paramKey = params ? JSON.stringify(params) : '';
  const key = keyFor(url, paramKey);
  if (store.has(key)) return Promise.resolve(store.get(key).value);
  if (pendingReads.has(key)) return pendingReads.get(key);
  const request = api.get(url, { params: params || undefined, _silent: true })
    .then((res) => {
      const value = res.data?.data ?? null;
      writeCache(key, value);
      return value;
    })
    .catch(() => undefined)
    .finally(() => pendingReads.delete(key));
  pendingReads.set(key, request);
  return request;
}

const keyFor = (url, paramKey) => `${getActingCompany() || 'ALL'}|${url}|${paramKey}`;

function writeCache(key, value) {
  store.set(key, { value, at: Date.now() });
  if (store.size > MAX_ENTRIES) store.delete(store.keys().next().value); // oldest first
}

/**
 * @param {string} url endpoint, relative to the API base
 * @param {{ params?: object, enabled?: boolean }} [options]
 * @returns {{ data: any, loading: boolean, refreshing: boolean, error: string,
 *            refresh: (query?: object) => Promise<any>, merge: (partial: object) => void }}
 *   `loading` is true only when there is nothing at all to show — a revisit
 *   starts with `data` already populated and `refreshing` true instead.
 */
export function useApiData(url, { params = null, enabled = true, timeout = undefined } = {}) {
  const paramKey = params ? JSON.stringify(params) : '';
  const key = keyFor(url, paramKey);
  const cachedEntry = enabled ? store.get(key) : undefined;

  const [data, setData] = useState(cachedEntry ? cachedEntry.value : undefined);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(enabled && !cachedEntry);
  const [refreshing, setRefreshing] = useState(false);
  // Read inside load() so a refetch never has to re-run the effect just to
  // learn whether something is already on screen.
  const hasDataRef = useRef(!!cachedEntry);
  const stateKeyRef = useRef(key);
  const loadIdRef = useRef(0);
  // Re-armed on mount, not just cleared on unmount: React's development
  // StrictMode mounts, unmounts and remounts the same instance, and a ref that
  // is only ever cleared would leave every later fetch discarded as unmounted.
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const load = useCallback(async (query = null, fresh = false) => {
    if (!aliveRef.current) return undefined;
    const loadId = ++loadIdRef.current;
    setRefreshing(true);
    if (!hasDataRef.current) setLoading(true);
    try {
      // If navigation prefetch already started this exact first read, join it
      // instead of issuing the same request twice. Explicit refreshes remain
      // fresh network reads.
      const prefetched = !query && !hasDataRef.current ? pendingReads.get(key) : null;
      let value = prefetched ? await prefetched : undefined;
      // Prefetch deliberately absorbs errors because it is speculative. If it
      // failed, the mounted page gets one normal attempt so failures are
      // reported accurately instead of being mistaken for empty data.
      if (!prefetched || value === undefined) {
        value = await api.get(url, {
          params: { ...(params || {}), ...(query || {}) },
          _silent: true,
          ...(timeout ? { timeout } : {}),
          // An explicit refresh asks server-side caches (e.g. Finance reports) to rebuild.
          ...(fresh ? { headers: { 'Cache-Control': 'no-cache' } } : {}),
        })
          .then((res) => res.data?.data ?? null);
      }
      writeCache(key, value);
      hasDataRef.current = true;
      if (aliveRef.current && loadId === loadIdRef.current) { setData(value); setError(''); }
      return value;
    } catch (e) {
      if (aliveRef.current && loadId === loadIdRef.current) setError(e.response?.data?.message || (e.code === 'ECONNABORTED' ? 'This view took too long to load. Try again, or choose a shorter period.' : 'This view is temporarily unavailable.'));
      return undefined;
    } finally {
      if (aliveRef.current && loadId === loadIdRef.current) { setLoading(false); setRefreshing(false); }
    }
  // `params` is represented by paramKey so a fresh object literal each render
  // cannot restart the request loop.
  }, [url, key, paramKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!enabled) return;
    const keyChanged = stateKeyRef.current !== key;
    stateKeyRef.current = key;
    const entry = store.get(key);
    if (entry) { setData(entry.value); hasDataRef.current = true; setLoading(false); }
    else if (keyChanged) {
      setData(undefined);
      setError('');
      hasDataRef.current = false;
      setLoading(true);
    }
    load().catch(() => {});
  }, [enabled, key, load]);

  /** Fold a partial payload (e.g. a panel hydrated by a follow-up call) into both state and cache. */
  const merge = useCallback((partial) => {
    if (!partial) return;
    setData((current) => {
      const next = { ...(current || {}), ...partial };
      writeCache(key, next);
      return next;
    });
  }, [key]);

  /** Re-read now, past any server-side cache (refresh buttons, after a save). */
  const refresh = useCallback((query = null) => load(query, true), [load]);

  // During the render in which a parameterised route changes, never expose
  // the previous key's payload (for example Truck A under Truck B's URL).
  const keyChanged = stateKeyRef.current !== key;
  const visibleData = keyChanged ? cachedEntry?.value : data;
  const visibleLoading = keyChanged ? enabled && !cachedEntry : loading;

  return { data: visibleData, loading: visibleLoading, refreshing, error: keyChanged ? '' : error, refresh, merge };
}

export default useApiData;
