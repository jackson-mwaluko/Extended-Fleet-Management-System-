-- Road Patrol My Patrol workspace: real patrol shifts linked to inspections and assistance.
ALTER TABLE "RoadPatrolInspection"
  ADD COLUMN IF NOT EXISTS "patrolShiftId" TEXT;

ALTER TABLE "RoadPatrolAssistanceCase"
  ADD COLUMN IF NOT EXISTS "patrolShiftId" TEXT;

CREATE TABLE IF NOT EXISTS "RoadPatrolShift" (
  "id" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "officerId" TEXT NOT NULL,
  "assignmentId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ON_DUTY',
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt" TIMESTAMP(3),
  "startGpsLat" DECIMAL(10,6),
  "startGpsLng" DECIMAL(10,6),
  "endGpsLat" DECIMAL(10,6),
  "endGpsLng" DECIMAL(10,6),
  "startLocationText" TEXT,
  "endLocationText" TEXT,
  "endRemarks" TEXT,
  "summary" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RoadPatrolShift_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "RoadPatrolShift_reference_key" ON "RoadPatrolShift"("reference");
CREATE INDEX IF NOT EXISTS "RoadPatrolShift_companyId_officerId_status_idx" ON "RoadPatrolShift"("companyId", "officerId", "status");
CREATE INDEX IF NOT EXISTS "RoadPatrolShift_assignmentId_status_idx" ON "RoadPatrolShift"("assignmentId", "status");
CREATE INDEX IF NOT EXISTS "RoadPatrolShift_officerId_startedAt_idx" ON "RoadPatrolShift"("officerId", "startedAt");
CREATE INDEX IF NOT EXISTS "RoadPatrolInspection_patrolShiftId_idx" ON "RoadPatrolInspection"("patrolShiftId");
CREATE INDEX IF NOT EXISTS "RoadPatrolAssistanceCase_patrolShiftId_idx" ON "RoadPatrolAssistanceCase"("patrolShiftId");
