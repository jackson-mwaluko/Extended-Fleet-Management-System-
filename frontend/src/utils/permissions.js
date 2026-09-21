import { useMemo } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

// Dynamic-access hook consuming the Phase-1 fields now returned by /api/auth/me
// (permissions[], companyAccess, authorities[]). This is the building block that
// Phases 2–4 use to replace minRole in the sidebar, routes and dashboards.
//
// Frontend checks are for USABILITY only — every API independently enforces
// permission, company scope and approval authority on the backend.
export function usePermissions() {
  const { user } = useAuth() ?? {};

  return useMemo(() => {
    const perms = new Set(user?.permissions || []);
    const wildcard = perms.has('*')
      || ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role);
    const authorities = user?.authorities || [];
    const access = user?.companyAccess || { companyIds: [], showSwitcher: false, group: false, primaryCompanyId: null };

    const can = (code) => wildcard || perms.has(code);
    const canAny = (...codes) => wildcard || codes.some((c) => perms.has(c));
    const canAll = (...codes) => wildcard || codes.every((c) => perms.has(c));

    // Authority is NEVER satisfied by the wildcard — approval power is explicit.
    const hasAuthority = (type, companyId) => authorities.some((a) => a.authorityType === type && a.status === 'ACTIVE'
      && (!companyId || a.companyId === companyId)
      && (!a.effectiveFrom || new Date(a.effectiveFrom) <= new Date())
      && (!a.effectiveTo || new Date(a.effectiveTo) >= new Date()));

    return {
      permissions: perms,
      can, canAny, canAll, hasAuthority,
      companyIds: access.companyIds || [],
      showCompanySwitcher: !!access.showSwitcher,
      isGroupUser: !!access.group,
      primaryCompanyId: access.primaryCompanyId,
    };
  }, [user]);
}

export default usePermissions;
