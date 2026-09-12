-- SHEQ Phase 3: hazard register (§18), risk assessment (§17), inspections (§19).

CREATE TYPE "HazardCategory" AS ENUM ('PHYSICAL','MECHANICAL','ELECTRICAL','CHEMICAL','BIOLOGICAL','ERGONOMIC','PSYCHOSOCIAL','FIRE','TRAFFIC','ENVIRONMENTAL','SECURITY','OPERATIONAL','QUALITY');
CREATE TYPE "RiskAssessmentType" AS ENUM ('GENERAL_WORKPLACE','JOB_SAFETY','VEHICLE_ROUTE','WORKSHOP','ENVIRONMENTAL','FIRE','CONTRACTOR','TASK_SPECIFIC','CHEMICAL');
CREATE TYPE "RiskStatus" AS ENUM ('DRAFT','ACTIVE','UNDER_REVIEW','CLOSED');
CREATE TYPE "InspectionStatus" AS ENUM ('SCHEDULED','IN_PROGRESS','COMPLETED','CANCELLED');
CREATE TYPE "InspectionResult" AS ENUM ('PASS','FAIL','NOT_APPLICABLE');

CREATE TABLE "HazardRegister" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "name" TEXT NOT NULL, "category" "HazardCategory" NOT NULL, "description" TEXT,
  "siteId" TEXT, "departmentId" TEXT, "relatedTask" TEXT, "existingControls" TEXT, "riskScore" INTEGER, "ownerId" TEXT,
  "reviewFrequencyDays" INTEGER, "lastReviewedAt" TIMESTAMP(3), "nextReviewAt" TIMESTAMP(3), "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HazardRegister_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HazardRegister_companyId_category_idx" ON "HazardRegister"("companyId","category");
CREATE INDEX "HazardRegister_companyId_isActive_idx" ON "HazardRegister"("companyId","isActive");

CREATE TABLE "RiskAssessment" (
  "id" TEXT NOT NULL, "assessmentNumber" TEXT NOT NULL, "companyId" TEXT NOT NULL, "type" "RiskAssessmentType" NOT NULL DEFAULT 'GENERAL_WORKPLACE',
  "title" TEXT NOT NULL, "hazardId" TEXT, "hazard" TEXT, "whoMayBeHarmed" TEXT, "existingControls" TEXT,
  "matrixSize" INTEGER NOT NULL DEFAULT 5, "likelihood" INTEGER NOT NULL, "impact" INTEGER NOT NULL,
  "initialScore" INTEGER NOT NULL, "initialRating" TEXT NOT NULL, "additionalControls" TEXT, "responsibleUserId" TEXT, "targetDate" TIMESTAMP(3),
  "residualLikelihood" INTEGER, "residualImpact" INTEGER, "residualScore" INTEGER, "residualRating" TEXT, "reviewDate" TIMESTAMP(3),
  "status" "RiskStatus" NOT NULL DEFAULT 'ACTIVE', "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RiskAssessment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RiskAssessment_assessmentNumber_key" ON "RiskAssessment"("assessmentNumber");
CREATE INDEX "RiskAssessment_companyId_status_idx" ON "RiskAssessment"("companyId","status");
CREATE INDEX "RiskAssessment_hazardId_idx" ON "RiskAssessment"("hazardId");

CREATE TABLE "RiskControl" (
  "id" TEXT NOT NULL, "riskAssessmentId" TEXT NOT NULL, "description" TEXT NOT NULL, "type" TEXT, "responsibleUserId" TEXT,
  "dueDate" TIMESTAMP(3), "isImplemented" BOOLEAN NOT NULL DEFAULT false, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RiskControl_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RiskControl_riskAssessmentId_idx" ON "RiskControl"("riskAssessmentId");

CREATE TABLE "InspectionTemplate" (
  "id" TEXT NOT NULL, "companyId" TEXT, "name" TEXT NOT NULL, "inspectionType" TEXT NOT NULL, "version" INTEGER NOT NULL DEFAULT 1,
  "items" JSONB NOT NULL, "isActive" BOOLEAN NOT NULL DEFAULT true, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InspectionTemplate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InspectionTemplate_companyId_isActive_idx" ON "InspectionTemplate"("companyId","isActive");

CREATE TABLE "Inspection" (
  "id" TEXT NOT NULL, "inspectionNumber" TEXT NOT NULL, "companyId" TEXT NOT NULL, "templateId" TEXT, "inspectionType" TEXT NOT NULL,
  "siteId" TEXT, "location" TEXT, "inspectorId" TEXT, "scheduledFor" TIMESTAMP(3), "performedAt" TIMESTAMP(3),
  "status" "InspectionStatus" NOT NULL DEFAULT 'SCHEDULED', "score" INTEGER, "passCount" INTEGER NOT NULL DEFAULT 0,
  "failCount" INTEGER NOT NULL DEFAULT 0, "naCount" INTEGER NOT NULL DEFAULT 0, "signatureKey" TEXT, "notes" TEXT, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Inspection_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Inspection_inspectionNumber_key" ON "Inspection"("inspectionNumber");
CREATE INDEX "Inspection_companyId_status_idx" ON "Inspection"("companyId","status");
CREATE INDEX "Inspection_inspectionType_idx" ON "Inspection"("inspectionType");

CREATE TABLE "InspectionFinding" (
  "id" TEXT NOT NULL, "inspectionId" TEXT NOT NULL, "itemText" TEXT NOT NULL, "result" "InspectionResult" NOT NULL, "comment" TEXT,
  "severity" "ReportSeverity", "photoKey" TEXT, "responsibleUserId" TEXT, "dueDate" TIMESTAMP(3), "correctiveActionId" TEXT, "serviceReportId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InspectionFinding_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InspectionFinding_inspectionId_idx" ON "InspectionFinding"("inspectionId");

ALTER TABLE "RiskControl" ADD CONSTRAINT "RiskControl_riskAssessmentId_fkey" FOREIGN KEY ("riskAssessmentId") REFERENCES "RiskAssessment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InspectionFinding" ADD CONSTRAINT "InspectionFinding_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "Inspection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
