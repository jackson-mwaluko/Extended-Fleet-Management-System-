-- Separate company-level handover ceiling.
ALTER TABLE "FleetSetting"
ADD COLUMN IF NOT EXISTS "maxHandoverTrucksPerCoordinator" INTEGER;

-- Optional per-Transport-Coordinator capacity overrides.
CREATE TABLE IF NOT EXISTS "FleetCoordinatorCapacity" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "coordinatorId" TEXT NOT NULL,
  "maxTrucks" INTEGER,
  "maxHandoverTrucks" INTEGER,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetCoordinatorCapacity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "FleetCoordinatorCapacity_companyId_coordinatorId_key"
ON "FleetCoordinatorCapacity"("companyId", "coordinatorId");

CREATE INDEX IF NOT EXISTS "FleetCoordinatorCapacity_companyId_idx"
ON "FleetCoordinatorCapacity"("companyId");

CREATE INDEX IF NOT EXISTS "FleetCoordinatorCapacity_coordinatorId_idx"
ON "FleetCoordinatorCapacity"("coordinatorId");
