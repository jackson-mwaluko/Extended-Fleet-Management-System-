-- Treasury phase 2: posting of the payments Treasury posts itself, paid fields on Finance expenses, recurring payment templates.
-- AlterTable
ALTER TABLE "PaymentBatchItem" ADD COLUMN IF NOT EXISTS "posting" JSONB;

-- AlterTable
ALTER TABLE "FinExpense" ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "paidById" TEXT,
ADD COLUMN IF NOT EXISTS "paymentReference" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "TreasuryRecurringPayment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "department" TEXT,
    "payee" TEXT,
    "description" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "frequency" TEXT NOT NULL,
    "nextDueDate" TIMESTAMP(3) NOT NULL,
    "leadDays" INTEGER NOT NULL DEFAULT 7,
    "endDate" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastRaisedFor" TIMESTAMP(3),
    "lastRequestId" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreasuryRecurringPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryRecurringPayment_companyId_isActive_nextDueDate_idx" ON "TreasuryRecurringPayment"("companyId", "isActive", "nextDueDate");

