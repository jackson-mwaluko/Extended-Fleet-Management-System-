-- V34: Trip overstay delay-explanation & TC review workflow.

ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "overstayReason" TEXT;
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "overstayExplanation" TEXT;
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "overstayExplainedAt" TIMESTAMP(3);
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "overstayReviewStatus" TEXT;
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "overstayReviewNote" TEXT;
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "overstayReviewedAt" TIMESTAMP(3);
ALTER TABLE "Trip" ADD COLUMN IF NOT EXISTS "overstayReviewedById" TEXT;
