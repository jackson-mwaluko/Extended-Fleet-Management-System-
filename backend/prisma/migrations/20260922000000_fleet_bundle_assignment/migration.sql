-- Tracks which named Fleet Access bundle a user was assigned, so editing a
-- bundle's permissions later can find and re-sync the people who hold it —
-- necessary for bundles that are not a real User.role (WORKSHOP_MANAGER,
-- COMPLIANCE_OFFICER, a custom assignable role, etc).
CREATE TABLE "FleetBundleAssignment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT,
    "bundle" TEXT NOT NULL,
    "assignedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FleetBundleAssignment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FleetBundleAssignment_userId_bundle_companyId_key" ON "FleetBundleAssignment"("userId", "bundle", "companyId");

CREATE INDEX "FleetBundleAssignment_bundle_idx" ON "FleetBundleAssignment"("bundle");
