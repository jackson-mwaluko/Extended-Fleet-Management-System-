import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, setAccessToken, requestRefresh, saveRefreshToken, clearRefreshToken, applyDefaultActingCompany, setActingCompany, syncActingCompanyFocus } from '../api/client.js';
import { clearFleetPermissionCache } from '../utils/fleetPermissions.js';
import { clearTreasuryPermissionCache } from '../utils/treasuryPermissions.js';
import { clearPayrollPermissionCache } from '../utils/payrollPermissions.js';

const AuthContext = createContext(null);
const DEFAULT_MODULE_VISIBILITY = { fleet: true, compliance: true, workshop: true, sheq: true, ict: true, peoplePayroll: true, treasury: true, governance: true };
export const useAuth = () => useContext(AuthContext);

const ROLE_RANK = {
  EMPLOYEE: 1, DRIVER: 1, DEPARTMENT_MANAGER: 2, SHEQ_OFFICER: 2, ICT_TECHNICIAN: 3, TREASURY: 3, TRANSPORT_COORDINATOR: 1, HR_MANAGER: 4, FINANCE_MANAGER: 4, FINANCE_ASSISTANT: 3, GENERAL_MANAGER: 4, SHEQ_MANAGER: 4, ICT_ADMIN: 4, TRANSPORT_MANAGER: 1, OPERATIONS_MANAGER: 1, GCFO: 5, GCEO: 5, SUPER_ADMIN: 6,
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [moduleVisibility, setModuleVisibility] = useState(DEFAULT_MODULE_VISIBILITY);
  const [loading, setLoading] = useState(true);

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
        await syncActingCompanyFocus();
        setUser(me.data.data);
        await refreshModuleVisibility();
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshModuleVisibility]);

  const login = useCallback(async (email, password) => {
    clearFleetPermissionCache();
    clearTreasuryPermissionCache();
    clearPayrollPermissionCache();
    const { data } = await api.post('/auth/login', { email, password }, { _silent: true });
    setAccessToken(data.data.accessToken);
    if (data.data.refreshToken) saveRefreshToken(data.data.refreshToken);

    // The compact login payload contains the legacy role but not the dynamic
    // permission/company-access fields used by the consolidated sidebar. Load
    // the same complete profile used during session restore before navigating.
    let signedInUser = data.data.user;
    try {
      const me = await api.get('/auth/me', { _silent: true });
      signedInUser = me.data.data;
    } catch { /* keep the successful login; protected APIs still enforce access */ }

    applyDefaultActingCompany(signedInUser);
    await syncActingCompanyFocus();
    setUser(signedInUser);
    await refreshModuleVisibility();
    return signedInUser;
  }, [refreshModuleVisibility]);

  const logout = useCallback(async () => {
    try { await api.post('/auth/logout'); } catch { /* ignore */ }
    setAccessToken(null);
    clearRefreshToken();
    setActingCompany(null);
    clearFleetPermissionCache();
    clearTreasuryPermissionCache();
    clearPayrollPermissionCache();
    setUser(null);
    setModuleVisibility(DEFAULT_MODULE_VISIBILITY);
  }, []);

  // Merge in fresh fields after a profile edit / avatar change, without a full reload.
  const updateUser = useCallback((patch) => {
    setUser((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  // Re-fetch the full profile from the server (e.g. after navigating to My Profile).
  const refreshUser = useCallback(async () => {
    try {
      const { data } = await api.get('/auth/me');
      setUser(data.data);
      await refreshModuleVisibility();
      return data.data;
    } catch {
      return null;
    }
  }, [refreshModuleVisibility]);

  // Role check: does the current user meet at least the given role rank?
  const hasRole = useCallback(
    (minRole) => !!user && ROLE_RANK[user.role] >= ROLE_RANK[minRole],
    [user]
  );

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, hasRole, updateUser, refreshUser, moduleVisibility, refreshModuleVisibility }}>
      {children}
    </AuthContext.Provider>
  );
}
