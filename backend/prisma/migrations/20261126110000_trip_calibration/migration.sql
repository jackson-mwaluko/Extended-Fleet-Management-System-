-- AlterTable
ALTER TABLE "TripPlannedCharge" ADD COLUMN     "basis" TEXT,
ADD COLUMN     "categoryCode" TEXT,
ADD COLUMN     "quantity" DECIMAL(12,2),
ADD COLUMN     "rate" DECIMAL(14,2),
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "templateId" TEXT;

-- CreateTable
CREATE TABLE "RouteChargeTemplate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "routeId" TEXT,
    "clientId" TEXT,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "location" TEXT,
    "basis" TEXT NOT NULL DEFAULT 'PER_TRIP',
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "operation" TEXT,
    "loadState" TEXT,
    "sequence" INTEGER NOT NULL DEFAULT 100,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RouteChargeTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripCostEstimate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "revenue" DECIMAL(16,2),
    "revenueSource" TEXT,
    "distanceKm" DECIMAL(10,1),
    "fuelLitres" DECIMAL(10,2),
    "fuelPricePerLitre" DECIMAL(12,2),
    "fuelCost" DECIMAL(16,2),
    "driverCost" DECIMAL(16,2),
    "chargesCost" DECIMAL(16,2),
    "contingencyCost" DECIMAL(16,2),
    "totalCost" DECIMAL(16,2) NOT NULL,
    "contribution" DECIMAL(16,2),
    "marginPct" DECIMAL(7,2),
    "lines" JSONB NOT NULL,
    "inputs" JSONB,
    "warnings" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "calibratedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "calibratedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TripCostEstimate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RouteChargeTemplate_companyId_routeId_isActive_idx" ON "RouteChargeTemplate"("companyId", "routeId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "TripCostEstimate_tripId_key" ON "TripCostEstimate"("tripId");

-- CreateIndex
CREATE INDEX "TripCostEstimate_companyId_idx" ON "TripCostEstimate"("companyId");

