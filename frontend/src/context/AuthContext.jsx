import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { startSessionLocation } from '../utils/sessionGeo.js';
import { uiUser } from '../utils/roleLadder.js';
import { api, setAccessToken, requestRefresh, saveRefreshToken, clearRefreshToken, applyDefaultActingCompany, setActingCompany, syncActingCompanyFocus } from '../api/client.js';
import { clearFleetPermissionCache } from '../utils/fleetPermissions.js';
import { clearApiCache } from '../api/useApiData.js';
import { prefetchPriorityRoutes } from '../utils/prefetchRoute.js';

const DEFAULT_MODULE_VISIBILITY = { fleet: true, compliance: true, workshop: true, sheq: true, ict: true, hr: false, treasury: false, governance: true, finance: true, fx: true, documents: true };
const EMPTY_AUTH = {
  user: null,
  loading: true,
  login: async () => null,
  logout: async () => {},
  hasRole: () => false,
  updateUser: () => {},
  refreshUser: async () => null,
  moduleVisibility: DEFAULT_MODULE_VISIBILITY,
  refreshModuleVisibility: async () => DEFAULT_MODULE_VISIBILITY,
  modulesReady: true,
};
const AuthContext = createContext(EMPTY_AUTH);
export const useAuth = () => useContext(AuthContext) ?? EMPTY_AUTH;

const ROLE_RANK = {
  WORKSHOP_MANAGER: 4, EMPLOYEE: 1, DRIVER: 1, DEPARTMENT_MANAGER: 2, SHEQ_OFFICER: 2, ICT_TECHNICIAN: 3, TREASURY: 3, TRANSPORT_COORDINATOR: 1, HR_MANAGER: 4, FINANCE_MANAGER: 4, FINANCE_OFFICER: 3, FINANCE_ASSISTANT: 3, GENERAL_MANAGER: 4, SHEQ_MANAGER: 4, ICT_ADMIN: 4, TRANSPORT_MANAGER: 1, OPERATIONS_MANAGER: 1, GCFO: 5, GCEO: 5, SUPER_ADMIN: 6,
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [moduleVisibility, setModuleVisibility] = useState(DEFAULT_MODULE_VISIBILITY);
  // False until the company's own module switches have arrived: the defaults
  // keep HR off, so deciding before then flashes "switched off" on HR pages.
  const [modulesReady, setModulesReady] = useState(false);
  const [loading, setLoading] = useState(true);
  // False while only the short /login profile is known: it has the role but not
  // the permission lists, so route guards wait instead of showing "no permission".
  const [profileReady, setProfileReady] = useState(true);

  // Signed in (or restored): read where the browser is for the activity log.
  useEffect(() => { if (user) startSessionLocation(); }, [user]);

  const refreshModuleVisibility = useCallback(async () => {
    try {
      const { data } = await api.get('/settings', { _silent: true });
      const modules = data?.data?.modules || {};
      const next = { ...DEFAULT_MODULE_VISIBILITY, ...modules };
      setModuleVisibility(next);
      return next;
    } catch {
      setModuleVisibility(DEFAULT_MODULE_VISIBILITY);
      return DEFAULT_MODULE_VISIBILITY;
    } finally {
      setModulesReady(true);
    }
  }, []);

  // Try to restore a session on first load via the refresh cookie.
  useEffect(() => {
    (async () => {
      try {
        const token = await requestRefresh();
        setAccessToken(token);
        const me = await api.get('/auth/me', { _silent: true });
        applyDefaultActingCompany(me.data.data);
        setUser(uiUser(me.data.data));
        prefetchPriorityRoutes(me.data.data?.role);
        // Restore the usable session as soon as its identity is known. Company
        // validation and module visibility can settle in the background.
        void Promise.allSettled([syncActingCompanyFocus(), refreshModuleVisibility()]);
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshModuleVisibility]);

  const login = useCallback(async (email, password) => {
    clearFleetPermissionCache();
    // Nothing the previous session cached may survive into this one.
    clearApiCache();
    const { data } = await api.post('/auth/login', { email, identifier: email, password }, { _silent: true });
    setAccessToken(data.data.accessToken);
    if (data.data.refreshToken) saveRefreshToken(data.data.refreshToken);

    // The compact login payload contains the legacy role but not the dynamic
    // permission/company-access fields used by the consolidated sidebar. Load
    // the same complete profile used during session restore before navigating.
    let signedInUser = data.data.user;
    // Set the safe default before the company check so a previous user's
    // stored focus cannot be sent along with this new session.
    applyDefaultActingCompany(signedInUser);
    // Enter immediately using the safe profile returned by /login. The rich
    // permission profile is only needed to refine navigation and can hydrate
    // after the route transition; holding navigation for it made a correct
    // password feel slow on high-latency database connections.
    const focusRequest = syncActingCompanyFocus();
    const moduleRequest = refreshModuleVisibility();
    setProfileReady(false);
    setUser(uiUser(signedInUser));
    prefetchPriorityRoutes(signedInUser?.role);
    void api.get('/auth/me', { _silent: true })
      .then((me) => {
        const completeUser = me.data?.data;
        if (!completeUser) return;
        applyDefaultActingCompany(completeUser);
        setUser(uiUser(completeUser));
      })
      .catch(() => {}) // protected APIs remain the source of enforcement
      .finally(() => setProfileReady(true));
    // These refine navigation/company selection but must never delay entry to
    // the dashboard. Single-company users are already focused synchronously
    // by applyDefaultActingCompany above.
    void Promise.allSettled([focusRequest, moduleRequest]);
    return signedInUser;
  }, [refreshModuleVisibility]);

  const logout = useCallback(async () => {
    try { await api.post('/auth/logout'); } catch { /* ignore */ }
    setAccessToken(null);
    clearRefreshToken();
    setActingCompany(null);
    clearFleetPermissionCache();
    clearApiCache();
    setUser(null);
    setProfileReady(true);
    setModuleVisibility(DEFAULT_MODULE_VISIBILITY);
    setModulesReady(false);
    try { window.dispatchEvent(new Event('fleetops:clear-toasts')); } catch { /* ignore */ }
  }, []);

  // Merge in fresh fields after a profile edit / avatar change, without a full reload.
  const updateUser = useCallback((patch) => {
    setUser((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  // Re-fetch the full profile from the server (e.g. after navigating to My Profile).
  const refreshUser = useCallback(async () => {
    try {
      const { data } = await api.get('/auth/me');
      clearFleetPermissionCache();
      setUser(uiUser(data.data));
      await refreshModuleVisibility();
      return data.data;
    } catch {
      return null;
    }
  }, [refreshModuleVisibility]);

  // Role check: does the current user meet at least the given role rank?
  const hasRole = useCallback(
    (minRole) => !!user && (['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user.role)
      ? ['EMPLOYEE', user.role].includes(minRole)
      : ROLE_RANK[user.role] >= ROLE_RANK[minRole]),
    [user]
  );

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, hasRole, updateUser, refreshUser, moduleVisibility, refreshModuleVisibility, modulesReady, profileReady }}>
      {children}
    </AuthContext.Provider>
  );
}
