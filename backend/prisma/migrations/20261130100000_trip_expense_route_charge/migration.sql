-- A trip expense can pay a planned route charge: those post as paid without approval.
ALTER TABLE "TripExpense" ADD COLUMN IF NOT EXISTS "routeChargeId" TEXT;
CREATE INDEX IF NOT EXISTS "TripExpense_tripId_routeChargeId_idx" ON "TripExpense"("tripId", "routeChargeId");
