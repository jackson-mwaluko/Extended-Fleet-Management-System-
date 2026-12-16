-- Payment requests phase 1: request types, beneficiary lines (bulk and account funding), line-level documents, corporate card.
-- AlterEnum
ALTER TYPE "PaymentMethodType" ADD VALUE IF NOT EXISTS 'CORPORATE_CARD';

-- AlterTable
ALTER TABLE "PaymentRequest" ADD COLUMN IF NOT EXISTS "requestType" TEXT NOT NULL DEFAULT 'PAYMENT';

-- AlterTable
ALTER TABLE "PaymentSupportingDocument" ADD COLUMN IF NOT EXISTS "lineId" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "PaymentRequestLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "beneficiaryId" TEXT,
    "beneficiaryBankAccountId" TEXT,
    "beneficiaryName" TEXT NOT NULL,
    "beneficiaryType" TEXT,
    "fundAccountId" TEXT,
    "paymentMethod" TEXT NOT NULL DEFAULT 'BANK_TRANSFER',
    "bankName" TEXT,
    "branchName" TEXT,
    "accountName" TEXT,
    "accountNumber" TEXT,
    "swiftCode" TEXT,
    "iban" TEXT,
    "country" TEXT,
    "mobileNetwork" TEXT,
    "mobileNumber" TEXT,
    "chequePayee" TEXT,
    "cardReference" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "purpose" TEXT,
    "reference" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "paidAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paidAt" TIMESTAMP(3),
    "paymentReference" TEXT,
    "duplicateOf" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentRequestLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentRequestLine_requestId_sequence_idx" ON "PaymentRequestLine"("requestId", "sequence");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentRequestLine_companyId_accountNumber_idx" ON "PaymentRequestLine"("companyId", "accountNumber");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentRequestLine_companyId_mobileNumber_idx" ON "PaymentRequestLine"("companyId", "mobileNumber");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "PaymentRequestLine" ADD CONSTRAINT "PaymentRequestLine_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

