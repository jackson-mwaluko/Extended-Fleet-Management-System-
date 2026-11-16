-- Truck digital twin: the components of the 3D truck.
--
-- A defect is still a ServiceReport raised through Report an Issue — photos,
-- severity, the SHEQ workflow and the workshop job all stay where they are.
-- "VehicleComponentReport" only pins a report to a part of the truck (and, for
-- trailer parts, to the trailer hooked at the time). "VehicleComponentCheck"
-- records an inspection of one part: good, needs attention or critical.
--
-- Two new tables and nothing altered, so an older build keeps working against
-- this database, and SHEQ reports never depend on these tables existing.

CREATE TABLE "VehicleComponentReport" (
  "id"            TEXT NOT NULL,
  "companyId"     TEXT NOT NULL,
  "reportId"      TEXT NOT NULL,
  "vehicleId"     TEXT NOT NULL,
  "trailerId"     TEXT,
  "componentCode" TEXT NOT NULL,
  "componentName" TEXT,
  "section"       TEXT,
  "createdById"   TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleComponentReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VehicleComponentReport_reportId_key" ON "VehicleComponentReport"("reportId");
CREATE INDEX "VehicleComponentReport_companyId_vehicleId_componentCode_idx" ON "VehicleComponentReport"("companyId", "vehicleId", "componentCode");
CREATE INDEX "VehicleComponentReport_companyId_trailerId_componentCode_idx" ON "VehicleComponentReport"("companyId", "trailerId", "componentCode");

CREATE TABLE "VehicleComponentCheck" (
  "id"              TEXT NOT NULL,
  "companyId"       TEXT NOT NULL,
  "vehicleId"       TEXT NOT NULL,
  "trailerId"       TEXT,
  "componentCode"   TEXT NOT NULL,
  "componentName"   TEXT,
  "section"         TEXT,
  "status"          TEXT NOT NULL,
  "notes"           TEXT,
  "inspectedById"   TEXT,
  "inspectedByName" TEXT,
  "inspectedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleComponentCheck_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "VehicleComponentCheck_companyId_vehicleId_componentCode_inspectedAt_idx" ON "VehicleComponentCheck"("companyId", "vehicleId", "componentCode", "inspectedAt");
CREATE INDEX "VehicleComponentCheck_companyId_trailerId_componentCode_inspectedAt_idx" ON "VehicleComponentCheck"("companyId", "trailerId", "componentCode", "inspectedAt");
