-- V27 — dynamic Fleet Compliance types + type-code preservation.
-- Existing enum kinds remain as a compatibility bucket; custom types store kind=OTHER
-- and their stable business code in typeCode.

CREATE TABLE IF NOT EXISTS "FleetComplianceType" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "description" TEXT,
  "appliesTo" TEXT NOT NULL DEFAULT 'VEHICLE,TRAILER',
  "requiresExpiry" BOOLEAN NOT NULL DEFAULT TRUE,
  "requiredByDefault" BOOLEAN NOT NULL DEFAULT FALSE,
  "blocksTripByDefault" BOOLEAN NOT NULL DEFAULT FALSE,
  "operationScopes" TEXT NOT NULL DEFAULT 'ALL',
  "minimumValidityDays" INTEGER,
  "alertDays" TEXT,
  "isSystem" BOOLEAN NOT NULL DEFAULT FALSE,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FleetComplianceType_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "FleetComplianceType_companyId_code_key" ON "FleetComplianceType"("companyId","code");
CREATE INDEX IF NOT EXISTS "FleetComplianceType_companyId_isActive_sortOrder_idx" ON "FleetComplianceType"("companyId","isActive","sortOrder");

ALTER TABLE "FleetComplianceRequirement" ADD COLUMN IF NOT EXISTS "typeCode" TEXT;
UPDATE "FleetComplianceRequirement" SET "typeCode" = "kind"::text WHERE "typeCode" IS NULL OR BTRIM("typeCode") = '';
ALTER TABLE "FleetComplianceRequirement" ALTER COLUMN "typeCode" SET NOT NULL;
DROP INDEX IF EXISTS "FleetComplianceRequirement_companyId_ownerType_kind_key";
CREATE UNIQUE INDEX IF NOT EXISTS "FleetComplianceRequirement_companyId_ownerType_typeCode_key" ON "FleetComplianceRequirement"("companyId","ownerType","typeCode");
CREATE INDEX IF NOT EXISTS "FleetComplianceRequirement_companyId_typeCode_idx" ON "FleetComplianceRequirement"("companyId","typeCode");

ALTER TABLE "ComplianceDocument" ADD COLUMN IF NOT EXISTS "typeCode" TEXT;
UPDATE "ComplianceDocument" SET "typeCode" = "kind"::text WHERE "typeCode" IS NULL OR BTRIM("typeCode") = '';
ALTER TABLE "ComplianceDocument" ALTER COLUMN "typeCode" SET NOT NULL;
CREATE INDEX IF NOT EXISTS "ComplianceDocument_companyId_ownerType_typeCode_isCurrent_idx" ON "ComplianceDocument"("companyId","ownerType","typeCode","isCurrent");
