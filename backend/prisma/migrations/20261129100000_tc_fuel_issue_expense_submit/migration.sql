-- Transport Coordinators issue fuel and record trip expenses (weighbridge,
-- tolls, border fees, other charges) on their own trucks.
--
-- New TC permissions come from the code default. A role that was ever edited
-- in the Role Permission Matrix reads only its saved rows, so add the two
-- permissions there too (enabled) unless an admin has already set them.
INSERT INTO "FleetRolePermissionOverride" ("id", "role", "permission", "enabled", "updatedById", "updatedAt", "createdAt")
SELECT 'tcperm_' || md5(random()::text || clock_timestamp()::text || p.permission), 'TRANSPORT_COORDINATOR', p.permission, true, 'system', NOW(), NOW()
FROM (VALUES ('fleet.fuel.issue'), ('fleet.expense.submit')) AS p(permission)
WHERE EXISTS (SELECT 1 FROM "FleetRolePermissionOverride" o WHERE o."role" = 'TRANSPORT_COORDINATOR')
  AND NOT EXISTS (SELECT 1 FROM "FleetRolePermissionOverride" o WHERE o."role" = 'TRANSPORT_COORDINATOR' AND o."permission" = p.permission)
ON CONFLICT ("role", "permission") DO NOTHING;
