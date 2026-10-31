-- Workshop Phase 3: preventive maintenance scheduling (§12–13).
ALTER TABLE "WorkshopJob" ADD COLUMN "maintenancePlanId" TEXT;

CREATE TABLE "MaintenancePlan" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "vehicleId" TEXT NOT NULL, "taskName" TEXT NOT NULL, "taskType" TEXT,
  "intervalKm" INTEGER, "intervalDays" INTEGER, "lastServiceKm" DECIMAL(12,1), "lastServiceDate" TIMESTAMP(3),
  "leadKm" INTEGER, "leadDays" INTEGER, "isActive" BOOLEAN NOT NULL DEFAULT true, "notes" TEXT, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MaintenancePlan_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MaintenancePlan_companyId_vehicleId_idx" ON "MaintenancePlan"("companyId","vehicleId");
CREATE INDEX "MaintenancePlan_companyId_isActive_idx" ON "MaintenancePlan"("companyId","isActive");
