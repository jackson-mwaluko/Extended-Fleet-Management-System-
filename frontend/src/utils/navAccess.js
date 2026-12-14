import { hasHrPermission } from './hrPermissions.js';

// Shared by navigation and direct-route guards. Never relax checks while loading.
// payrollPerms: the caller's payroll grants; null while loading hides payroll
// items. Route guards leave it out: payroll pages carry their own grant gate.
export function canOpenNavItem(item, { user, can, canAny, canFleet, payrollPerms }) {
  // storeKeepers: a page also open to whoever keeps a store, whatever their role.
  return (!item.roles || item.roles.includes(user?.role) || (item.storeKeepers && user?.storeKeeper === true))
    && (!item.executiveGroupOnly || !['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role) || user?.companyAccess?.group === true)
    && (!item.permission || can(item.permission))
    && (!item.anyPermission || canAny(...item.anyPermission))
    && (!item.executivePermission || !['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role) || can(item.executivePermission))
    && (!item.fleetPerm || canFleet(item.fleetPerm))
    && (!item.fleetAnyPerm || item.fleetAnyPerm.some(canFleet))
    // Either a fleet grant or a role (e.g. Fuel pages: fuel grants, or finance roles).
    && (!item.fleetPermOrRole || item.fleetPermOrRole.roles.includes(user?.role) || item.fleetPermOrRole.perms.some(canFleet))
    // HR permissions come with the signed-in user (/auth/me hrPermissions), so there is no loading state.
    && (!item.hrPerm || hasHrPermission(user, item.hrPerm))
    && (!item.hrAnyPerm || item.hrAnyPerm.some((key) => hasHrPermission(user, key)))
    && (!item.payrollAnyPerm || payrollPerms === undefined || (Array.isArray(payrollPerms) && item.payrollAnyPerm.some((key) => payrollPerms.includes(key))));
}
