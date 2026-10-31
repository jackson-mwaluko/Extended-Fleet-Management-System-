CREATE TABLE "FleetOverstayRecord" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "trailerId" TEXT,
    "tripId" TEXT,
    "coordinatorId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "location" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "expectedClearAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "resolutionNotes" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "FleetOverstayRecord_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FleetOverstayRecord_companyId_vehicleId_status_idx" ON "FleetOverstayRecord"("companyId", "vehicleId", "status");
CREATE INDEX "FleetOverstayRecord_companyId_coordinatorId_status_idx" ON "FleetOverstayRecord"("companyId", "coordinatorId", "status");
CREATE INDEX "FleetOverstayRecord_tripId_idx" ON "FleetOverstayRecord"("tripId");
CREATE INDEX "FleetOverstayRecord_startedAt_idx" ON "FleetOverstayRecord"("startedAt");
