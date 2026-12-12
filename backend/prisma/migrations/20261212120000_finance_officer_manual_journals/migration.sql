-- Finance Officer login role (between Finance Assistant and Finance Manager).
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'FINANCE_OFFICER';

-- Manual journals (Finance adjustments posted to the ledgers once approved).
-- CreateTable
CREATE TABLE "FinJournalEntry" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "entryDate" TIMESTAMP(3) NOT NULL,
    "memo" TEXT NOT NULL,
    "reference" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "lines" JSONB NOT NULL,
    "total" DECIMAL(16,2) NOT NULL,
    "documentKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "rejectionReason" TEXT,
    "reversalReason" TEXT,
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinJournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinJournalEntry_companyId_status_idx" ON "FinJournalEntry"("companyId", "status");

-- CreateIndex
CREATE INDEX "FinJournalEntry_companyId_entryDate_idx" ON "FinJournalEntry"("companyId", "entryDate");

-- CreateIndex
CREATE UNIQUE INDEX "FinJournalEntry_companyId_number_key" ON "FinJournalEntry"("companyId", "number");

