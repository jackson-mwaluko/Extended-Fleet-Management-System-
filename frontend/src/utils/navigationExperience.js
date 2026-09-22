import { useMemo } from 'react';
import { NAV } from '../components/layout/navConfig.js';
import { useAuth } from '../context/AuthContext.jsx';
import { usePermissions } from './permissions.js';
import { useFleetPermissions } from './fleetPermissions.js';
import { isModuleEnabled, isModuleInRoleFocus, moduleForNavEntry, moduleForPath } from './moduleAccess.js';

export const COMPLEX_NAV_MODULE_THRESHOLD = 3;

const GROUP_PRIORITY = {
  OPERATIONS_MANAGER: ['Fleet and Transport', 'Compliance'],
  TRANSPORT_MANAGER: ['Fleet and Transport', 'Compliance'],
};

const MODULE_DASHBOARD_PATHS = new Set([
  '/ict', '/sheq', '/fleet', '/workshop', '/compliance',
]);

export const isModuleDashboardItem = (item) => item?.moduleDashboard === true || MODULE_DASHBOARD_PATHS.has(item?.path);

export function useNavigationExperience() {
  const { user, moduleVisibility } = useAuth();
  const { can, canAny } = usePermissions();
  const { can: canFleet, loading: fleetPermLoading } = useFleetPermissions(user);

  return useMemo(() => {
    const isStaff = ['ICT_TECHNICIAN', 'ICT_ADMIN'].includes(user?.role)
      || canAny('ict.dashboard.view', 'ict.ticket.view', 'ict.asset.view', 'ict.asset.manage', 'ict.inventory.manage');
    const isSuperAdmin = user?.role === 'SUPER_ADMIN';
    const isTransportCoordinator = user?.role === 'TRANSPORT_COORDINATOR';
    const hasCargoDuty = canFleet('fleet.cargo.loading.all') || canFleet('fleet.cargo.offloading.all');
    const isExecutive = ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role);
    const permissionsPending = !Array.isArray(user?.permissions);
    const relaxPermissions = isExecutive
      || permissionsPending
      || (fleetPermLoading && Array.isArray(user?.fleetPermissions) && user.fleetPermissions.length);

    const itemModuleEnabled = (it) => {
      const moduleKey = moduleForPath(it?.path || '');
      return isModuleEnabled(moduleVisibility, moduleKey);
    };

    const visible = (it) => itemModuleEnabled(it)
      && (!it.hideForStaff || !isStaff)
      && (!it.hideForRoles || !it.hideForRoles.includes(user?.role))
      && (!it.roles || it.roles.includes(user?.role))
      && (relaxPermissions || !it.permission || can(it.permission))
      && (relaxPermissions || !it.anyPermission || canAny(...it.anyPermission))
      && (relaxPermissions || !it.fleetPerm || canFleet(it.fleetPerm))
      && (relaxPermissions || !it.fleetAnyPerm || it.fleetAnyPerm.some((permission) => canFleet(permission)));

    const entryEnabled = (entry) => {
      if (entry.group === 'My Workspace') return true;
      const moduleKey = moduleForNavEntry(entry);
      if (isTransportCoordinator && entry.group === 'Workshop and Maintenance') return isModuleEnabled(moduleVisibility, moduleKey);
      if (entry.group === 'Fleet and Transport' && hasCargoDuty) return isModuleEnabled(moduleVisibility, moduleKey);
      if (isSuperAdmin) return isModuleEnabled(moduleVisibility, moduleKey);
      return isModuleEnabled(moduleVisibility, moduleKey) && isModuleInRoleFocus(user, moduleKey);
    };

    const filteredNav = NAV.map((entry) => {
      if (isTransportCoordinator && entry.group && !['My Workspace', 'Workshop and Maintenance'].includes(entry.group)
        && !(entry.group === 'Fleet and Transport' && hasCargoDuty)) return null;
      if (user?.role === 'DRIVER' && entry.group === 'Fleet and Transport') return null;
      if (!entryEnabled(entry)) return null;
      if (entry.group) {
        const restrictToCargoDuty = entry.group === 'Fleet and Transport' && hasCargoDuty
          && (isTransportCoordinator || !isModuleInRoleFocus(user, moduleForNavEntry(entry)));
        const children = entry.children
          .map((section) => ({
            ...section,
            items: section.items.filter((item) => visible(item)
              && (!isTransportCoordinator || entry.group !== 'Workshop and Maintenance' || item.path === '/workshop/issues')
              && (!restrictToCargoDuty
                || (item.path === '/fleet/cargo/loading' && canFleet('fleet.cargo.loading.all'))
                || (item.path === '/fleet/cargo/offloading' && canFleet('fleet.cargo.offloading.all')))
              && (isExecutive || item.path === '/' || !isModuleDashboardItem(item) || item.focusedDashboard === true)),
          }))
          .filter((section) => section.items.length);
        return children.length ? { ...entry, children } : null;
      }
      const items = entry.items.filter((item) => visible(item)
        && (isExecutive || item.path === '/' || !isModuleDashboardItem(item) || item.focusedDashboard === true));
      return items.length ? { ...entry, items } : null;
    }).filter(Boolean);

    const groupPriority = GROUP_PRIORITY[user?.role];
    if (groupPriority) {
      const rank = (entry) => {
        if (entry.group === 'My Workspace') return -1;
        const idx = groupPriority.indexOf(entry.group);
        return idx === -1 ? groupPriority.length : idx;
      };
      filteredNav.sort((a, b) => rank(a) - rank(b));
    }

    const moduleGroups = filteredNav.filter((entry) => entry.group && entry.group !== 'My Workspace');
    const moduleCount = moduleGroups.length;
    const complexNavigation = isSuperAdmin || moduleCount > COMPLEX_NAV_MODULE_THRESHOLD;

    return {
      filteredNav,
      moduleGroups,
      moduleCount,
      complexNavigation,
      simpleNavigation: !complexNavigation,
      isSuperAdmin,
      isStaff,
    };
  }, [user, moduleVisibility, can, canAny, canFleet, fleetPermLoading]);
}

export default useNavigationExperience;
