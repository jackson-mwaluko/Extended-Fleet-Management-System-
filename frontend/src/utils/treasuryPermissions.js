import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

// Treasury access is grant-based on the server (not role-based), so we fetch the
// caller's effective permissions rather than deriving them from their role.
let cache = null;
let inflight = null;

export function useTreasuryPermissions() {
  const [perms, setPerms] = useState(cache || []);
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    let alive = true;
    if (cache) { setPerms(cache); setLoading(false); return () => {}; }
    inflight = inflight || api.get('/treasury/permissions/me').then((r) => r.data?.data?.permissions || []).catch(() => []);
    inflight.then((list) => { cache = list; if (alive) { setPerms(list); setLoading(false); } });
    return () => { alive = false; };
  }, []);

  const can = (key) => perms.includes(key);
  const canAny = (...keys) => keys.some((k) => perms.includes(k));
  return { perms, can, canAny, loading };
}

export function clearTreasuryPermissionCache() { cache = null; inflight = null; }

export default useTreasuryPermissions;
