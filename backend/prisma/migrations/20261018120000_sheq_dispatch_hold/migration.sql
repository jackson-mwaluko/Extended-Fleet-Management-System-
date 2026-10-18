-- SHEQ dispatch hold: a case can block its truck, hooked trailer and driver from new trips.
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "dispatchHold" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "dispatchHoldMode" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "dispatchHoldReason" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "dispatchHoldAt" TIMESTAMP(3);
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "dispatchHoldById" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "dispatchHoldReleasedAt" TIMESTAMP(3);
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "dispatchHoldReleasedById" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "dispatchHoldReleaseReason" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "dispatchHoldManualRelease" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "heldVehicleId" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "heldTrailerId" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "heldDriverId" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "heldVehiclePrevStatus" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "heldTrailerPrevStatus" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN IF NOT EXISTS "heldDriverPrevStatus" TEXT;
CREATE INDEX IF NOT EXISTS "ServiceReport_heldVehicleId_dispatchHold_idx" ON "ServiceReport"("heldVehicleId", "dispatchHold");
CREATE INDEX IF NOT EXISTS "ServiceReport_heldTrailerId_dispatchHold_idx" ON "ServiceReport"("heldTrailerId", "dispatchHold");
CREATE INDEX IF NOT EXISTS "ServiceReport_heldDriverId_dispatchHold_idx" ON "ServiceReport"("heldDriverId", "dispatchHold");
