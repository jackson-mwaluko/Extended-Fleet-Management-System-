-- Treasury phase 1: the old PaymentBatch tables become Treasury payment instructions (maker-checker, lines for payment requests and supplier bills).
-- AlterTable
ALTER TABLE "PaymentBatch" ADD COLUMN IF NOT EXISTS "cancelReason" TEXT,
ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "cancelledById" TEXT,
ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "notes" TEXT,
ADD COLUMN IF NOT EXISTS "priority" TEXT NOT NULL DEFAULT 'NORMAL',
ADD COLUMN IF NOT EXISTS "processingAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "releaseApprovals" JSONB,
ADD COLUMN IF NOT EXISTS "releaseLevels" JSONB,
ADD COLUMN IF NOT EXISTS "releaseSubmittedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "returnedReason" TEXT;

-- AlterTable
ALTER TABLE "PaymentBatchItem" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'TZS',
ADD COLUMN IF NOT EXISTS "department" TEXT,
ADD COLUMN IF NOT EXISTS "description" TEXT,
ADD COLUMN IF NOT EXISTS "dueDate" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "duplicateOf" JSONB,
ADD COLUMN IF NOT EXISTS "executionId" TEXT,
ADD COLUMN IF NOT EXISTS "failureReason" TEXT,
ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "sourceId" TEXT,
ADD COLUMN IF NOT EXISTS "sourceNumber" TEXT,
ADD COLUMN IF NOT EXISTS "sourceType" TEXT NOT NULL DEFAULT 'PAYMENT_REQUEST',
ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'PENDING',
ALTER COLUMN "paymentRequestId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentBatchItem_sourceType_sourceId_status_idx" ON "PaymentBatchItem"("sourceType", "sourceId", "status");

