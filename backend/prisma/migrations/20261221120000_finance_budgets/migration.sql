-- Finance: versioned annual budgets. One company, one calendar year, many
-- versions, each with monthly amounts per P&L account. New tables only;
-- nothing existing is changed. Safe to run twice.

-- CreateTable
CREATE TABLE IF NOT EXISTS "FinBudget" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fiscalYear" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "ownerId" TEXT,
    "assumptions" TEXT,
    "basedOnId" TEXT,
    "submittedAt" TIMESTAMP(3),
    "submittedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "rejectedAt" TIMESTAMP(3),
    "rejectedById" TEXT,
    "rejectionReason" TEXT,
    "supersededAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinBudget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "FinBudgetLine" (
    "id" TEXT NOT NULL,
    "budgetId" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL,
    "month" INTEGER NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "note" TEXT,

    CONSTRAINT "FinBudgetLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "FinBudget_companyId_fiscalYear_version_key" ON "FinBudget"("companyId", "fiscalYear", "version");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FinBudget_companyId_fiscalYear_status_idx" ON "FinBudget"("companyId", "fiscalYear", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "FinBudgetLine_budgetId_accountKey_month_key" ON "FinBudgetLine"("budgetId", "accountKey", "month");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FinBudgetLine_budgetId_idx" ON "FinBudgetLine"("budgetId");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "FinBudgetLine" ADD CONSTRAINT "FinBudgetLine_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "FinBudget"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
