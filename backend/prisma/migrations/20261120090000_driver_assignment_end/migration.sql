-- Who took a driver off a truck, and why, kept apart from why they were put on.
ALTER TABLE "VehicleDriverAssignment" ADD COLUMN IF NOT EXISTS "endReason" TEXT;
ALTER TABLE "VehicleDriverAssignment" ADD COLUMN IF NOT EXISTS "endedById" TEXT;
