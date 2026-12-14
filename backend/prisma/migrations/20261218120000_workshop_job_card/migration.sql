-- Workshop & Stores phase 3: job card upgrade. Idempotent: safe to re-run.
-- Outside-garage payment hold, labour lines per technician, estimate vs
-- actual, final inspection, breakdowns, engine-hours maintenance, serialized
-- batteries and the history of tyres and batteries.

-- AlterEnum
ALTER TYPE "WorkshopJobStatus" ADD VALUE IF NOT EXISTS 'AWAITING_PAYMENT';

-- AlterTable
ALTER TABLE "Vehicle" ADD COLUMN IF NOT EXISTS "engineHours" DECIMAL(12,1);
ALTER TABLE "Vehicle" ADD COLUMN IF NOT EXISTS "engineHoursAt" TIMESTAMP(3);

ALTER TABLE "WorkshopJob" ADD COLUMN IF NOT EXISTS "estimate" JSONB;
ALTER TABLE "WorkshopJob" ADD COLUMN IF NOT EXISTS "finalInspection" JSONB;
ALTER TABLE "WorkshopJob" ADD COLUMN IF NOT EXISTS "breakdown" JSONB;
ALTER TABLE "WorkshopJob" ADD COLUMN IF NOT EXISTS "awaitingPayment" JSONB;

ALTER TABLE "MaintenancePlan" ADD COLUMN IF NOT EXISTS "intervalHours" INTEGER;
ALTER TABLE "MaintenancePlan" ADD COLUMN IF NOT EXISTS "lastServiceHours" DECIMAL(12,1);
ALTER TABLE "MaintenancePlan" ADD COLUMN IF NOT EXISTS "leadHours" INTEGER;

-- CreateTable
CREATE TABLE IF NOT EXISTS "WorkshopLabour" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "technicianId" TEXT,
    "technicianName" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT true,
    "hours" DECIMAL(8,2) NOT NULL,
    "rate" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "workDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkshopLabour_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Battery" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "brand" TEXT,
    "model" TEXT,
    "voltage" INTEGER,
    "capacityAh" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "currentVehicleId" TEXT,
    "position" TEXT,
    "fittedOdometer" DECIMAL(12,1),
    "fittedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "purchaseDate" TIMESTAMP(3),
    "warrantyUntil" TIMESTAMP(3),
    "cost" DECIMAL(14,2),
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Battery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ComponentEvent" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "componentType" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "vehicleId" TEXT,
    "position" TEXT,
    "odometer" DECIMAL(12,1),
    "jobId" TEXT,
    "treadDepthMm" DECIMAL(5,1),
    "toStatus" TEXT,
    "notes" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComponentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkshopLabour_jobId_idx" ON "WorkshopLabour"("jobId");
CREATE INDEX IF NOT EXISTS "WorkshopLabour_companyId_technicianId_idx" ON "WorkshopLabour"("companyId", "technicianId");
CREATE INDEX IF NOT EXISTS "Battery_companyId_status_idx" ON "Battery"("companyId", "status");
CREATE INDEX IF NOT EXISTS "Battery_currentVehicleId_idx" ON "Battery"("currentVehicleId");
CREATE UNIQUE INDEX IF NOT EXISTS "Battery_companyId_serialNumber_key" ON "Battery"("companyId", "serialNumber");
CREATE INDEX IF NOT EXISTS "ComponentEvent_componentType_componentId_createdAt_idx" ON "ComponentEvent"("componentType", "componentId", "createdAt");
CREATE INDEX IF NOT EXISTS "ComponentEvent_vehicleId_createdAt_idx" ON "ComponentEvent"("vehicleId", "createdAt");
CREATE INDEX IF NOT EXISTS "ComponentEvent_jobId_idx" ON "ComponentEvent"("jobId");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "WorkshopLabour" ADD CONSTRAINT "WorkshopLabour_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "WorkshopJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
