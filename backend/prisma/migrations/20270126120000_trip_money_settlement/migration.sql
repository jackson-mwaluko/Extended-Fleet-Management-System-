-- Trip Control phase 3: how fleet payables were paid, and driver advance recoveries.
-- A trip expense or driver earning paid outside Treasury keeps its payment record
-- (reference, evidence, account) so it clears what is owed in the books.
ALTER TABLE "TripExpense" ADD COLUMN "paidAt" TIMESTAMP(3);
ALTER TABLE "TripExpense" ADD COLUMN "paidById" TEXT;
ALTER TABLE "TripExpense" ADD COLUMN "paidVia" TEXT;
ALTER TABLE "TripExpense" ADD COLUMN "paymentReference" TEXT;
ALTER TABLE "TripExpense" ADD COLUMN "paymentEvidenceKey" TEXT;
ALTER TABLE "TripExpense" ADD COLUMN "paidAccountId" TEXT;

ALTER TABLE "FleetEarning" ADD COLUMN "paidAt" TIMESTAMP(3);
ALTER TABLE "FleetEarning" ADD COLUMN "paidById" TEXT;
ALTER TABLE "FleetEarning" ADD COLUMN "paidVia" TEXT;
ALTER TABLE "FleetEarning" ADD COLUMN "paymentMethod" TEXT;
ALTER TABLE "FleetEarning" ADD COLUMN "paymentReference" TEXT;
ALTER TABLE "FleetEarning" ADD COLUMN "paymentEvidenceKey" TEXT;
ALTER TABLE "FleetEarning" ADD COLUMN "paidAccountId" TEXT;

-- CreateTable
CREATE TABLE "DriverAdvanceRecovery" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "evidenceKey" TEXT,
    "accountId" TEXT,
    "note" TEXT,
    "recoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DriverAdvanceRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DriverAdvanceRecovery_tripId_idx" ON "DriverAdvanceRecovery"("tripId");

-- CreateIndex
CREATE INDEX "DriverAdvanceRecovery_companyId_recoveredAt_idx" ON "DriverAdvanceRecovery"("companyId", "recoveredAt");
