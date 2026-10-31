-- FLEET_ROLE_BUNDLES has admin-assignable bundle names (e.g. WORKSHOP_MANAGER,
-- FLEET_ADMINISTRATOR) that are not values of the Role enum, so the "role"
-- column must be plain text, not constrained to "Role". The table is new and
-- empty, so this is a clean type change with no data to migrate.
ALTER TABLE "FleetRolePermissionOverride" ALTER COLUMN "role" TYPE TEXT;
