-- Payment requests phase 2: amendments by Finance or by the requester, with old and new values.
-- CreateTable
CREATE TABLE IF NOT EXISTS "PaymentRequestAmendment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "userId" TEXT,
    "userRole" TEXT,
    "byFinance" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "material" BOOLEAN NOT NULL DEFAULT false,
    "reapproval" BOOLEAN NOT NULL DEFAULT false,
    "statusBefore" TEXT,
    "statusAfter" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentRequestAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentRequestAmendment_requestId_createdAt_idx" ON "PaymentRequestAmendment"("requestId", "createdAt");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "PaymentRequestAmendment" ADD CONSTRAINT "PaymentRequestAmendment_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


