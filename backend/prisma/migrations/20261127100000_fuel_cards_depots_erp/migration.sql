-- AlterTable
ALTER TABLE "FuelTransaction" ADD COLUMN     "depotId" TEXT,
ADD COLUMN     "fuelCardId" TEXT,
ADD COLUMN     "voucherId" TEXT;

-- CreateTable
CREATE TABLE "FuelCard" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "cardLast4" TEXT NOT NULL,
    "label" TEXT,
    "vehicleId" TEXT,
    "driverId" TEXT,
    "monthlyLimit" DECIMAL(14,2),
    "monthlyLimitLitres" DECIMAL(10,2),
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "expiresAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelVoucher" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "provider" TEXT,
    "station" TEXT,
    "litres" DECIMAL(10,2),
    "amount" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "vehicleId" TEXT,
    "tripId" TEXT,
    "driverId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "expiresAt" TIMESTAMP(3),
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issuedById" TEXT,
    "redeemedAt" TIMESTAMP(3),
    "fuelTransactionId" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelVoucher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelStatementImport" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "fileName" TEXT,
    "periodFrom" TIMESTAMP(3),
    "periodTo" TIMESTAMP(3),
    "lines" INTEGER NOT NULL DEFAULT 0,
    "matched" INTEGER NOT NULL DEFAULT 0,
    "mismatched" INTEGER NOT NULL DEFAULT 0,
    "unmatched" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "totalAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "importedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FuelStatementImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelStatementLine" (
    "id" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "txnDate" TIMESTAMP(3) NOT NULL,
    "cardLast4" TEXT,
    "voucherNumber" TEXT,
    "vehicleReg" TEXT,
    "station" TEXT,
    "reference" TEXT,
    "litres" DECIMAL(10,2) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "matchStatus" TEXT NOT NULL DEFAULT 'UNMATCHED',
    "matchedBy" TEXT,
    "fuelTransactionId" TEXT,
    "litresDiff" DECIMAL(10,2),
    "amountDiff" DECIMAL(14,2),
    "fingerprint" TEXT NOT NULL,
    "resolvedById" TEXT,
    "resolvedNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FuelStatementLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelDepot" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "location" TEXT,
    "fuelType" TEXT NOT NULL DEFAULT 'DIESEL',
    "capacityL" DECIMAL(12,2),
    "balanceL" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "avgCost" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelDepot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelDepotMovement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "depotId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "movedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "litres" DECIMAL(12,2) NOT NULL,
    "unitCost" DECIMAL(12,4) NOT NULL,
    "totalCost" DECIMAL(16,2) NOT NULL,
    "balanceAfterL" DECIMAL(12,2) NOT NULL,
    "avgCostAfter" DECIMAL(12,4) NOT NULL,
    "supplierName" TEXT,
    "supplierBillId" TEXT,
    "fuelTransactionId" TEXT,
    "vehicleId" TEXT,
    "tripId" TEXT,
    "dipReadingL" DECIMAL(12,2),
    "reference" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FuelDepotMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinGlMapping" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "glCode" TEXT NOT NULL,
    "glName" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinGlMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinExportBatch" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "periodFrom" TIMESTAMP(3) NOT NULL,
    "periodTo" TIMESTAMP(3) NOT NULL,
    "documents" JSONB NOT NULL,
    "entries" INTEGER NOT NULL,
    "totalDebit" DECIMAL(16,2) NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinExportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripGpsDistance" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "km" DECIMAL(10,1) NOT NULL,
    "points" INTEGER NOT NULL,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "firstAt" TIMESTAMP(3),
    "lastAt" TIMESTAMP(3),
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TripGpsDistance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FuelCard_companyId_status_idx" ON "FuelCard"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FuelCard_companyId_provider_cardLast4_key" ON "FuelCard"("companyId", "provider", "cardLast4");

-- CreateIndex
CREATE INDEX "FuelVoucher_companyId_status_idx" ON "FuelVoucher"("companyId", "status");

-- CreateIndex
CREATE INDEX "FuelVoucher_tripId_idx" ON "FuelVoucher"("tripId");

-- CreateIndex
CREATE UNIQUE INDEX "FuelVoucher_companyId_number_key" ON "FuelVoucher"("companyId", "number");

-- CreateIndex
CREATE INDEX "FuelStatementImport_companyId_createdAt_idx" ON "FuelStatementImport"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "FuelStatementLine_importId_idx" ON "FuelStatementLine"("importId");

-- CreateIndex
CREATE INDEX "FuelStatementLine_companyId_fingerprint_idx" ON "FuelStatementLine"("companyId", "fingerprint");

-- CreateIndex
CREATE INDEX "FuelStatementLine_fuelTransactionId_idx" ON "FuelStatementLine"("fuelTransactionId");

-- CreateIndex
CREATE INDEX "FuelDepot_companyId_isActive_idx" ON "FuelDepot"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "FuelDepotMovement_depotId_movedAt_idx" ON "FuelDepotMovement"("depotId", "movedAt");

-- CreateIndex
CREATE INDEX "FuelDepotMovement_companyId_type_movedAt_idx" ON "FuelDepotMovement"("companyId", "type", "movedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinGlMapping_companyId_key_key" ON "FinGlMapping"("companyId", "key");

-- CreateIndex
CREATE INDEX "FinExportBatch_companyId_createdAt_idx" ON "FinExportBatch"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TripGpsDistance_tripId_key" ON "TripGpsDistance"("tripId");

-- CreateIndex
CREATE INDEX "TripGpsDistance_companyId_idx" ON "TripGpsDistance"("companyId");

-- AddForeignKey
ALTER TABLE "FuelStatementLine" ADD CONSTRAINT "FuelStatementLine_importId_fkey" FOREIGN KEY ("importId") REFERENCES "FuelStatementImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuelDepotMovement" ADD CONSTRAINT "FuelDepotMovement_depotId_fkey" FOREIGN KEY ("depotId") REFERENCES "FuelDepot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

