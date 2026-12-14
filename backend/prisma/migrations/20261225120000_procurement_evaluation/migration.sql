-- Centralized procurement, phase 2: quote evaluation, the recommendation with
-- its justification, and the second (award) approval. Idempotent.

-- Quotes: warranty, the buyer's quality score, and attached quotations / proformas.
ALTER TABLE "PurchaseQuote" ADD COLUMN IF NOT EXISTS "warrantyMonths" INTEGER;
ALTER TABLE "PurchaseQuote" ADD COLUMN IF NOT EXISTS "qualityScore" INTEGER;
ALTER TABLE "PurchaseQuote" ADD COLUMN IF NOT EXISTS "qualityNotes" TEXT;
ALTER TABLE "PurchaseQuote" ADD COLUMN IF NOT EXISTS "documents" JSONB;

-- RFQs: the recommendation, the evaluation it was based on, and the award approval.
-- status gains PENDING_APPROVAL (waiting for the second approval).
ALTER TABLE "PurchaseRfq" ADD COLUMN IF NOT EXISTS "recommendedQuoteId" TEXT;
ALTER TABLE "PurchaseRfq" ADD COLUMN IF NOT EXISTS "recommendation" TEXT;
ALTER TABLE "PurchaseRfq" ADD COLUMN IF NOT EXISTS "evaluation" JSONB;
ALTER TABLE "PurchaseRfq" ADD COLUMN IF NOT EXISTS "recommendedAt" TIMESTAMP(3);
ALTER TABLE "PurchaseRfq" ADD COLUMN IF NOT EXISTS "recommendedById" TEXT;
ALTER TABLE "PurchaseRfq" ADD COLUMN IF NOT EXISTS "approvalChain" JSONB;
ALTER TABLE "PurchaseRfq" ADD COLUMN IF NOT EXISTS "awardExpectedAt" TIMESTAMP(3);
ALTER TABLE "PurchaseRfq" ADD COLUMN IF NOT EXISTS "awardWarehouseId" TEXT;
ALTER TABLE "PurchaseRfq" ADD COLUMN IF NOT EXISTS "awardApprovedAt" TIMESTAMP(3);

-- Purchase events can belong to an RFQ (the award approval's history).
ALTER TABLE "PurchaseEvent" ADD COLUMN IF NOT EXISTS "rfqId" TEXT;
CREATE INDEX IF NOT EXISTS "PurchaseEvent_rfqId_idx" ON "PurchaseEvent"("rfqId");
