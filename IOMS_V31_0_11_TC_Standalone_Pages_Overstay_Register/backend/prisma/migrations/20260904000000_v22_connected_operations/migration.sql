-- IOMS V22 Connected Operations & Control Tower
ALTER TABLE "Notification"
  ADD COLUMN IF NOT EXISTS "severity" TEXT NOT NULL DEFAULT 'INFO',
  ADD COLUMN IF NOT EXISTS "requiresAcknowledgement" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "acknowledgedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "acknowledgedById" TEXT,
  ADD COLUMN IF NOT EXISTS "escalatedAt" TIMESTAMP(3);

ALTER TABLE "Asset"
  ADD COLUMN IF NOT EXISTS "linkedVehicleId" TEXT,
  ADD COLUMN IF NOT EXISTS "fleetTechnologyRole" TEXT,
  ADD COLUMN IF NOT EXISTS "technologyStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "lastTelemetryAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "Asset_linkedVehicleId_idx" ON "Asset"("linkedVehicleId");

ALTER TABLE "FleetSetting"
  ADD COLUMN IF NOT EXISTS "requireGpsForCrossBorder" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "requireGpsForTransit" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "trackerOfflineAfterMinutes" INTEGER NOT NULL DEFAULT 180,
  ADD COLUMN IF NOT EXISTS "criticalNotificationAckMinutes" INTEGER NOT NULL DEFAULT 15;

ALTER TABLE "WorkshopJob"
  ADD COLUMN IF NOT EXISTS "operationalImpact" TEXT NOT NULL DEFAULT 'MONITOR',
  ADD COLUMN IF NOT EXISTS "sheqReleaseRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "sheqReleasedById" TEXT,
  ADD COLUMN IF NOT EXISTS "sheqReleasedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "releaseNotes" TEXT;

CREATE TABLE IF NOT EXISTS "OperationalHold" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "vehicleId" TEXT,
  "trailerId" TEXT,
  "driverId" TEXT,
  "sourceModule" TEXT NOT NULL,
  "sourceId" TEXT,
  "holdType" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'WARNING',
  "reason" TEXT NOT NULL,
  "blocksTrip" BOOLEAN NOT NULL DEFAULT true,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "openedById" TEXT,
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "closedById" TEXT,
  "closedAt" TIMESTAMP(3),
  "closureNote" TEXT,
  "metadata" JSONB,
  CONSTRAINT "OperationalHold_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "OperationalHold_companyId_status_idx" ON "OperationalHold"("companyId", "status");
CREATE INDEX IF NOT EXISTS "OperationalHold_vehicleId_status_idx" ON "OperationalHold"("vehicleId", "status");
CREATE INDEX IF NOT EXISTS "OperationalHold_trailerId_status_idx" ON "OperationalHold"("trailerId", "status");
CREATE INDEX IF NOT EXISTS "OperationalHold_driverId_status_idx" ON "OperationalHold"("driverId", "status");
CREATE INDEX IF NOT EXISTS "OperationalHold_sourceModule_sourceId_idx" ON "OperationalHold"("sourceModule", "sourceId");
