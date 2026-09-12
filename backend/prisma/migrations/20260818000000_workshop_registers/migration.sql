-- Workshop registers: tyres (§30), tools (§23), removed parts (§15), garages (§17).

CREATE TYPE "TyreStatus" AS ENUM ('NEW','IN_USE','SPARE','RETREAD','SCRAP');
CREATE TYPE "ToolStatus" AS ENUM ('AVAILABLE','CHECKED_OUT','IN_MAINTENANCE','LOST','RETIRED');
CREATE TYPE "RemovedPartDisposition" AS ENUM ('RETURNED_TO_STORE','SCRAPPED','WARRANTY_RETURN','QUARANTINE','AWAITING_DECISION');
CREATE TYPE "GarageStatus" AS ENUM ('ACTIVE','SUSPENDED','BLACKLISTED');

CREATE TABLE "Tyre" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "serialNumber" TEXT NOT NULL, "brand" TEXT, "pattern" TEXT, "size" TEXT,
  "status" "TyreStatus" NOT NULL DEFAULT 'NEW', "currentVehicleId" TEXT, "position" TEXT, "treadDepthMm" DECIMAL(5,1),
  "fittedOdometer" DECIMAL(12,1), "fittedAt" TIMESTAMP(3), "removedAt" TIMESTAMP(3), "purchaseDate" TIMESTAMP(3), "cost" DECIMAL(14,2),
  "notes" TEXT, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Tyre_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Tyre_companyId_serialNumber_key" ON "Tyre"("companyId","serialNumber");
CREATE INDEX "Tyre_companyId_status_idx" ON "Tyre"("companyId","status");
CREATE INDEX "Tyre_currentVehicleId_idx" ON "Tyre"("currentVehicleId");

CREATE TABLE "WorkshopTool" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "name" TEXT NOT NULL, "code" TEXT, "category" TEXT,
  "status" "ToolStatus" NOT NULL DEFAULT 'AVAILABLE', "assignedToId" TEXT, "checkedOutAt" TIMESTAMP(3), "calibrationDue" TIMESTAMP(3),
  "location" TEXT, "notes" TEXT, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkshopTool_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkshopTool_companyId_status_idx" ON "WorkshopTool"("companyId","status");

CREATE TABLE "RemovedPart" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "jobId" TEXT, "vehicleId" TEXT, "partName" TEXT NOT NULL, "partNumber" TEXT,
  "quantity" INTEGER NOT NULL DEFAULT 1, "reason" TEXT, "disposition" "RemovedPartDisposition" NOT NULL DEFAULT 'AWAITING_DECISION',
  "dispositionedById" TEXT, "dispositionedAt" TIMESTAMP(3), "warrantyClaimRef" TEXT, "notes" TEXT, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RemovedPart_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RemovedPart_companyId_disposition_idx" ON "RemovedPart"("companyId","disposition");
CREATE INDEX "RemovedPart_vehicleId_idx" ON "RemovedPart"("vehicleId");

CREATE TABLE "ExternalGarage" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "name" TEXT NOT NULL, "contactName" TEXT, "phone" TEXT, "email" TEXT,
  "specialties" TEXT, "rating" INTEGER, "status" "GarageStatus" NOT NULL DEFAULT 'ACTIVE', "notes" TEXT, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExternalGarage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ExternalGarage_companyId_status_idx" ON "ExternalGarage"("companyId","status");
