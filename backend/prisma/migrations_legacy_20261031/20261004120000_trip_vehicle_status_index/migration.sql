-- My Fleet / control tower look up the active trip per truck by (vehicleId, status).
CREATE INDEX IF NOT EXISTS "Trip_vehicleId_status_idx" ON "Trip"("vehicleId", "status");
