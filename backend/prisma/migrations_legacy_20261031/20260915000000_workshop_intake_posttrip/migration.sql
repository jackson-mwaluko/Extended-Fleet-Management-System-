-- Unified Workshop intake + driver post-trip inspection
ALTER TYPE "VehicleStatus" ADD VALUE IF NOT EXISTS 'INSPECTION_PENDING';

ALTER TABLE "WorkshopJob"
  ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'WORKSHOP',
  ADD COLUMN IF NOT EXISTS "sourceRef" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceReportId" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceTripId" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceDriverId" TEXT,
  ADD COLUMN IF NOT EXISTS "category" TEXT,
  ADD COLUMN IF NOT EXISTS "defect" TEXT,
  ADD COLUMN IF NOT EXISTS "severity" "IssueSeverity",
  ADD COLUMN IF NOT EXISTS "bulkImportRef" TEXT,
  ADD COLUMN IF NOT EXISTS "createdByRole" TEXT;

ALTER TABLE "ServiceReport"
  ADD COLUMN IF NOT EXISTS "workshopReviewStatus" TEXT;

CREATE TABLE IF NOT EXISTS "PostTripInspection" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "tripId" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "driverId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "overallRating" INTEGER,
  "notes" TEXT,
  "submittedById" TEXT,
  "submittedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PostTripInspection_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PostTripInspection_tripId_key" ON "PostTripInspection"("tripId");
CREATE INDEX IF NOT EXISTS "PostTripInspection_companyId_status_idx" ON "PostTripInspection"("companyId", "status");
CREATE INDEX IF NOT EXISTS "PostTripInspection_vehicleId_status_idx" ON "PostTripInspection"("vehicleId", "status");
CREATE INDEX IF NOT EXISTS "PostTripInspection_driverId_status_idx" ON "PostTripInspection"("driverId", "status");

CREATE TABLE IF NOT EXISTS "PostTripInspectionItem" (
  "id" TEXT NOT NULL,
  "inspectionId" TEXT NOT NULL,
  "section" TEXT NOT NULL,
  "itemCode" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "rating" INTEGER NOT NULL,
  "works" BOOLEAN,
  "notes" TEXT,
  "maintenanceRequired" BOOLEAN NOT NULL DEFAULT false,
  "critical" BOOLEAN NOT NULL DEFAULT false,
  "workshopJobId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PostTripInspectionItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PostTripInspectionItem_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "PostTripInspection"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "PostTripInspectionItem_inspectionId_idx" ON "PostTripInspectionItem"("inspectionId");
CREATE INDEX IF NOT EXISTS "PostTripInspectionItem_workshopJobId_idx" ON "PostTripInspectionItem"("workshopJobId");
