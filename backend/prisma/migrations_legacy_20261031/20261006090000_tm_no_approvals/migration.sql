-- All Fleet approvals now rest with the Operations Manager. Remove the approval
-- keys from existing Transport Manager users and from any Role Permission
-- Matrix override for the TRANSPORT_MANAGER bundle. Keep in sync with
-- TM_REMOVED_APPROVAL_KEYS in src/config/fleetPermissions.js.
UPDATE "FleetAccessGrant"
SET "isActive" = false, "updatedAt" = NOW()
WHERE "isActive" = true
  AND "permission" IN (
    'fleet.trip.approve', 'fleet.trip.offer', 'fleet.route.overstay.manage',
    'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.mileage.review', 'fleet.expense.review',
    'fleet.fine.review', 'fleet.fine.manage', 'fleet.logbook.verify', 'fleet.logbook.authorize',
    'fleet.compliance.review', 'fleet.compliance.close', 'fleet.compliance.reopen'
  )
  AND "userId" IN (SELECT "id" FROM "User" WHERE "role" = 'TRANSPORT_MANAGER');

UPDATE "FleetRolePermissionOverride"
SET "enabled" = false, "updatedAt" = NOW()
WHERE "role" = 'TRANSPORT_MANAGER'
  AND "permission" IN (
    'fleet.trip.approve', 'fleet.trip.offer', 'fleet.route.overstay.manage',
    'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.mileage.review', 'fleet.expense.review',
    'fleet.fine.review', 'fleet.fine.manage', 'fleet.logbook.verify', 'fleet.logbook.authorize',
    'fleet.compliance.review', 'fleet.compliance.close', 'fleet.compliance.reopen'
  );
