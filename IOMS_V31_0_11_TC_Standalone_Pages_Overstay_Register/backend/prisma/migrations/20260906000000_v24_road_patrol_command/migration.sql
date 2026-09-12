-- V24 Road Patrol & Roadside Assistance Command
-- Extends the existing RoadPatrolInspection instead of replacing it so Trip Closeout,
-- SHEQ linking and the audit history keep one authoritative roadside record.
ALTER TABLE "RoadPatrolInspection"
  ADD COLUMN IF NOT EXISTS "recommendation" TEXT,
  ADD COLUMN IF NOT EXISTS "inspectionDetails" JSONB,
  ADD COLUMN IF NOT EXISTS "mechanicalConcern" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "complianceConcern" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "safetyConcern" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "followUpRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "followUpDueAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "followUpStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "parentInspectionId" TEXT,
  ADD COLUMN IF NOT EXISTS "assistanceCaseId" TEXT,
  ADD COLUMN IF NOT EXISTS "resolvedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "RoadPatrolInspection_officerId_createdAt_idx" ON "RoadPatrolInspection"("officerId", "createdAt");
CREATE INDEX IF NOT EXISTS "RoadPatrolInspection_followUpRequired_followUpStatus_idx" ON "RoadPatrolInspection"("followUpRequired", "followUpStatus");

CREATE TABLE IF NOT EXISTS "RoadPatrolAssistanceCase" (
  "id" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "trailerId" TEXT,
  "driverId" TEXT,
  "tripId" TEXT,
  "requestedById" TEXT,
  "assignedOfficerId" TEXT,
  "source" TEXT NOT NULL DEFAULT 'ROAD_PATROL',
  "assistanceType" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'MODERATE',
  "status" TEXT NOT NULL DEFAULT 'REQUESTED',
  "description" TEXT,
  "locationText" TEXT,
  "gpsLat" DECIMAL(10,6),
  "gpsLng" DECIMAL(10,6),
  "driverCanContinue" BOOLEAN,
  "photos" JSONB,
  "responseNote" TEXT,
  "resolutionNote" TEXT,
  "acknowledgedAt" TIMESTAMP(3),
  "arrivedAt" TIMESTAMP(3),
  "resolvedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RoadPatrolAssistanceCase_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RoadPatrolAssistanceCase_reference_key" ON "RoadPatrolAssistanceCase"("reference");
CREATE INDEX IF NOT EXISTS "RoadPatrolAssistanceCase_companyId_status_idx" ON "RoadPatrolAssistanceCase"("companyId", "status");
CREATE INDEX IF NOT EXISTS "RoadPatrolAssistanceCase_vehicleId_status_idx" ON "RoadPatrolAssistanceCase"("vehicleId", "status");
CREATE INDEX IF NOT EXISTS "RoadPatrolAssistanceCase_tripId_idx" ON "RoadPatrolAssistanceCase"("tripId");
CREATE INDEX IF NOT EXISTS "RoadPatrolAssistanceCase_assignedOfficerId_status_idx" ON "RoadPatrolAssistanceCase"("assignedOfficerId", "status");
CREATE INDEX IF NOT EXISTS "RoadPatrolAssistanceCase_createdAt_idx" ON "RoadPatrolAssistanceCase"("createdAt");

CREATE TABLE IF NOT EXISTS "RoadPatrolAssignment" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "officerId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "coverageType" TEXT NOT NULL DEFAULT 'CORRIDOR',
  "routeId" TEXT,
  "region" TEXT,
  "corridorStart" TEXT,
  "corridorEnd" TEXT,
  "shiftStart" TEXT,
  "shiftEnd" TEXT,
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "notes" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RoadPatrolAssignment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "RoadPatrolAssignment_companyId_officerId_isActive_idx" ON "RoadPatrolAssignment"("companyId", "officerId", "isActive");
CREATE INDEX IF NOT EXISTS "RoadPatrolAssignment_routeId_isActive_idx" ON "RoadPatrolAssignment"("routeId", "isActive");
