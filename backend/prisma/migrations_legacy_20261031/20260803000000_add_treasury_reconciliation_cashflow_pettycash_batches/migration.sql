-- Migration: add_treasury_reconciliation_cashflow_pettycash_batches
-- Adds bank-statement import + reconciliation, cash-flow forecasting, petty cash,
-- and payment batches / bank-file generation to the Treasury module.

-- CreateEnum
CREATE TYPE "BankStatementSource" AS ENUM ('MANUAL', 'CSV', 'OFX', 'API');
CREATE TYPE "BankStatementStatus" AS ENUM ('IMPORTED', 'RECONCILING', 'RECONCILED', 'CLOSED');
CREATE TYPE "ReconciliationStatus" AS ENUM ('UNMATCHED', 'SUGGESTED', 'MATCHED', 'IGNORED', 'MANUAL');
CREATE TYPE "CashFlowDirection" AS ENUM ('INFLOW', 'OUTFLOW');
CREATE TYPE "CashFlowCertainty" AS ENUM ('CONFIRMED', 'EXPECTED', 'SCENARIO');
CREATE TYPE "CashFlowEntrySource" AS ENUM ('MANUAL', 'PAYMENT_REQUEST', 'PAYROLL', 'RECURRING', 'BALANCE');
CREATE TYPE "PettyCashTxnType" AS ENUM ('REPLENISHMENT', 'EXPENSE', 'RETURN', 'ADJUSTMENT');
CREATE TYPE "PettyCashTxnStatus" AS ENUM ('RECORDED', 'APPROVED', 'REJECTED');
CREATE TYPE "PaymentBatchStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'FILE_GENERATED', 'SUBMITTED', 'COMPLETED', 'CANCELLED');
CREATE TYPE "BankFileFormat" AS ENUM ('CSV', 'TZ_EFT', 'PAIN_001');

-- BankStatement
CREATE TABLE "BankStatement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "statementDate" TIMESTAMP(3) NOT NULL,
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "openingBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "closingBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "source" "BankStatementSource" NOT NULL DEFAULT 'CSV',
    "status" "BankStatementStatus" NOT NULL DEFAULT 'IMPORTED',
    "fileName" TEXT,
    "lineCount" INTEGER NOT NULL DEFAULT 0,
    "matchedCount" INTEGER NOT NULL DEFAULT 0,
    "importedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BankStatement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BankStatement_companyId_bankAccountId_idx" ON "BankStatement"("companyId", "bankAccountId");
CREATE INDEX "BankStatement_companyId_status_idx" ON "BankStatement"("companyId", "status");

-- BankStatementLine
CREATE TABLE "BankStatementLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "statementId" TEXT NOT NULL,
    "valueDate" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "debit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "runningBalance" DECIMAL(18,2),
    "matchStatus" "ReconciliationStatus" NOT NULL DEFAULT 'UNMATCHED',
    "matchedExecutionId" TEXT,
    "matchedPaymentRequestId" TEXT,
    "matchScore" INTEGER,
    "matchedById" TEXT,
    "matchedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BankStatementLine_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BankStatementLine_statementId_matchStatus_idx" ON "BankStatementLine"("statementId", "matchStatus");
CREATE INDEX "BankStatementLine_companyId_idx" ON "BankStatementLine"("companyId");

-- CashFlowForecast
CREATE TABLE "CashFlowForecast" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "horizonDays" INTEGER NOT NULL DEFAULT 30,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "openingBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "includeScheduledPayments" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CashFlowForecast_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CashFlowForecast_companyId_isActive_idx" ON "CashFlowForecast"("companyId", "isActive");

-- CashFlowEntry
CREATE TABLE "CashFlowEntry" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "forecastId" TEXT NOT NULL,
    "entryDate" TIMESTAMP(3) NOT NULL,
    "direction" "CashFlowDirection" NOT NULL,
    "category" TEXT,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "certainty" "CashFlowCertainty" NOT NULL DEFAULT 'EXPECTED',
    "source" "CashFlowEntrySource" NOT NULL DEFAULT 'MANUAL',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CashFlowEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CashFlowEntry_forecastId_entryDate_idx" ON "CashFlowEntry"("forecastId", "entryDate");

-- PettyCashFund
CREATE TABLE "PettyCashFund" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "custodianId" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "floatAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currentBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "lowBalanceThreshold" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "bankAccountId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PettyCashFund_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PettyCashFund_companyId_isActive_idx" ON "PettyCashFund"("companyId", "isActive");

-- PettyCashTransaction
CREATE TABLE "PettyCashTransaction" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fundId" TEXT NOT NULL,
    "type" "PettyCashTxnType" NOT NULL,
    "txnDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" TEXT NOT NULL,
    "category" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "balanceAfter" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "reference" TEXT,
    "receiptUrl" TEXT,
    "status" "PettyCashTxnStatus" NOT NULL DEFAULT 'RECORDED',
    "recordedById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PettyCashTransaction_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PettyCashTransaction_fundId_txnDate_idx" ON "PettyCashTransaction"("fundId", "txnDate");
CREATE INDEX "PettyCashTransaction_companyId_status_idx" ON "PettyCashTransaction"("companyId", "status");

-- PaymentBatch
CREATE TABLE "PaymentBatch" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "method" "PaymentMethodType" NOT NULL DEFAULT 'BANK_TRANSFER',
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "status" "PaymentBatchStatus" NOT NULL DEFAULT 'DRAFT',
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "count" INTEGER NOT NULL DEFAULT 0,
    "scheduledDate" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "generatedById" TEXT,
    "generatedAt" TIMESTAMP(3),
    "fileFormat" "BankFileFormat",
    "fileName" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaymentBatch_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentBatch_number_key" ON "PaymentBatch"("number");
CREATE INDEX "PaymentBatch_companyId_status_idx" ON "PaymentBatch"("companyId", "status");

-- PaymentBatchItem
CREATE TABLE "PaymentBatchItem" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "paymentRequestId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "beneficiaryName" TEXT,
    "bankName" TEXT,
    "accountNumber" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "reference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentBatchItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentBatchItem_batchId_idx" ON "PaymentBatchItem"("batchId");
CREATE UNIQUE INDEX "PaymentBatchItem_batchId_paymentRequestId_key" ON "PaymentBatchItem"("batchId", "paymentRequestId");

-- Foreign keys (parent → child within this module)
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "BankStatement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CashFlowEntry" ADD CONSTRAINT "CashFlowEntry_forecastId_fkey" FOREIGN KEY ("forecastId") REFERENCES "CashFlowForecast"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PettyCashTransaction" ADD CONSTRAINT "PettyCashTransaction_fundId_fkey" FOREIGN KEY ("fundId") REFERENCES "PettyCashFund"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentBatchItem" ADD CONSTRAINT "PaymentBatchItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PaymentBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
