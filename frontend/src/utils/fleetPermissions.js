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

export function useFleetPermissions(user = null) {
  const bootstrap = Array.isArray(user?.fleetPermissions) ? user.fleetPermissions : [];
  const [perms, setPerms] = useState(cache || bootstrap);
  const [loading, setLoading] = useState(!cache && !bootstrap.length);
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
    if (bootstrap.length && !cache) {
      setPerms(bootstrap);
      setLoading(false);
    }
  }, [bootstrap]);

  useEffect(() => {
    let alive = true;
    if (cache) { setPerms(cache); setLoading(false); return () => {}; }
    if (bootstrap.length) { setLoading(false); return () => {}; }
    setLoading(true);
    fetchFleetPermissions()
      .then((list) => { if (alive) { setPerms(list); setError(null); } })
      .catch((e) => { if (alive) setError(e); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [bootstrap.length]);

  const superFleet = user?.role === 'SUPER_ADMIN';
  const can = (key) => superFleet || perms.includes(key);
  const canAny = (...keys) => superFleet || keys.some((k) => perms.includes(k));
  return { perms, can, canAny, loading, error, reload };
}

export function clearFleetPermissionCache() { cache = null; inflight = null; }
export default useFleetPermissions;
