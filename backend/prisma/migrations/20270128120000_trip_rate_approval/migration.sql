-- Trip Control (QA fixes): a rate typed on a trip (not from an approved rate
-- card) prices the trip only once Finance approves it.
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "rateApprovedById" TEXT;
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "rateApprovedAt" TIMESTAMP(3);

-- Existing priced trips stay approved (as existing rate cards did).
UPDATE "Trip" SET "rateApprovedAt" = CURRENT_TIMESTAMP
WHERE "rate" IS NOT NULL AND "rate" > 0 AND "rateApprovedAt" IS NULL;
