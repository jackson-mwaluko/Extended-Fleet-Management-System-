ALTER TABLE "TruckBooking" ADD COLUMN IF NOT EXISTS "tripId" TEXT;
ALTER TABLE "TruckBooking" ADD COLUMN IF NOT EXISTS "tripNumber" TEXT;
ALTER TABLE "TruckBooking" ADD COLUMN IF NOT EXISTS "allocatedAt" TIMESTAMP(3);
ALTER TABLE "TruckBooking" ADD COLUMN IF NOT EXISTS "complianceAlertKey" TEXT;
ALTER TABLE "TruckBooking" ADD COLUMN IF NOT EXISTS "complianceAlertedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "TruckBooking_tripId_idx" ON "TruckBooking"("tripId");
