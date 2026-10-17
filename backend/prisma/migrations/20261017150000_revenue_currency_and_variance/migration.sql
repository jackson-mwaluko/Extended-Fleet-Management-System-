-- Currency on loading/offloading revenue, expected-vs-actual revenue at
-- offload, and company exchange rates for converted financial reporting.
ALTER TABLE "LoadingRecord" ADD COLUMN IF NOT EXISTS "currency" TEXT;

ALTER TABLE "OffloadingRecord" ADD COLUMN IF NOT EXISTS "currency" TEXT;
ALTER TABLE "OffloadingRecord" ADD COLUMN IF NOT EXISTS "expectedRevenue" DECIMAL(14,2);
ALTER TABLE "OffloadingRecord" ADD COLUMN IF NOT EXISTS "revenueVariance" DECIMAL(14,2);
ALTER TABLE "OffloadingRecord" ADD COLUMN IF NOT EXISTS "revenueVariancePercent" DECIMAL(8,2);
ALTER TABLE "OffloadingRecord" ADD COLUMN IF NOT EXISTS "revenueVarianceReason" TEXT;

CREATE TABLE IF NOT EXISTS "CompanyFxRate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "baseCurrency" TEXT NOT NULL,
    "quoteCurrency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyFxRate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CompanyFxRate_baseCurrency_quoteCurrency_effectiveFrom_idx" ON "CompanyFxRate"("baseCurrency", "quoteCurrency", "effectiveFrom");
CREATE INDEX IF NOT EXISTS "CompanyFxRate_companyId_idx" ON "CompanyFxRate"("companyId");
