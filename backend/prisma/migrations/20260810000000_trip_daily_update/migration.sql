-- Driver daily trip updates (§3) + coordinator on-behalf-of updates (§11).
CREATE TYPE "DailyUpdateStatus" AS ENUM ('PREPARING_DEPARTURE','LOADING','STARTED_JOURNEY','AT_CHECKPOINT','AT_REFUELLING','DELAYED','BREAKDOWN','WAITING_CLIENT','ARRIVED','OFFLOADING','DELIVERY_COMPLETED','RETURNING','TRIP_COMPLETED');

CREATE TABLE "TripDailyUpdate" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT NOT NULL, "driverId" TEXT,
  "status" "DailyUpdateStatus" NOT NULL, "updateDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "currentLocation" TEXT, "currentRegion" TEXT, "routePoint" TEXT,
  "odometer" DECIMAL(12,1), "distanceTravelled" DECIMAL(12,1), "remainingDistance" DECIMAL(12,1),
  "cargoCondition" TEXT, "truckCondition" TEXT, "trailerCondition" TEXT, "fuelLevel" DECIMAL(10,2),
  "delayStatus" BOOLEAN NOT NULL DEFAULT false, "delayReason" TEXT,
  "breakdownStatus" BOOLEAN NOT NULL DEFAULT false, "roadCondition" TEXT, "securityConcern" TEXT,
  "remarks" TEXT, "photoKey" TEXT, "documentKey" TEXT, "gpsLat" DECIMAL(10,6), "gpsLng" DECIMAL(10,6),
  "enteredById" TEXT, "enteredByRole" TEXT, "onBehalfOfDriver" BOOLEAN NOT NULL DEFAULT false,
  "source" TEXT, "onBehalfReason" TEXT, "communicationRef" TEXT,
  "correctsId" TEXT, "isCorrection" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TripDailyUpdate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TripDailyUpdate_companyId_tripId_idx" ON "TripDailyUpdate"("companyId","tripId");
CREATE INDEX "TripDailyUpdate_tripId_updateDate_idx" ON "TripDailyUpdate"("tripId","updateDate");
CREATE INDEX "TripDailyUpdate_driverId_idx" ON "TripDailyUpdate"("driverId");
