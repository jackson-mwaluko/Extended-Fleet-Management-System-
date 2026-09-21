-- FleetRolePermissionOverride: admin-editable overrides of the hardcoded
-- FLEET_ROLE_BUNDLES defaults, edited via the Role Permission Matrix. A role
-- with no rows here keeps using its hardcoded default bundle, so this table
-- starts empty and changes nothing until an admin edits a role.
CREATE TABLE "FleetRolePermissionOverride" (
    "id" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "permission" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FleetRolePermissionOverride_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FleetRolePermissionOverride_role_permission_key" ON "FleetRolePermissionOverride"("role", "permission");

CREATE INDEX "FleetRolePermissionOverride_role_idx" ON "FleetRolePermissionOverride"("role");
