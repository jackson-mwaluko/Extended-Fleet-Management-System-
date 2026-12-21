-- Trip Control phase 4: rate approval, versions and history; per-trip, per-km
-- and minimum charges; automatic draft invoices; the trip's frozen baseline.

-- New ways to charge: one amount for the trip, or per kilometre.
ALTER TYPE "RateBasis" ADD VALUE IF NOT EXISTS 'PER_TRIP';
ALTER TYPE "RateBasis" ADD VALUE IF NOT EXISTS 'PER_KM';

-- A rate prices trips only once approved. Existing rates stay approved.
ALTER TABLE "CargoRate"
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN "minimumCharge" DECIMAL(14,2),
  ADD COLUMN "approvedById" TEXT,
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "decisionNote" TEXT,
  ADD COLUMN "changeReason" TEXT,
  ADD COLUMN "supersedesId" TEXT;
CREATE INDEX "CargoRate_companyId_status_idx" ON "CargoRate"("companyId", "status");

-- Every change to a rate: created, edited, approved, rejected, replaced, retired.
CREATE TABLE "CargoRateHistory" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "cargoRateId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "before" JSONB,
  "after" JSONB,
  "note" TEXT,
  "actorId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CargoRateHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CargoRateHistory_cargoRateId_createdAt_idx" ON "CargoRateHistory"("cargoRateId", "createdAt");
CREATE INDEX "CargoRateHistory_companyId_createdAt_idx" ON "CargoRateHistory"("companyId", "createdAt");

-- The trip keeps the minimum charge of the rate it was priced at.
ALTER TABLE "Trip" ADD COLUMN "rateMinimum" DECIMAL(14,2);

-- How an invoice came about (AUTO_DELIVERY: drafted when the truck offloaded).
ALTER TABLE "FinInvoice" ADD COLUMN "source" TEXT;

-- The plan as it stood when the truck left: never recalculated afterwards.
ALTER TABLE "TripCostEstimate"
  ADD COLUMN "baseline" JSONB,
  ADD COLUMN "baselineAt" TIMESTAMP(3);
