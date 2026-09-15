import { useMemo } from 'react';
import { NAV } from '../components/layout/navConfig.js';
import { useAuth } from '../context/AuthContext.jsx';
import { usePermissions } from './permissions.js';
import { useTreasuryPermissions } from './treasuryPermissions.js';
import { useFleetPermissions } from './fleetPermissions.js';
import { usePayrollPermissions } from './payrollPermissions.js';
import { isModuleEnabled, isModuleInRoleFocus, moduleForNavEntry, moduleForPath } from './moduleAccess.js';

// Focused users get a readable fixed sidebar; cross-functional management and
// Super Admin keep the collapsible navigation rail.
export const COMPLEX_NAV_MODULE_THRESHOLD = 3;

// Some roles work inside one or two modules all day and shouldn't have to
// scroll past unrelated ones to reach them. This reorders the sidebar's
// module groups for just those roles — everyone else keeps the default order.
const GROUP_PRIORITY = {
  OPERATIONS_MANAGER: ['Fleet and Transport', 'Compliance'],
  TRANSPORT_MANAGER: ['Fleet and Transport', 'Compliance'],
};

const MODULE_DASHBOARD_PATHS = new Set([
  '/ict', '/sheq', '/hr/dashboard', '/payroll', '/management/dashboard',
  '/attendance/dashboard', '/treasury', '/fleet', '/workshop', '/compliance',
]);

export const isModuleDashboardItem = (item) => item?.moduleDashboard === true || MODULE_DASHBOARD_PATHS.has(item?.path);

export function useNavigationExperience() {
  const { user, moduleVisibility } = useAuth();
  const { can, canAny } = usePermissions();
  const { can: canTreasury } = useTreasuryPermissions();
  const { can: canFleet } = useFleetPermissions();
  const { can: canPayroll } = usePayrollPermissions();

  return useMemo(() => {
    const hrPermissions = new Set(user?.hrPermissions || []);
    const canHr = (permission) => user?.role === 'SUPER_ADMIN' || hrPermissions.has(permission);
    const isStaff = ['ICT_TECHNICIAN', 'ICT_ADMIN'].includes(user?.role)
      || canAny('ict.dashboard.view', 'ict.ticket.view', 'ict.asset.view', 'ict.asset.manage', 'ict.inventory.manage');
    const isSuperAdmin = user?.role === 'SUPER_ADMIN';

    // Module subscription hiding now applies to EVERY role, including Super
    // Admin: when a module is switched off in Settings it disappears from the
    // sidebar for everyone. Governance essentials (Settings, Users, Companies,
    // My Workspace) are not module-mapped, so Super Admin can always re-enable a
    // module afterwards.
    const itemModuleEnabled = (it) => {
      const moduleKey = moduleForPath(it?.path || '');
      return isModuleEnabled(moduleVisibility, moduleKey);
    };

    const visible = (it) => itemModuleEnabled(it)
      && (!it.hideForStaff || !isStaff)
      && (!it.hideForRoles || !it.hideForRoles.includes(user?.role))
      && (!it.roles || it.roles.includes(user?.role))
      && (!it.hrPerm || canHr(it.hrPerm))
      && (!it.hrAnyPerm || it.hrAnyPerm.some((permission) => canHr(permission)))
      && (!it.permission || can(it.permission))
      && (!it.anyPermission || canAny(...it.anyPermission))
      && (!it.perm || canTreasury(it.perm))
      && (!it.fleetPerm || canFleet(it.fleetPerm))
      && (!it.fleetAnyPerm || it.fleetAnyPerm.some((permission) => canFleet(permission)))
      && (!it.payrollPerm || canPayroll(it.payrollPerm))
      && (!it.payrollAnyPerm || it.payrollAnyPerm.some((permission) => canPayroll(permission)));

    const entryEnabled = (entry) => {
      if (entry.group === 'My Workspace') return true;
      const moduleKey = moduleForNavEntry(entry);
      if (user?.role === 'TRANSPORT_COORDINATOR' && entry.group === 'Workshop and Maintenance') return isModuleEnabled(moduleVisibility, moduleKey);
      // Super Admin still ignores role focus (they oversee every function) but a
      // module that has been switched off is hidden from them as well.
      if (isSuperAdmin) return isModuleEnabled(moduleVisibility, moduleKey);
      return isModuleEnabled(moduleVisibility, moduleKey) && isModuleInRoleFocus(user, moduleKey);
    };

    const filteredNav = NAV.map((entry) => {
      if (user?.role === 'TRANSPORT_COORDINATOR' && entry.group && !['My Workspace', 'Workshop and Maintenance'].includes(entry.group)) return null;
      // Drivers get one home (My Dashboard/My Truck): the full Fleet and
      // Transport register is a TC/management surface, not a driver one.
      if (user?.role === 'DRIVER' && entry.group === 'Fleet and Transport') return null;
      if (!entryEnabled(entry)) return null;
      if (entry.group) {
        const children = entry.children
          .map((section) => ({
            ...section,
            items: section.items.filter((item) => visible(item)
              && (user?.role !== 'TRANSPORT_COORDINATOR' || entry.group !== 'Workshop and Maintenance' || item.path === '/workshop/issues')
              && (isSuperAdmin || item.path === '/' || !isModuleDashboardItem(item) || item.focusedDashboard === true)),
          }))
          .filter((section) => section.items.length);
        return children.length ? { ...entry, children } : null;
      }
      const items = entry.items.filter((item) => visible(item)
        && (isSuperAdmin || item.path === '/' || !isModuleDashboardItem(item) || item.focusedDashboard === true));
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
  }, [user, moduleVisibility, can, canAny, canTreasury, canFleet, canPayroll]);
}

export default useNavigationExperience;
