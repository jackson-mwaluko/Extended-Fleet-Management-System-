import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';

// Payroll access is grant-based on the server (not role-based), so we fetch the
// caller's effective permissions rather than deriving them from their role.
let cache = null;
const NONE = [];
let inflight = null;

// enabled: false skips the request (e.g. the HR module is off) and reports none.
export function usePayrollPermissions({ enabled = true } = {}) {
  const [perms, setPerms] = useState(cache || []);
  const [loading, setLoading] = useState(enabled && !cache);

  useEffect(() => {
    let alive = true;
    if (!enabled) { setLoading(false); return () => {}; }
    if (cache) { setPerms(cache); setLoading(false); return () => {}; }
    inflight = inflight || api.get('/payroll/permissions/me', { _silent: true }).then((r) => r.data?.data?.permissions || []).catch(() => []);
    inflight.then((list) => { cache = list; if (alive) { setPerms(list); setLoading(false); } });
    return () => { alive = false; };
  }, [enabled]);

  const list = enabled ? perms : NONE;
  const can = useCallback((key) => list.includes(key), [list]);
  return { perms: list, can, loading };
}

export function clearPayrollPermissionCache() { cache = null; inflight = null; }

export default usePayrollPermissions;
