-- V20.1 — route-aware Fleet compliance, 30-day dispatch protection and gate audit

DO $$ BEGIN
  CREATE TYPE "FleetComplianceOperation" AS ENUM ('LOCAL', 'CROSS_BORDER', 'TRANSIT', 'CUSTOMS_CONTROL');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "Route"
  ADD COLUMN IF NOT EXISTS "complianceOperation" "FleetComplianceOperation" NOT NULL DEFAULT 'LOCAL';

UPDATE "Route"
SET "complianceOperation" = CASE WHEN "isCrossBorder" THEN 'CROSS_BORDER'::"FleetComplianceOperation" ELSE 'LOCAL'::"FleetComplianceOperation" END;

ALTER TABLE "Trip"
  ADD COLUMN IF NOT EXISTS "complianceOperation" "FleetComplianceOperation" NOT NULL DEFAULT 'LOCAL';

UPDATE "Trip" t
SET "complianceOperation" = COALESCE(r."complianceOperation", CASE WHEN t."expectedBorderArrival" IS NOT NULL OR t."expectedBorderExit" IS NOT NULL THEN 'CROSS_BORDER'::"FleetComplianceOperation" ELSE 'LOCAL'::"FleetComplianceOperation" END)
FROM "Route" r
WHERE t."routeId" = r."id";

ALTER TABLE "FleetSetting"
  ADD COLUMN IF NOT EXISTS "complianceDispatchMinValidityDays" INTEGER NOT NULL DEFAULT 30;

ALTER TABLE "FleetComplianceRequirement"
  ADD COLUMN IF NOT EXISTS "operationScopes" TEXT NOT NULL DEFAULT 'ALL',
  ADD COLUMN IF NOT EXISTS "minimumValidityDays" INTEGER;

-- Route applicability: C28 is transit; C40 is customs-control other than transit;
-- COMESA and carbon-tax controls are cross-border/transit by default. Companies can tune these in Requirements.
UPDATE "FleetComplianceRequirement"
SET "operationScopes" = CASE
  WHEN "kind" = 'C28' THEN 'TRANSIT'
  WHEN "kind" = 'C40' THEN 'CUSTOMS_CONTROL'
  WHEN "kind" IN ('COMESA', 'COMESA_YELLOW_CARD', 'CROSS_BORDER_PERMIT', 'CARBON_TAX') THEN 'CROSS_BORDER,TRANSIT'
  WHEN "kind" = 'TRANSIT_PERMIT' THEN 'TRANSIT'
  ELSE 'ALL'
END;

-- The statutory categories in the truck/trailer control registers should block dispatch when applicable.
UPDATE "FleetComplianceRequirement"
SET "blocksTrip" = TRUE
WHERE "kind" IN ('INSURANCE','LATRA','COMESA','COMESA_YELLOW_CARD','C28','C40','CARBON_TAX','SAFETY_STICKER');

CREATE TABLE IF NOT EXISTS "FleetComplianceGateEvent" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "tripId" TEXT,
  "routeId" TEXT,
  "vehicleId" TEXT,
  "trailerId" TEXT,
  "driverId" TEXT,
  "operation" "FleetComplianceOperation" NOT NULL,
  "gate" TEXT NOT NULL,
  "decision" TEXT NOT NULL,
  "minimumValidityDays" INTEGER NOT NULL,
  "expectedArrival" TIMESTAMP(3),
  "blockers" JSONB,
  "note" TEXT,
  "checkedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FleetComplianceGateEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "FleetComplianceGateEvent_companyId_createdAt_idx" ON "FleetComplianceGateEvent"("companyId", "createdAt");
CREATE INDEX IF NOT EXISTS "FleetComplianceGateEvent_tripId_idx" ON "FleetComplianceGateEvent"("tripId");
CREATE INDEX IF NOT EXISTS "FleetComplianceGateEvent_vehicleId_idx" ON "FleetComplianceGateEvent"("vehicleId");
CREATE INDEX IF NOT EXISTS "FleetComplianceGateEvent_trailerId_idx" ON "FleetComplianceGateEvent"("trailerId");
CREATE INDEX IF NOT EXISTS "FleetComplianceGateEvent_decision_idx" ON "FleetComplianceGateEvent"("decision");
