-- Insurance claims (Phase 3 of the Compliance / Insurance / Finance integration):
-- claims with their settlements, timeline and documents.
-- New tables only; nothing existing is changed. Safe to run twice.

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsuranceClaim" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "policyId" TEXT,
    "policyRef" TEXT,
    "serviceReportId" TEXT,
    "workshopJobId" TEXT,
    "vehicleId" TEXT,
    "trailerId" TEXT,
    "tripId" TEXT,
    "claimType" TEXT NOT NULL,
    "incidentDate" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "settlementMode" TEXT NOT NULL DEFAULT 'COMPANY',
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "estimatedLoss" DECIMAL(16,2),
    "repairCost" DECIMAL(16,2),
    "excess" DECIMAL(16,2),
    "insurerClaimRef" TEXT,
    "submittedAt" TIMESTAMP(3),
    "assessorName" TEXT,
    "assessmentDate" TIMESTAMP(3),
    "assessedAmount" DECIMAL(16,2),
    "assessmentNotes" TEXT,
    "approvedAmount" DECIMAL(16,2),
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "rejectedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "writeOffAmount" DECIMAL(16,2),
    "notes" TEXT,
    "lastReminderAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "InsuranceClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsuranceClaimSettlement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "mode" TEXT NOT NULL,
    "accountId" TEXT,
    "reference" TEXT,
    "status" TEXT NOT NULL DEFAULT 'RECORDED',
    "reversedAt" TIMESTAMP(3),
    "reversalReason" TEXT,
    "recordedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InsuranceClaimSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsuranceClaimEvent" (
    "id" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "userId" TEXT,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InsuranceClaimEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InsuranceClaimDocument" (
    "id" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "fileKey" TEXT,
    "fileUrl" TEXT,
    "fileName" TEXT NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InsuranceClaimDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InsuranceClaim_number_key" ON "InsuranceClaim"("number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceClaim_companyId_status_idx" ON "InsuranceClaim"("companyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceClaim_policyId_idx" ON "InsuranceClaim"("policyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceClaim_serviceReportId_idx" ON "InsuranceClaim"("serviceReportId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceClaim_workshopJobId_idx" ON "InsuranceClaim"("workshopJobId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceClaim_vehicleId_idx" ON "InsuranceClaim"("vehicleId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceClaimSettlement_claimId_idx" ON "InsuranceClaimSettlement"("claimId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceClaimSettlement_companyId_receivedAt_idx" ON "InsuranceClaimSettlement"("companyId", "receivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceClaimEvent_claimId_createdAt_idx" ON "InsuranceClaimEvent"("claimId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InsuranceClaimDocument_claimId_idx" ON "InsuranceClaimDocument"("claimId");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InsuranceClaimSettlement" ADD CONSTRAINT "InsuranceClaimSettlement_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "InsuranceClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InsuranceClaimEvent" ADD CONSTRAINT "InsuranceClaimEvent_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "InsuranceClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InsuranceClaimDocument" ADD CONSTRAINT "InsuranceClaimDocument_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "InsuranceClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

