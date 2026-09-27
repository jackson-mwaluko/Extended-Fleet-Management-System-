// Shared by navigation and direct-route guards. Never relax checks while loading.
export function canOpenNavItem(item, { user, can, canAny, canFleet }) {
  return (!item.roles || item.roles.includes(user?.role))
    && (!item.executiveGroupOnly || !['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role) || user?.companyAccess?.group === true)
    && (!item.permission || can(item.permission))
    && (!item.anyPermission || canAny(...item.anyPermission))
    && (!item.executivePermission || !['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role) || can(item.executivePermission))
    && (!item.fleetPerm || canFleet(item.fleetPerm))
    && (!item.fleetAnyPerm || item.fleetAnyPerm.some(canFleet));
}
