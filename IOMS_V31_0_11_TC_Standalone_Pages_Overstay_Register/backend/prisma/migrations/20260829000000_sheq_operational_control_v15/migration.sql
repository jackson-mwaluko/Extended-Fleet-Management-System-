-- IOMS V15 — SHEQ Operational Control Centre
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'SHEQ_OFFICER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'SHEQ_MANAGER';

CREATE TYPE "SheqResponseType" AS ENUM ('ACKNOWLEDGEMENT','PUBLIC_RESPONSE','INTERNAL_NOTE','IMMEDIATE_ACTION','REQUEST_INFORMATION','FIELD_UPDATE','MANAGEMENT_DIRECTION','ESCALATION','RESOLUTION_NOTE');
CREATE TYPE "SheqResponseAudience" AS ENUM ('REPORTER','INTERNAL','MANAGEMENT');
CREATE TYPE "InspectionScheduleFrequency" AS ENUM ('DAILY','WEEKLY','MONTHLY','QUARTERLY','SEMI_ANNUAL','ANNUAL');
CREATE TYPE "ToolboxTalkStatus" AS ENUM ('PLANNED','COMPLETED','CANCELLED');

ALTER TABLE "ServiceReport"
  ADD COLUMN IF NOT EXISTS "eventAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "acknowledgedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "containedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "resolvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "closedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "lastResponseAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "thirdPartyInvolved" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "thirdPartyDetails" TEXT,
  ADD COLUMN IF NOT EXISTS "witnessDetails" TEXT,
  ADD COLUMN IF NOT EXISTS "medicalTreatment" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "lostTimeCase" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "lostDays" INTEGER,
  ADD COLUMN IF NOT EXISTS "fatalityCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "regulatorNotified" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "regulatorReference" TEXT,
  ADD COLUMN IF NOT EXISTS "estimatedLoss" DECIMAL(16,2),
  ADD COLUMN IF NOT EXISTS "immediateRiskControlled" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "sheqLinked" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "sheqLinkedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "sheqLinkReason" TEXT;

CREATE INDEX IF NOT EXISTS "ServiceReport_companyId_sheqLinked_status_idx" ON "ServiceReport"("companyId", "sheqLinked", "status");

-- Backfill existing direct SHEQ records plus Fleet/Workshop issues that already
-- carried a safety/health/quality relationship before V15 introduced the flag.
UPDATE "ServiceReport"
SET "sheqLinked" = true,
    "sheqLinkedAt" = COALESCE("sheqLinkedAt", "createdAt"),
    "sheqLinkReason" = COALESCE("sheqLinkReason", 'V15 backfill')
WHERE "serviceArea" IN ('SAFETY','HEALTH','ENVIRONMENT','QUALITY','SECURITY')
   OR "categoryCode" IN ('ROAD_ACCIDENT','ROAD_NEAR_MISS','UNSAFE_ROAD','BRAKE_PROBLEM','CARGO_DAMAGE','DRIVER_FATIGUE');

CREATE TABLE IF NOT EXISTS "SheqCaseResponse" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "type" "SheqResponseType" NOT NULL DEFAULT 'PUBLIC_RESPONSE',
  "audience" "SheqResponseAudience" NOT NULL DEFAULT 'REPORTER',
  "body" TEXT NOT NULL,
  "actionTaken" TEXT,
  "authorId" TEXT,
  "statusAfter" "ServiceReportStatus",
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SheqCaseResponse_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqCaseResponse_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ServiceReport"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "SheqCaseResponse_reportId_createdAt_idx" ON "SheqCaseResponse"("reportId", "createdAt");
CREATE INDEX IF NOT EXISTS "SheqCaseResponse_authorId_idx" ON "SheqCaseResponse"("authorId");

CREATE TABLE IF NOT EXISTS "SheqInspectionSchedule" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "inspectionType" TEXT NOT NULL,
  "templateId" TEXT,
  "siteId" TEXT,
  "location" TEXT,
  "responsibleId" TEXT,
  "frequency" "InspectionScheduleFrequency" NOT NULL DEFAULT 'MONTHLY',
  "nextDueAt" TIMESTAMP(3) NOT NULL,
  "lastGeneratedAt" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "notes" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqInspectionSchedule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SheqInspectionSchedule_companyId_isActive_nextDueAt_idx" ON "SheqInspectionSchedule"("companyId", "isActive", "nextDueAt");

CREATE TABLE IF NOT EXISTS "SheqToolboxTalk" (
  "id" TEXT NOT NULL,
  "talkNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "category" TEXT,
  "siteId" TEXT,
  "location" TEXT,
  "departmentId" TEXT,
  "scheduledFor" TIMESTAMP(3),
  "conductedAt" TIMESTAMP(3),
  "conductedById" TEXT,
  "status" "ToolboxTalkStatus" NOT NULL DEFAULT 'PLANNED',
  "summary" TEXT,
  "photoKeys" JSONB,
  "attachmentKey" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqToolboxTalk_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SheqToolboxTalk_talkNumber_key" ON "SheqToolboxTalk"("talkNumber");
CREATE INDEX IF NOT EXISTS "SheqToolboxTalk_companyId_status_idx" ON "SheqToolboxTalk"("companyId", "status");

CREATE TABLE IF NOT EXISTS "SheqToolboxAttendance" (
  "id" TEXT NOT NULL,
  "toolboxTalkId" TEXT NOT NULL,
  "employeeId" TEXT,
  "driverId" TEXT,
  "attendeeName" TEXT,
  "confirmedAt" TIMESTAMP(3),
  "signatureKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SheqToolboxAttendance_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqToolboxAttendance_toolboxTalkId_fkey" FOREIGN KEY ("toolboxTalkId") REFERENCES "SheqToolboxTalk"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "SheqToolboxAttendance_toolboxTalkId_idx" ON "SheqToolboxAttendance"("toolboxTalkId");
CREATE INDEX IF NOT EXISTS "SheqToolboxAttendance_employeeId_idx" ON "SheqToolboxAttendance"("employeeId");
CREATE INDEX IF NOT EXISTS "SheqToolboxAttendance_driverId_idx" ON "SheqToolboxAttendance"("driverId");

CREATE TABLE IF NOT EXISTS "SheqFleetEscalationRule" (
  "id" TEXT NOT NULL,
  "companyId" TEXT,
  "autoRoadPatrol" BOOLEAN NOT NULL DEFAULT true,
  "autoEmergencyReports" BOOLEAN NOT NULL DEFAULT true,
  "autoHighRiskTrip" BOOLEAN NOT NULL DEFAULT true,
  "safetyScoreThreshold" INTEGER NOT NULL DEFAULT 60,
  "violationCountThreshold" INTEGER NOT NULL DEFAULT 5,
  "noGoZoneAlwaysEscalate" BOOLEAN NOT NULL DEFAULT true,
  "notifyManagementCritical" BOOLEAN NOT NULL DEFAULT true,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqFleetEscalationRule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SheqFleetEscalationRule_companyId_key" ON "SheqFleetEscalationRule"("companyId");
