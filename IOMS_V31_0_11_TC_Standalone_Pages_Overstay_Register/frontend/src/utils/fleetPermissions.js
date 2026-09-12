import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';

// Fleet access is evaluated by the server. Cache only successful permission
// responses: a temporary DB/network failure must never become a permanent empty
// permission set for the rest of the signed-in session.
let cache = null;
let inflight = null;

async function fetchFleetPermissions() {
  if (cache) return cache;
  if (!inflight) {
    inflight = api.get('/fleet/permissions/me', { _silent: true })
      .then((r) => {
        const list = Array.isArray(r.data?.data) ? r.data.data : [];
        cache = list;
        return list;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}

export function useFleetPermissions() {
  const [perms, setPerms] = useState(cache || []);
  const [loading, setLoading] = useState(!cache);
  const [error, setError] = useState(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Explicit reload invalidates the cache; useful after role/grant changes.
      cache = null;
      const list = await fetchFleetPermissions();
      setPerms(list);
      return list;
    } catch (e) {
      // Keep the last known permissions instead of replacing them with [].
      setError(e);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    if (cache) { setPerms(cache); setLoading(false); return () => {}; }
    setLoading(true);
    fetchFleetPermissions()
      .then((list) => { if (alive) { setPerms(list); setError(null); } })
      .catch((e) => { if (alive) setError(e); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const can = (key) => perms.includes(key);
  const canAny = (...keys) => keys.some((k) => perms.includes(k));
  return { perms, can, canAny, loading, error, reload };
}

export function clearFleetPermissionCache() { cache = null; inflight = null; }
export default useFleetPermissions;
