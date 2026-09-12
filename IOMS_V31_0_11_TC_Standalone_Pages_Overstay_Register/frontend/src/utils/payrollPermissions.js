import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

// Payroll access is grant-based on the server (not role-based), so we fetch the
// caller's effective permissions rather than deriving them from their role.
let cache = null;
let inflight = null;

export function usePayrollPermissions() {
  const [perms, setPerms] = useState(cache || []);
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    let alive = true;
    if (cache) { setPerms(cache); setLoading(false); return () => {}; }
    inflight = inflight || api.get('/payroll/permissions/me').then((r) => r.data?.data?.permissions || []).catch(() => []);
    inflight.then((list) => { cache = list; if (alive) { setPerms(list); setLoading(false); } });
    return () => { alive = false; };
  }, []);

  const can = (key) => perms.includes(key);
  return { perms, can, loading };
}

export function clearPayrollPermissionCache() { cache = null; inflight = null; }

export default usePayrollPermissions;
