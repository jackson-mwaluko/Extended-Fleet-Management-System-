-- Treasury phase 3: minimum balances, restricted cash, transfers (internal and intercompany), facilities and their schedules, bank guarantees.
-- AlterTable
ALTER TABLE "FinAccount" ADD COLUMN IF NOT EXISTS "minimumBalance" DECIMAL(16,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE IF NOT EXISTS "TreasuryRestriction" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "kind" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endDate" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "releasedById" TEXT,
    "releaseNote" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreasuryRestriction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TreasuryTransfer" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromCompanyId" TEXT NOT NULL,
    "fromAccountId" TEXT NOT NULL,
    "toCompanyId" TEXT NOT NULL,
    "toAccountId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "toAmount" DECIMAL(18,2) NOT NULL,
    "toCurrency" TEXT NOT NULL,
    "valueDate" TIMESTAMP(3) NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'FUNDING',
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "releaseLevels" JSONB,
    "releaseApprovals" JSONB,
    "releaseSubmittedAt" TIMESTAMP(3),
    "returnedReason" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reference" TEXT,
    "transferGroup" TEXT,
    "completedAt" TIMESTAMP(3),
    "completedById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreasuryTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TreasuryFacility" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "lender" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reference" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "limitAmount" DECIMAL(18,2) NOT NULL,
    "interestRate" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "startDate" TIMESTAMP(3) NOT NULL,
    "maturityDate" TIMESTAMP(3),
    "accountId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "covenants" TEXT,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreasuryFacility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TreasuryFacilityMovement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "principal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "interest" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "fees" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "reference" TEXT,
    "note" TEXT,
    "instalmentId" TEXT,
    "batchItemId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TreasuryFacilityMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TreasuryFacilityInstalment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "principal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "interest" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "fees" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DUE',
    "paidAt" TIMESTAMP(3),
    "movementId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreasuryFacilityInstalment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TreasuryGuarantee" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "issuingBank" TEXT NOT NULL,
    "beneficiary" TEXT NOT NULL,
    "purpose" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "issueDate" TIMESTAMP(3) NOT NULL,
    "expiryDate" TIMESTAMP(3) NOT NULL,
    "facilityId" TEXT,
    "marginAccountId" TEXT,
    "marginAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "closeNote" TEXT,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreasuryGuarantee_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryRestriction_accountId_releasedAt_idx" ON "TreasuryRestriction"("accountId", "releasedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryRestriction_companyId_idx" ON "TreasuryRestriction"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "TreasuryTransfer_number_key" ON "TreasuryTransfer"("number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryTransfer_fromCompanyId_status_idx" ON "TreasuryTransfer"("fromCompanyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryTransfer_toCompanyId_status_idx" ON "TreasuryTransfer"("toCompanyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryFacility_companyId_status_idx" ON "TreasuryFacility"("companyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryFacilityMovement_facilityId_date_idx" ON "TreasuryFacilityMovement"("facilityId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryFacilityMovement_companyId_date_idx" ON "TreasuryFacilityMovement"("companyId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryFacilityInstalment_facilityId_status_dueDate_idx" ON "TreasuryFacilityInstalment"("facilityId", "status", "dueDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryFacilityInstalment_companyId_status_dueDate_idx" ON "TreasuryFacilityInstalment"("companyId", "status", "dueDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TreasuryGuarantee_companyId_status_expiryDate_idx" ON "TreasuryGuarantee"("companyId", "status", "expiryDate");


