-- Reserve pool: pick straight away, or request and wait for approval.
ALTER TABLE "FleetSetting" ADD COLUMN IF NOT EXISTS "reservePickMode" TEXT NOT NULL DEFAULT 'PICK';

CREATE TABLE IF NOT EXISTS "DriverPoolRequest" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "driverId" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "requestedById" TEXT NOT NULL,
  "coordinatorId" TEXT,
  "reason" TEXT,
  "note" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "decidedById" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DriverPoolRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "DriverPoolRequest_companyId_status_idx" ON "DriverPoolRequest"("companyId", "status");
CREATE INDEX IF NOT EXISTS "DriverPoolRequest_driverId_status_idx" ON "DriverPoolRequest"("driverId", "status");
CREATE INDEX IF NOT EXISTS "DriverPoolRequest_requestedById_status_idx" ON "DriverPoolRequest"("requestedById", "status");
