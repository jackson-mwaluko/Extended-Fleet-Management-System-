-- AlterTable
ALTER TABLE "FuelRequest" ADD COLUMN     "availableLitres" DECIMAL(10,2),
ADD COLUMN     "isAdditional" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "paymentMethod" TEXT;

-- AlterTable
ALTER TABLE "FuelTransaction" ADD COLUMN     "fuelCardNumber" TEXT,
ADD COLUMN     "isAdditional" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "paymentMethod" TEXT,
ADD COLUMN     "reconcileNote" TEXT,
ADD COLUMN     "reconciled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reconciledAt" TIMESTAMP(3),
ADD COLUMN     "reconciledById" TEXT,
ADD COLUMN     "supplierName" TEXT;

-- AlterTable
ALTER TABLE "TripExpense" ADD COLUMN     "categoryCode" TEXT,
ADD COLUMN     "expenseDate" TIMESTAMP(3),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "payee" TEXT,
ADD COLUMN     "paymentMethod" TEXT,
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "routeId" TEXT,
ADD COLUMN     "workshopJobId" TEXT;

-- CreateTable
CREATE TABLE "TripExpenseHistory" (
    "id" TEXT NOT NULL,
    "expenseId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "changes" JSONB,
    "note" TEXT,
    "byUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TripExpenseHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelProfile" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vehicleId" TEXT,
    "routeId" TEXT,
    "operation" TEXT,
    "loadState" TEXT,
    "fuelType" TEXT,
    "litresPer100Km" DECIMAL(8,2) NOT NULL,
    "tankCapacityL" DECIMAL(10,2),
    "reservePct" DECIMAL(5,2) NOT NULL DEFAULT 10,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseCategoryConfig" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "baseCategory" TEXT NOT NULL,
    "costGroup" TEXT NOT NULL,
    "requiresReceipt" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 100,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExpenseCategoryConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripFinancialReview" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "revenue" DECIMAL(16,2),
    "totalCost" DECIMAL(16,2),
    "contribution" DECIMAL(16,2),
    "currency" TEXT,
    "checks" JSONB,
    "varianceNote" TEXT,
    "history" JSONB,
    "reconciledById" TEXT,
    "reconciledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TripFinancialReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TripExpenseHistory_expenseId_idx" ON "TripExpenseHistory"("expenseId");

-- CreateIndex
CREATE INDEX "FuelProfile_companyId_isActive_idx" ON "FuelProfile"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseCategoryConfig_companyId_code_key" ON "ExpenseCategoryConfig"("companyId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "TripFinancialReview_tripId_key" ON "TripFinancialReview"("tripId");

-- CreateIndex
CREATE INDEX "TripFinancialReview_companyId_status_idx" ON "TripFinancialReview"("companyId", "status");

-- AddForeignKey
ALTER TABLE "TripExpenseHistory" ADD CONSTRAINT "TripExpenseHistory_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "TripExpense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

