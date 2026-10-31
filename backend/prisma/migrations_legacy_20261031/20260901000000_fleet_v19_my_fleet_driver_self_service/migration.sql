-- IOMS Fleet V19: My Fleet + My Truck operational workspace

DO $$ BEGIN
  CREATE TYPE "FleetLoadState" AS ENUM ('UNKNOWN', 'EMPTY', 'LOADED');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

ALTER TYPE "DailyUpdateStatus" ADD VALUE IF NOT EXISTS 'LOADED';
ALTER TYPE "DailyUpdateStatus" ADD VALUE IF NOT EXISTS 'BORDER_ARRIVAL';
ALTER TYPE "DailyUpdateStatus" ADD VALUE IF NOT EXISTS 'BORDER_EXIT';
ALTER TYPE "DailyUpdateStatus" ADD VALUE IF NOT EXISTS 'ARRIVED_OFFLOADING_SITE';

ALTER TABLE "Vehicle"
  ADD COLUMN IF NOT EXISTS "primaryPhotoUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "primaryPhotoKey" TEXT;

ALTER TABLE "DriverProfile"
  ADD COLUMN IF NOT EXISTS "operationalName" TEXT,
  ADD COLUMN IF NOT EXISTS "operationalPhone" TEXT,
  ADD COLUMN IF NOT EXISTS "profilePhotoUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "profilePhotoKey" TEXT;

ALTER TABLE "Trip"
  ADD COLUMN IF NOT EXISTS "expectedLoadingAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "expectedBorderArrival" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "expectedBorderExit" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "expectedOffloadingAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "borderArrivalAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "borderExitAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "offloadingSiteArrivalAt" TIMESTAMP(3);

ALTER TABLE "FuelRequest"
  ADD COLUMN IF NOT EXISTS "loadState" "FleetLoadState" NOT NULL DEFAULT 'UNKNOWN';

ALTER TABLE "FuelTransaction"
  ADD COLUMN IF NOT EXISTS "loadState" "FleetLoadState" NOT NULL DEFAULT 'UNKNOWN';

ALTER TABLE "TripDailyUpdate"
  ADD COLUMN IF NOT EXISTS "loadState" "FleetLoadState" DEFAULT 'UNKNOWN';

CREATE TABLE IF NOT EXISTS "VehicleOdometerEntry" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "tripId" TEXT,
  "odometer" DECIMAL(12,1) NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'MANUAL',
  "note" TEXT,
  "photoKey" TEXT,
  "enteredById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleOdometerEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "VehicleOdometerEntry_vehicleId_createdAt_idx" ON "VehicleOdometerEntry"("vehicleId", "createdAt");
CREATE INDEX IF NOT EXISTS "VehicleOdometerEntry_tripId_idx" ON "VehicleOdometerEntry"("tripId");
CREATE INDEX IF NOT EXISTS "VehicleOdometerEntry_companyId_createdAt_idx" ON "VehicleOdometerEntry"("companyId", "createdAt");

ALTER TABLE "FuelRequest" ADD COLUMN IF NOT EXISTS "fuelPointId" TEXT;
ALTER TABLE "FuelTransaction" ADD COLUMN IF NOT EXISTS "fuelPointId" TEXT;

CREATE TABLE IF NOT EXISTS "TripFuelPoint" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "tripId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "locationName" TEXT NOT NULL,
  "region" TEXT,
  "country" TEXT,
  "stationName" TEXT,
  "expectedLitres" DECIMAL(10,2),
  "notes" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TripFuelPoint_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TripFuelPoint_tripId_sequence_key" ON "TripFuelPoint"("tripId", "sequence");
CREATE INDEX IF NOT EXISTS "TripFuelPoint_companyId_tripId_idx" ON "TripFuelPoint"("companyId", "tripId");
