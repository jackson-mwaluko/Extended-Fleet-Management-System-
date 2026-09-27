import { useCallback, useEffect, useState } from 'react';
import { api, getActingCompany } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

const cache = new Map();
const inflight = new Map();
let generation = 0;
async function fetchPermissions(key) {
  if (cache.has(key)) return cache.get(key);
  if (!inflight.has(key)) {
    const version = generation;
    const request = api.get('/fleet/permissions/me', { _silent: true }).then((r) => {
      const list = Array.isArray(r.data?.data) ? r.data.data : [];
      if (version === generation) cache.set(key, list);
      return list;
    }).finally(() => { if (version === generation) inflight.delete(key); });
    inflight.set(key, request);
  }
  return inflight.get(key);
}

export function useFleetPermissions(suppliedUser = null) {
  const { user: signedInUser } = useAuth();
  const user = suppliedUser || signedInUser;
  const company = getActingCompany();
  const key = user?.id ? user.id + ':' + (company || 'GLOBAL') : null;
  const bootstrap = !company && Array.isArray(user?.fleetPermissions) ? user.fleetPermissions : null;
  const [state, setState] = useState({ key: null, permissions: [], error: null });
  const [revision, setRevision] = useState(0);
  const current = state.key === key ? state : null;
  const permissions = key ? cache.get(key) || current?.permissions || bootstrap || [] : [];
  const loading = !!key && !cache.has(key) && !current && !bootstrap;

  useEffect(() => {
    if (!key) return undefined;
    let active = true;
    const version = generation;
    fetchPermissions(key).then((list) => {
      if (active && version === generation) setState({ key, permissions: list, error: null });
    }).catch((error) => {
      if (active && version === generation) setState({ key, permissions: [], error });
    });
    return () => { active = false; };
  }, [key, revision, user?.fleetPermissions]);

  const reload = useCallback(async () => {
    clearFleetPermissionCache();
    setState({ key: null, permissions: [], error: null });
    setRevision((value) => value + 1);
    if (!key) return [];
    try { return await fetchPermissions(key); } catch { return null; }
  }, [key]);
  const superFleet = user?.role === 'SUPER_ADMIN';
  const can = (permission) => superFleet || permissions.includes(permission);
  const canAny = (...keys) => keys.some(can);
  return { perms: permissions, can, canAny, loading, error: current?.error || null, reload };
}

export function clearFleetPermissionCache() { generation += 1; cache.clear(); inflight.clear(); }
export default useFleetPermissions;
