-- Stores & Procurement phase B (2026-12-14): supplier buying terms per company,
-- requests for quotation (RFQ), suppliers' quotes and their line prices.
-- New tables only; nothing existing changes. Safe to run more than once.

-- CreateTable
CREATE TABLE IF NOT EXISTS "SupplierProfile" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "statusReason" TEXT,
    "categories" JSONB,
    "paymentTerms" TEXT,
    "leadTimeDays" INTEGER,
    "taxNumber" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PurchaseRfq" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "requisitionId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "dueAt" TIMESTAMP(3),
    "notes" TEXT,
    "awardedQuoteId" TEXT,
    "awardReason" TEXT,
    "awardedAt" TIMESTAMP(3),
    "awardedById" TEXT,
    "orderId" TEXT,
    "cancelReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseRfq_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PurchaseRfqLine" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "requisitionLineId" TEXT NOT NULL,
    "itemId" TEXT,
    "description" TEXT NOT NULL,
    "unit" TEXT,
    "quantity" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "PurchaseRfqLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PurchaseQuote" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "vendorId" TEXT,
    "supplierName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'INVITED',
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "deliveryDays" INTEGER,
    "validUntil" TIMESTAMP(3),
    "paymentTerms" TEXT,
    "reference" TEXT,
    "notes" TEXT,
    "receivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseQuote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PurchaseQuoteLine" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "rfqLineId" TEXT NOT NULL,
    "unitCost" DECIMAL(16,4),
    "available" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,

    CONSTRAINT "PurchaseQuoteLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SupplierProfile_companyId_status_idx" ON "SupplierProfile"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SupplierProfile_companyId_vendorId_key" ON "SupplierProfile"("companyId", "vendorId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseRfq_companyId_status_idx" ON "PurchaseRfq"("companyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseRfq_requisitionId_idx" ON "PurchaseRfq"("requisitionId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PurchaseRfq_companyId_number_key" ON "PurchaseRfq"("companyId", "number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseRfqLine_rfqId_idx" ON "PurchaseRfqLine"("rfqId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseQuote_rfqId_idx" ON "PurchaseQuote"("rfqId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseQuoteLine_quoteId_idx" ON "PurchaseQuoteLine"("quoteId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PurchaseQuoteLine_quoteId_rfqLineId_key" ON "PurchaseQuoteLine"("quoteId", "rfqLineId");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PurchaseRfqLine_rfqId_fkey') THEN
    ALTER TABLE "PurchaseRfqLine" ADD CONSTRAINT "PurchaseRfqLine_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "PurchaseRfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PurchaseQuote_rfqId_fkey') THEN
    ALTER TABLE "PurchaseQuote" ADD CONSTRAINT "PurchaseQuote_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "PurchaseRfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PurchaseQuoteLine_quoteId_fkey') THEN
    ALTER TABLE "PurchaseQuoteLine" ADD CONSTRAINT "PurchaseQuoteLine_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "PurchaseQuote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
