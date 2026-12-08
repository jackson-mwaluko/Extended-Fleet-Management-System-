-- Driver mileage recorded automatically from the trip, net of advances paid on the trip.
ALTER TABLE "FleetEarning" ADD COLUMN IF NOT EXISTS "source" TEXT;
ALTER TABLE "FleetEarning" ADD COLUMN IF NOT EXISTS "advanceDeducted" DECIMAL(14,2);
CREATE INDEX IF NOT EXISTS "FleetEarning_tripId_source_idx" ON "FleetEarning"("tripId", "source");
CREATE UNIQUE INDEX IF NOT EXISTS "FleetEarning_tripId_kind_source_key" ON "FleetEarning"("tripId", "kind", "source");
