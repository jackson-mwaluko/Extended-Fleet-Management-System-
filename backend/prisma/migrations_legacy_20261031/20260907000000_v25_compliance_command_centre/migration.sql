-- V25 Compliance Command Centre
-- Adds document verification workflow, verified-document dispatch policy and
-- full gate snapshots. Existing compliance records are backfilled as VERIFIED
-- when they already carry a verifiedById/verifiedAt marker; all other historical
-- rows remain PENDING until Compliance verifies them.

DO $$ BEGIN
  CREATE TYPE "ComplianceVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "FleetSetting"
  ADD COLUMN IF NOT EXISTS "complianceRequireVerifiedDocuments" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "ComplianceDocument"
  ADD COLUMN IF NOT EXISTS "verificationStatus" "ComplianceVerificationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "verificationComment" TEXT,
  ADD COLUMN IF NOT EXISTS "rejectedById" TEXT,
  ADD COLUMN IF NOT EXISTS "rejectedAt" TIMESTAMP(3);

UPDATE "ComplianceDocument"
SET "verificationStatus" = 'VERIFIED'
WHERE ("verifiedById" IS NOT NULL OR "verifiedAt" IS NOT NULL)
  AND "verificationStatus" = 'PENDING';

ALTER TABLE "FleetComplianceGateEvent"
  ADD COLUMN IF NOT EXISTS "checked" JSONB;

CREATE INDEX IF NOT EXISTS "ComplianceDocument_companyId_verificationStatus_isCurrent_idx"
  ON "ComplianceDocument"("companyId", "verificationStatus", "isCurrent");
