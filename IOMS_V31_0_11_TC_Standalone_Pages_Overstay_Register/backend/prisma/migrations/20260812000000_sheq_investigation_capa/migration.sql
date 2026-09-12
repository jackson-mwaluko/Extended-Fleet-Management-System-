-- SHEQ Phase 2: investigation (§14), root cause (§15), CAPA (§16). Company-scoped.

CREATE TYPE "InvestigationMethod" AS ENUM ('FIVE_WHYS','FISHBONE','FAULT_TREE','HUMAN_FACTOR','BARRIER','TIMELINE');
CREATE TYPE "InvestigationStatus" AS ENUM ('DRAFT','IN_PROGRESS','PENDING_APPROVAL','APPROVED','REJECTED','CLOSED');
CREATE TYPE "RootCauseCategory" AS ENUM ('HUMAN_ERROR','INSUFFICIENT_TRAINING','FATIGUE','POOR_SUPERVISION','PROCEDURE_NOT_AVAILABLE','PROCEDURE_NOT_FOLLOWED','INADEQUATE_RISK_ASSESSMENT','EQUIPMENT_FAILURE','POOR_MAINTENANCE','DESIGN_PROBLEM','COMMUNICATION_FAILURE','INCORRECT_PLANNING','ENVIRONMENTAL_CONDITION','SUPPLIER_FAILURE','CONTRACTOR_FAILURE','MANAGEMENT_SYSTEM_WEAKNESS','INADEQUATE_PPE','INADEQUATE_EMERGENCY_RESPONSE','OTHER');
CREATE TYPE "CorrectiveActionType" AS ENUM ('CORRECTIVE','PREVENTIVE');
CREATE TYPE "CorrectiveActionStatus" AS ENUM ('PROPOSED','APPROVED','ASSIGNED','IN_PROGRESS','AWAITING_EVIDENCE','PENDING_VERIFICATION','COMPLETED','VERIFIED','REJECTED','OVERDUE','CLOSED');

CREATE TABLE "SheqInvestigation" (
  "id" TEXT NOT NULL, "investigationNumber" TEXT NOT NULL, "companyId" TEXT NOT NULL, "reportId" TEXT NOT NULL,
  "leadInvestigatorId" TEXT, "method" "InvestigationMethod", "scope" TEXT, "summary" TEXT, "timeline" TEXT, "conclusion" TEXT,
  "status" "InvestigationStatus" NOT NULL DEFAULT 'DRAFT', "approvedById" TEXT, "approvedAt" TIMESTAMP(3),
  "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqInvestigation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqInvestigation_investigationNumber_key" ON "SheqInvestigation"("investigationNumber");
CREATE INDEX "SheqInvestigation_companyId_reportId_idx" ON "SheqInvestigation"("companyId","reportId");
CREATE INDEX "SheqInvestigation_status_idx" ON "SheqInvestigation"("status");

CREATE TABLE "RootCause" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "reportId" TEXT NOT NULL, "investigationId" TEXT,
  "category" "RootCauseCategory" NOT NULL, "description" TEXT NOT NULL, "isPrimary" BOOLEAN NOT NULL DEFAULT false,
  "isContributing" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RootCause_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RootCause_reportId_idx" ON "RootCause"("reportId");
CREATE INDEX "RootCause_investigationId_idx" ON "RootCause"("investigationId");

CREATE TABLE "CorrectiveAction" (
  "id" TEXT NOT NULL, "actionNumber" TEXT NOT NULL, "companyId" TEXT NOT NULL, "reportId" TEXT NOT NULL, "investigationId" TEXT,
  "type" "CorrectiveActionType" NOT NULL DEFAULT 'CORRECTIVE', "description" TEXT NOT NULL, "responsibleUserId" TEXT, "responsibleDept" TEXT,
  "dueDate" TIMESTAMP(3), "priority" TEXT, "status" "CorrectiveActionStatus" NOT NULL DEFAULT 'PROPOSED', "completionPct" INTEGER NOT NULL DEFAULT 0,
  "requiredEvidence" TEXT, "completionNotes" TEXT, "completedById" TEXT, "completedAt" TIMESTAMP(3),
  "verificationRequired" BOOLEAN NOT NULL DEFAULT true, "verifiedById" TEXT, "verifiedAt" TIMESTAMP(3),
  "effectivenessReview" TEXT, "closureComments" TEXT, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CorrectiveAction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CorrectiveAction_actionNumber_key" ON "CorrectiveAction"("actionNumber");
CREATE INDEX "CorrectiveAction_companyId_reportId_idx" ON "CorrectiveAction"("companyId","reportId");
CREATE INDEX "CorrectiveAction_responsibleUserId_idx" ON "CorrectiveAction"("responsibleUserId");
CREATE INDEX "CorrectiveAction_status_idx" ON "CorrectiveAction"("status");

ALTER TABLE "RootCause" ADD CONSTRAINT "RootCause_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "SheqInvestigation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
