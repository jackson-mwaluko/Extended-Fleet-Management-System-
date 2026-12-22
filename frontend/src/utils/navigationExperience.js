import { useMemo } from 'react';
import { useFleetFeatures } from './fleetFeatures.js';
import { useOfficeFeatures } from './officeFeatures.js';
import { NAV } from '../components/layout/navConfig.js';
import { useAuth } from '../context/AuthContext.jsx';
import { usePermissions } from './permissions.js';
import { useFleetPermissions } from './fleetPermissions.js';
import { canOpenNavItem } from './navAccess.js';
import { usePayrollPermissions } from './payrollPermissions.js';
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

/*
 * A department manager has ONE dashboard: their module's own, shown as "My
 * Dashboard" in My Workspace (see pages/Dashboard.jsx). The same page listed
 * again under the module would be a second door to the same room, so that
 * entry is left out of their sidebar. Pages nested inside it are kept and
 * come back as rows of their own.
 */
export const MANAGER_HOME_DASHBOARD = {
  TRANSPORT_MANAGER: '/fleet',
  OPERATIONS_MANAGER: '/fleet',
  COMPLIANCE_MANAGER: '/compliance',
  COMPLIANCE_OFFICER: '/compliance',
  SHEQ_MANAGER: '/sheq',
  PROCUREMENT_MANAGER: '/stores',
  PROCUREMENT_OFFICER: '/stores',
  PROCUREMENT_TRAINEE: '/stores',
  FUEL_MANAGER: '/fuel',
  FUEL_OFFICER: '/fuel',
  FUEL_ASSISTANT: '/fuel',
};

export function useNavigationExperience() {
  const { user, moduleVisibility } = useAuth();
  const { can, canAny } = usePermissions();
  const { can: canFleet, loading: fleetPermLoading } = useFleetPermissions(user);
  const hrOn = Boolean(user) && isModuleEnabled(moduleVisibility, 'hr');
  const { perms: payrollGrants, loading: payrollLoading } = usePayrollPermissions({ enabled: hrOn });
  const payrollPerms = payrollLoading ? null : payrollGrants;
  // Switches like the Compliance review stage: an item tied to one shows only while it is on.
  const features = useFleetFeatures(Boolean(user));
  // E-Office parts a company switched off in E-Office Settings.
  const officeFeatures = useOfficeFeatures(Boolean(user) && isModuleEnabled(moduleVisibility, 'documents'));

  return useMemo(() => {
    const isStaff = ['ICT_TECHNICIAN', 'ICT_ADMIN'].includes(user?.role)
      || canAny('ict.dashboard.view', 'ict.ticket.view', 'ict.asset.view', 'ict.asset.manage', 'ict.inventory.manage');
    const isSuperAdmin = user?.role === 'SUPER_ADMIN';
    const isTransportCoordinator = user?.role === 'TRANSPORT_COORDINATOR';
    const hasCargoDuty = canFleet('fleet.cargo.loading.all') || canFleet('fleet.cargo.offloading.all');
    const isExecutive = ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role);

    const itemModuleEnabled = (it) => {
      const moduleKey = moduleForPath(it?.path || '');
      return isModuleEnabled(moduleVisibility, moduleKey);
    };

    const ownDashboard = MANAGER_HOME_DASHBOARD[user?.role] || null;

    const visible = (it) => itemModuleEnabled(it)
      && (!ownDashboard || it.path !== ownDashboard)
      && (!it.hideForStaff || !isStaff)
      && (!it.hideForRoles || !it.hideForRoles.includes(user?.role))
      && (!it.feature || features?.[it.feature] !== false)
      && (!it.officeFeature || officeFeatures?.[it.officeFeature] !== false)
      && canOpenNavItem(it, { user, can, canAny, canFleet, payrollPerms });

    // A row can belong to a module its group does not (Governance rows under Settings).
    const moduleAllowed = (moduleKey) => (isSuperAdmin
      ? isModuleEnabled(moduleVisibility, moduleKey)
      : isModuleEnabled(moduleVisibility, moduleKey) && isModuleInRoleFocus(user, moduleKey));

    const entryEnabled = (entry) => {
      if (entry.group === 'My Workspace') return true;
      const moduleKey = moduleForNavEntry(entry);
      if (isTransportCoordinator && entry.group === 'Workshop and Maintenance') return isModuleEnabled(moduleVisibility, moduleKey);
      if (entry.group === 'Fleet and Transport' && (hasCargoDuty || isTransportCoordinator)) return isModuleEnabled(moduleVisibility, moduleKey);
      if (isSuperAdmin) return isModuleEnabled(moduleVisibility, moduleKey);
      return isModuleEnabled(moduleVisibility, moduleKey) && isModuleInRoleFocus(user, moduleKey);
    };

    const filteredNav = NAV.map((entry) => {
      if (isTransportCoordinator && entry.group && !['My Workspace', 'Workshop and Maintenance', 'Fleet and Transport', 'Fuel', 'E-Office', 'Settings'].includes(entry.group)) return null;
      // Drivers work from their own workspace (and the mobile app), not the Fleet or Fuel desks.
      if (user?.role === 'DRIVER' && ['Fleet and Transport', 'Fuel'].includes(entry.group)) return null;
      if (!entryEnabled(entry)) return null;
      if (entry.group) {
        const restrictToCargoDuty = entry.group === 'Fleet and Transport' && hasCargoDuty
          && !isTransportCoordinator && !isModuleInRoleFocus(user, moduleForNavEntry(entry));
        const keepItem = (item) => visible(item)
          && (!item.module || moduleAllowed(item.module))
          && (!isTransportCoordinator || entry.group !== 'Workshop and Maintenance' || item.path === '/workshop/issues')
          && (!restrictToCargoDuty
            // Loading and offloading are both done from the one Trips board.
            || (item.path === '/fleet/trips' && hasCargoDuty))
          && (isExecutive || item.path === '/' || !isModuleDashboardItem(item) || item.focusedDashboard === true);
        // Related pages stay inside the parent. If the parent itself is hidden,
        // those pages come back as their own sidebar rows.
        const place = (item) => {
          const nested = (item.inside || []).flatMap(place);
          // roleLabels: the same page named for a role (a coordinator's "Drivers").
          if (keepItem(item)) return [{ ...item, label: item.roleLabels?.[user?.role] || item.label, inside: nested }];
          return nested;
        };
        const children = entry.children
          .map((section) => ({ ...section, items: section.items.flatMap(place) }))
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
  }, [user, moduleVisibility, can, canAny, canFleet, fleetPermLoading, features, officeFeatures, payrollPerms]);
}

export default useNavigationExperience;
