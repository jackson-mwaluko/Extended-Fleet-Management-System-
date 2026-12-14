-- Insurance (Phase 2 of the Compliance / Insurance / Finance integration):
-- providers, policies and the assets they cover, quotations, premium
-- instalments (paid through payment requests) and endorsements.
-- New tables only; nothing existing is changed. Safe to run twice.

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsuranceProvider" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InsuranceProvider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsurancePolicy" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "policyNumber" TEXT,
    "policyType" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'FLEET',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "coverage" TEXT,
    "conditions" TEXT,
    "sumInsured" DECIMAL(16,2),
    "premium" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "deductible" DECIMAL(16,2),
    "deductibleNote" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "paymentPlan" TEXT NOT NULL DEFAULT 'SINGLE',
    "renewedFromId" TEXT,
    "activatedAt" TIMESTAMP(3),
    "activatedById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "fileKey" TEXT,
    "fileUrl" TEXT,
    "fileName" TEXT,
    "notes" TEXT,
    "lastAlertDays" INTEGER,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "InsurancePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsurancePolicyAsset" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "assetType" TEXT NOT NULL,
    "vehicleId" TEXT,
    "trailerId" TEXT,
    "description" TEXT,
    "sumInsured" DECIMAL(16,2),
    "addedByEndorsementId" TEXT,
    "removedByEndorsementId" TEXT,
    "removedAt" TIMESTAMP(3),
    "complianceDocumentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InsurancePolicyAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsuranceQuotation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "policyId" TEXT,
    "providerId" TEXT NOT NULL,
    "premium" DECIMAL(16,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "deductible" DECIMAL(16,2),
    "coverage" TEXT,
    "validUntil" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "fileKey" TEXT,
    "fileUrl" TEXT,
    "fileName" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InsuranceQuotation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsuranceInstalment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "paymentRequestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InsuranceInstalment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsuranceEndorsement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "number" TEXT,
    "effectiveDate" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "premiumChange" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "paymentRequestId" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InsuranceEndorsement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceProvider_companyId_isActive_idx" ON "InsuranceProvider"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InsuranceProvider_companyId_name_key" ON "InsuranceProvider"("companyId", "name");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InsurancePolicy_reference_key" ON "InsurancePolicy"("reference");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsurancePolicy_companyId_status_endDate_idx" ON "InsurancePolicy"("companyId", "status", "endDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsurancePolicy_providerId_idx" ON "InsurancePolicy"("providerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsurancePolicy_renewedFromId_idx" ON "InsurancePolicy"("renewedFromId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsurancePolicyAsset_policyId_idx" ON "InsurancePolicyAsset"("policyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsurancePolicyAsset_vehicleId_idx" ON "InsurancePolicyAsset"("vehicleId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsurancePolicyAsset_trailerId_idx" ON "InsurancePolicyAsset"("trailerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceQuotation_policyId_idx" ON "InsuranceQuotation"("policyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceQuotation_providerId_idx" ON "InsuranceQuotation"("providerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceInstalment_companyId_dueDate_idx" ON "InsuranceInstalment"("companyId", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InsuranceInstalment_policyId_sequence_key" ON "InsuranceInstalment"("policyId", "sequence");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceEndorsement_policyId_idx" ON "InsuranceEndorsement"("policyId");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InsurancePolicy" ADD CONSTRAINT "InsurancePolicy_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "InsuranceProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InsurancePolicyAsset" ADD CONSTRAINT "InsurancePolicyAsset_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "InsurancePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InsuranceQuotation" ADD CONSTRAINT "InsuranceQuotation_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "InsurancePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InsuranceQuotation" ADD CONSTRAINT "InsuranceQuotation_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "InsuranceProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InsuranceInstalment" ADD CONSTRAINT "InsuranceInstalment_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "InsurancePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InsuranceEndorsement" ADD CONSTRAINT "InsuranceEndorsement_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "InsurancePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

