-- A company's current truck/trailer documents, newest first, without a sort step.
CREATE INDEX IF NOT EXISTS "ComplianceDocument_companyId_isCurrent_ownerType_updatedAt_idx" ON "ComplianceDocument"("companyId", "isCurrent", "ownerType", "updatedAt" DESC);
