-- SHEQ registers: PPE (§25), training (§26), compliance (§27), controlled docs
-- (§28), emergency drills (§24), audit (§20). Company-scoped.

CREATE TYPE "PpeType" AS ENUM ('HELMET','REFLECTIVE_VEST','SAFETY_BOOTS','GLOVES','EYE_PROTECTION','HEARING_PROTECTION','RESPIRATOR','COVERALLS','FALL_PROTECTION','RAIN_GEAR','OTHER');
CREATE TYPE "ComplianceStatus" AS ENUM ('COMPLIANT','NON_COMPLIANT','PENDING','NOT_APPLICABLE');
CREATE TYPE "DocumentStatus" AS ENUM ('DRAFT','ACTIVE','UNDER_REVIEW','SUPERSEDED','ARCHIVED');
CREATE TYPE "DrillType" AS ENUM ('FIRE','SPILL_RESPONSE','VEHICLE_ACCIDENT','MEDICAL_EMERGENCY','SECURITY','EVACUATION');
CREATE TYPE "AuditStatus" AS ENUM ('PLANNED','IN_PROGRESS','COMPLETED','CLOSED','CANCELLED');
CREATE TYPE "AuditFindingClass" AS ENUM ('MAJOR_NONCONFORMITY','MINOR_NONCONFORMITY','OBSERVATION','OPPORTUNITY','POSITIVE_PRACTICE');

CREATE TABLE "PpeIssue" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "employeeId" TEXT, "driverId" TEXT, "ppeType" "PpeType" NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 1, "size" TEXT, "condition" TEXT, "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "replacementDue" TIMESTAMP(3), "expiryDate" TIMESTAMP(3), "returnedAt" TIMESTAMP(3), "issuedById" TEXT, "inspectionResult" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "PpeIssue_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PpeIssue_companyId_employeeId_idx" ON "PpeIssue"("companyId","employeeId");
CREATE INDEX "PpeIssue_companyId_ppeType_idx" ON "PpeIssue"("companyId","ppeType");

CREATE TABLE "ComplianceRequirement" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "requirement" TEXT NOT NULL, "regulation" TEXT, "licenceRef" TEXT,
  "responsibleId" TEXT, "siteId" TEXT, "effectiveDate" TIMESTAMP(3), "expiryDate" TIMESTAMP(3),
  "status" "ComplianceStatus" NOT NULL DEFAULT 'PENDING', "evidenceKey" TEXT, "reviewFrequencyDays" INTEGER, "nextReviewAt" TIMESTAMP(3),
  "actionRequired" TEXT, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ComplianceRequirement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ComplianceRequirement_companyId_status_idx" ON "ComplianceRequirement"("companyId","status");

CREATE TABLE "ControlledDocument" (
  "id" TEXT NOT NULL, "documentNumber" TEXT NOT NULL, "companyId" TEXT NOT NULL, "title" TEXT NOT NULL, "category" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1, "ownerId" TEXT, "approverId" TEXT, "effectiveDate" TIMESTAMP(3), "reviewDate" TIMESTAMP(3),
  "expiryDate" TIMESTAMP(3), "status" "DocumentStatus" NOT NULL DEFAULT 'DRAFT', "supersedesId" TEXT, "fileKey" TEXT,
  "acknowledgementRequired" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ControlledDocument_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ControlledDocument_documentNumber_key" ON "ControlledDocument"("documentNumber");
CREATE INDEX "ControlledDocument_companyId_status_idx" ON "ControlledDocument"("companyId","status");

CREATE TABLE "SheqTrainingRequirement" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "employeeId" TEXT, "trainingName" TEXT NOT NULL, "required" BOOLEAN NOT NULL DEFAULT true,
  "completedAt" TIMESTAMP(3), "expiryDate" TIMESTAMP(3), "status" TEXT NOT NULL DEFAULT 'PENDING', "evidenceKey" TEXT, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqTrainingRequirement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SheqTrainingRequirement_companyId_employeeId_idx" ON "SheqTrainingRequirement"("companyId","employeeId");

CREATE TABLE "EmergencyDrill" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "drillType" "DrillType" NOT NULL, "siteId" TEXT, "location" TEXT,
  "scheduledFor" TIMESTAMP(3), "conductedAt" TIMESTAMP(3), "attendeeCount" INTEGER, "findings" TEXT, "correctiveActionId" TEXT,
  "conductedById" TEXT, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmergencyDrill_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EmergencyDrill_companyId_drillType_idx" ON "EmergencyDrill"("companyId","drillType");

CREATE TABLE "AuditPlan" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "title" TEXT NOT NULL, "year" INTEGER NOT NULL, "scope" TEXT, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AuditPlan_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AuditPlan_companyId_year_idx" ON "AuditPlan"("companyId","year");

CREATE TABLE "SheqAudit" (
  "id" TEXT NOT NULL, "auditNumber" TEXT NOT NULL, "companyId" TEXT NOT NULL, "planId" TEXT, "title" TEXT NOT NULL, "scope" TEXT,
  "criteria" TEXT, "siteId" TEXT, "departmentId" TEXT, "leadAuditorId" TEXT, "scheduledFor" TIMESTAMP(3), "performedAt" TIMESTAMP(3),
  "status" "AuditStatus" NOT NULL DEFAULT 'PLANNED', "managementResponse" TEXT, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqAudit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqAudit_auditNumber_key" ON "SheqAudit"("auditNumber");
CREATE INDEX "SheqAudit_companyId_status_idx" ON "SheqAudit"("companyId","status");

CREATE TABLE "AuditFinding" (
  "id" TEXT NOT NULL, "auditId" TEXT NOT NULL, "classification" "AuditFindingClass" NOT NULL, "description" TEXT NOT NULL, "clause" TEXT,
  "correctiveActionId" TEXT, "responsibleId" TEXT, "dueDate" TIMESTAMP(3), "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AuditFinding_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AuditFinding_auditId_idx" ON "AuditFinding"("auditId");

ALTER TABLE "SheqAudit" ADD CONSTRAINT "SheqAudit_planId_fkey" FOREIGN KEY ("planId") REFERENCES "AuditPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AuditFinding" ADD CONSTRAINT "AuditFinding_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "SheqAudit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
