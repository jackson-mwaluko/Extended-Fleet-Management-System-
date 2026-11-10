-- Repairs drift between schema.prisma and the database. Two objects were added
-- to the schema without a migration ever creating them, and because the
-- migrations they shipped alongside were recorded as applied, `migrate deploy`
-- reported "no pending migrations" while the objects were absent.
--
-- 1. DriverProfile.hrEmployeeCode — added next to driver_status_hr_ownership,
--    which only altered DriverStatusHistory. The generated client selects every
--    column on a bare findMany, so each DriverProfile read failed with
--    "column DriverProfile.hrEmployeeCode does not exist" — the 500 on
--    /api/fleet/compliance/dashboard, and the same on the driver register.
--
-- 2. FleetUnregisteredAsset — the unregistered-assets list, the bulk-import
--    upsert and the registry all query this table.
--
-- Everything here is idempotent, so it is safe on an environment that already
-- has some of it.

-- AlterTable
ALTER TABLE "DriverProfile" ADD COLUMN IF NOT EXISTS "hrEmployeeCode" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "FleetUnregisteredAsset" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "ownerType" TEXT NOT NULL,
    "registrationNumber" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,

    CONSTRAINT "FleetUnregisteredAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FleetUnregisteredAsset_companyId_resolvedAt_idx" ON "FleetUnregisteredAsset"("companyId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "FleetUnregisteredAsset_companyId_ownerType_registrationNumb_key" ON "FleetUnregisteredAsset"("companyId", "ownerType", "registrationNumber");

-- RenameIndex
-- Postgres truncated these two index names at 63 characters when they were
-- created, so they no longer match what Prisma expects. Renaming clears the
-- drift; guarded because the rename fails outright if the source is absent.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'ServiceReport_status_slaAckBy_slaAckRemindedAt_slaAckEscalatedA')
     AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'ServiceReport_status_slaAckBy_slaAckRemindedAt_slaAckEscala_idx') THEN
    ALTER INDEX "ServiceReport_status_slaAckBy_slaAckRemindedAt_slaAckEscalatedA"
      RENAME TO "ServiceReport_status_slaAckBy_slaAckRemindedAt_slaAckEscala_idx";
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'ServiceReport_status_slaResolveBy_slaResolveRemindedAt_slaResol')
     AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'ServiceReport_status_slaResolveBy_slaResolveRemindedAt_slaR_idx') THEN
    ALTER INDEX "ServiceReport_status_slaResolveBy_slaResolveRemindedAt_slaResol"
      RENAME TO "ServiceReport_status_slaResolveBy_slaResolveRemindedAt_slaR_idx";
  END IF;
END $$;
