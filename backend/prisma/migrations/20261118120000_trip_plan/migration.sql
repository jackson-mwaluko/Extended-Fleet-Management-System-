-- Trip plan: each trip's own allowance, stage days, stops and planned charges.

-- Facilitation charges (weighbridge agents, border clearing help…) as their own expense kind.
ALTER TYPE "ExpenseCategory" ADD VALUE IF NOT EXISTS 'FACILITATION';

-- This trip's own overstay / warning days (null = the route's).
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "planOverstayDays" INTEGER;
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "planWarningDays" INTEGER;
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "planNotes" TEXT;
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "planUpdatedAt" TIMESTAMP(3);
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "planUpdatedById" TEXT;

-- Days allowed per stage for this trip.
CREATE TABLE IF NOT EXISTS "TripStageTarget" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "stage" "TripStageKind" NOT NULL,
    "targetDays" DECIMAL(6,2) NOT NULL,
    "warnDays" DECIMAL(6,2),
    "notes" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TripStageTarget_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TripStageTarget_tripId_stage_key" ON "TripStageTarget"("tripId", "stage");
CREATE INDEX IF NOT EXISTS "TripStageTarget_companyId_tripId_idx" ON "TripStageTarget"("companyId", "tripId");

-- Rest points, overnights, weighbridges, checkpoints on the way.
DO $$ BEGIN
  CREATE TYPE "TripStopKind" AS ENUM ('REST', 'OVERNIGHT', 'WEIGHBRIDGE', 'BORDER', 'CHECKPOINT', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "TripStop" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "kind" "TripStopKind" NOT NULL DEFAULT 'REST',
    "locationName" TEXT NOT NULL,
    "region" TEXT,
    "country" TEXT,
    "nights" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TripStop_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TripStop_companyId_tripId_idx" ON "TripStop"("companyId", "tripId");
CREATE INDEX IF NOT EXISTS "TripStop_tripId_sequence_idx" ON "TripStop"("tripId", "sequence");

-- Charges expected on the trip (a budget; actual spend stays in TripExpense).
CREATE TABLE IF NOT EXISTS "TripPlannedCharge" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "description" TEXT,
    "location" TEXT,
    "plannedAmount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TripPlannedCharge_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TripPlannedCharge_companyId_tripId_idx" ON "TripPlannedCharge"("companyId", "tripId");
