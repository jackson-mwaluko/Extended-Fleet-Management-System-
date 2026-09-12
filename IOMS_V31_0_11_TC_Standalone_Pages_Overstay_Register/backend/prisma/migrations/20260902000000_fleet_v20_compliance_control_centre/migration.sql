-- V20 Fleet Compliance Control Centre
-- Expands Fleet compliance from generic vehicle/driver documents into a
-- truck + trailer statutory compliance register with configurable requirements,
-- expiry tracking, optional evidence uploads and renewal history.

ALTER TYPE "ComplianceOwnerType" ADD VALUE IF NOT EXISTS 'TRAILER';
ALTER TYPE "ComplianceDocKind" ADD VALUE IF NOT EXISTS 'LATRA';
ALTER TYPE "ComplianceDocKind" ADD VALUE IF NOT EXISTS 'COMESA';
ALTER TYPE "ComplianceDocKind" ADD VALUE IF NOT EXISTS 'C28';
ALTER TYPE "ComplianceDocKind" ADD VALUE IF NOT EXISTS 'C40';
ALTER TYPE "ComplianceDocKind" ADD VALUE IF NOT EXISTS 'CARBON_TAX';
ALTER TYPE "ComplianceDocKind" ADD VALUE IF NOT EXISTS 'SAFETY_STICKER';

ALTER TABLE "Vehicle"
  ADD COLUMN IF NOT EXISTS "firstRegistrationDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "complianceRemarks" TEXT;

ALTER TABLE "Trailer"
  ADD COLUMN IF NOT EXISTS "firstRegistrationDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "complianceRemarks" TEXT;

ALTER TABLE "ComplianceDocument"
  ADD COLUMN IF NOT EXISTS "trailerId" TEXT,
  ADD COLUMN IF NOT EXISTS "remarks" TEXT,
  ADD COLUMN IF NOT EXISTS "fileUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "fileName" TEXT,
  ADD COLUMN IF NOT EXISTS "mimeType" TEXT,
  ADD COLUMN IF NOT EXISTS "isCurrent" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "verifiedById" TEXT,
  ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "ComplianceDocument_trailerId_idx" ON "ComplianceDocument"("trailerId");
CREATE INDEX IF NOT EXISTS "ComplianceDocument_companyId_ownerType_kind_isCurrent_idx"
  ON "ComplianceDocument"("companyId", "ownerType", "kind", "isCurrent");

CREATE TABLE IF NOT EXISTS "FleetComplianceRequirement" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "ownerType" "ComplianceOwnerType" NOT NULL,
  "kind" "ComplianceDocKind" NOT NULL,
  "label" TEXT,
  "required" BOOLEAN NOT NULL DEFAULT true,
  "blocksTrip" BOOLEAN NOT NULL DEFAULT false,
  "alertDays" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetComplianceRequirement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "FleetComplianceRequirement_companyId_ownerType_kind_key"
  ON "FleetComplianceRequirement"("companyId", "ownerType", "kind");
CREATE INDEX IF NOT EXISTS "FleetComplianceRequirement_companyId_ownerType_isActive_idx"
  ON "FleetComplianceRequirement"("companyId", "ownerType", "isActive");
