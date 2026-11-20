-- Sub routes: the client changed the offloading point after the truck left.
CREATE TABLE "TripSubRoute" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "fromPoint" TEXT,
    "toPoint" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL,
    "truckLocation" TEXT,
    "kmDone" DECIMAL(10,1),
    "kmToNewPoint" DECIMAL(10,1),
    "previousDistanceKm" DECIMAL(10,1),
    "newDistanceKm" DECIMAL(10,1),
    "extraKm" DECIMAL(10,1),
    "chargeMode" TEXT NOT NULL DEFAULT 'EXTRA_KM',
    "ratePerKm" DECIMAL(14,2),
    "chargeAmount" DECIMAL(14,2),
    "previousRevenue" DECIMAL(14,2),
    "newRevenue" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "extraFuelLitres" DECIMAL(10,2),
    "extraDays" INTEGER,
    "previousExpectedArrival" TIMESTAMP(3),
    "newExpectedArrival" TIMESTAMP(3),
    "clientReference" TEXT,
    "requestedBy" TEXT,
    "reason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TripSubRoute_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TripSubRoute_tripId_sequence_key" ON "TripSubRoute"("tripId", "sequence");
CREATE INDEX "TripSubRoute_companyId_tripId_idx" ON "TripSubRoute"("companyId", "tripId");
