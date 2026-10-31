-- SHEQ / unified "Report an Issue" (Phase 1). Company-scoped throughout.

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SHEQ';

CREATE TYPE "ServiceArea" AS ENUM ('ICT','SAFETY','HEALTH','ENVIRONMENT','QUALITY','SECURITY','FLEET','WORKSHOP','FACILITIES');
CREATE TYPE "ReportSeverity" AS ENUM ('MINOR','MODERATE','SERIOUS','CRITICAL');
CREATE TYPE "ReportUrgency" AS ENUM ('LOW','MEDIUM','HIGH','CRITICAL');
CREATE TYPE "ServiceReportStatus" AS ENUM ('DRAFT','SUBMITTED','ACKNOWLEDGED','ASSIGNED','IN_PROGRESS','WAITING_REPORTER','WAITING_EXTERNAL','CONTAINED','UNDER_INVESTIGATION','CORRECTIVE_ACTION_REQUIRED','PENDING_VERIFICATION','RESOLVED','CLOSED','REOPENED','REJECTED','TRANSFERRED','CANCELLED');

CREATE TABLE "ReportCategory" (
  "id" TEXT NOT NULL, "serviceArea" "ServiceArea" NOT NULL, "code" TEXT NOT NULL, "labelEn" TEXT NOT NULL, "labelSw" TEXT NOT NULL,
  "companyId" TEXT, "responsibleArea" "ServiceArea", "supportingAreas" JSONB, "workshopPending" BOOLEAN NOT NULL DEFAULT false,
  "driverVisible" BOOLEAN NOT NULL DEFAULT false, "sortOrder" INTEGER NOT NULL DEFAULT 0, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReportCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReportCategory_serviceArea_code_companyId_key" ON "ReportCategory"("serviceArea","code","companyId");
CREATE INDEX "ReportCategory_companyId_serviceArea_idx" ON "ReportCategory"("companyId","serviceArea");

CREATE TABLE "ServiceReport" (
  "id" TEXT NOT NULL, "reportNumber" TEXT NOT NULL, "companyId" TEXT NOT NULL, "branchId" TEXT, "departmentId" TEXT,
  "serviceArea" "ServiceArea" NOT NULL, "categoryId" TEXT, "categoryCode" TEXT, "categoryLabel" TEXT, "location" TEXT,
  "reporterId" TEXT, "isAnonymous" BOOLEAN NOT NULL DEFAULT false, "responsibleArea" "ServiceArea", "assignedToId" TEXT, "managerId" TEXT,
  "severity" "ReportSeverity" NOT NULL DEFAULT 'MINOR', "urgency" "ReportUrgency" NOT NULL DEFAULT 'MEDIUM',
  "status" "ServiceReportStatus" NOT NULL DEFAULT 'SUBMITTED', "description" TEXT NOT NULL, "immediateAction" TEXT,
  "anyoneInjured" BOOLEAN, "firstAidGiven" BOOLEAN, "propertyDamaged" BOOLEAN, "vehicleInvolved" BOOLEAN,
  "environmentAffected" BOOLEAN, "workStopped" BOOLEAN, "emergencyResponse" BOOLEAN, "externalAuthorityRef" TEXT, "policeRef" TEXT,
  "relatedAssetId" TEXT, "relatedEmployeeId" TEXT, "relatedDriverId" TEXT, "relatedVehicleId" TEXT, "relatedTripId" TEXT, "relatedIncidentId" TEXT,
  "workshopPending" BOOLEAN NOT NULL DEFAULT false, "gpsLat" DECIMAL(10,6), "gpsLng" DECIMAL(10,6),
  "slaAckBy" TIMESTAMP(3), "slaResolveBy" TIMESTAMP(3), "escalationLevel" INTEGER NOT NULL DEFAULT 0,
  "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ServiceReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ServiceReport_reportNumber_key" ON "ServiceReport"("reportNumber");
CREATE INDEX "ServiceReport_companyId_serviceArea_status_idx" ON "ServiceReport"("companyId","serviceArea","status");
CREATE INDEX "ServiceReport_assignedToId_idx" ON "ServiceReport"("assignedToId");
CREATE INDEX "ServiceReport_reporterId_idx" ON "ServiceReport"("reporterId");

CREATE TABLE "ServiceReportAttachment" (
  "id" TEXT NOT NULL, "reportId" TEXT NOT NULL, "fileKey" TEXT NOT NULL, "fileName" TEXT, "mimeType" TEXT, "kind" TEXT,
  "uploadedById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceReportAttachment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ServiceReportAttachment_reportId_idx" ON "ServiceReportAttachment"("reportId");

CREATE TABLE "ServiceReportComment" (
  "id" TEXT NOT NULL, "reportId" TEXT NOT NULL, "authorId" TEXT, "body" TEXT NOT NULL, "isInternal" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceReportComment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ServiceReportComment_reportId_idx" ON "ServiceReportComment"("reportId");

CREATE TABLE "ServiceReportStatusHistory" (
  "id" TEXT NOT NULL, "reportId" TEXT NOT NULL, "fromStatus" "ServiceReportStatus", "toStatus" "ServiceReportStatus" NOT NULL,
  "byUserId" TEXT, "reason" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceReportStatusHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ServiceReportStatusHistory_reportId_idx" ON "ServiceReportStatusHistory"("reportId");

ALTER TABLE "ServiceReportAttachment" ADD CONSTRAINT "ServiceReportAttachment_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ServiceReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceReportComment" ADD CONSTRAINT "ServiceReportComment_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ServiceReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceReportStatusHistory" ADD CONSTRAINT "ServiceReportStatusHistory_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ServiceReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
