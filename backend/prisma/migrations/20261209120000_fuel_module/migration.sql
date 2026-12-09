-- AlterTable
ALTER TABLE "RouteRefuelPoint" ADD COLUMN     "stationId" TEXT;

-- AlterTable
ALTER TABLE "TripFuelPoint" ADD COLUMN     "routeRefuelPointId" TEXT,
ADD COLUMN     "stationId" TEXT;

-- AlterTable
ALTER TABLE "VehicleLogbookEntry" ADD COLUMN     "fuelTransactionId" TEXT;

-- AlterTable
ALTER TABLE "FuelTransaction" ADD COLUMN     "stationId" TEXT,
ADD COLUMN     "tankLevelAfter" DECIMAL(10,2),
ADD COLUMN     "tankLevelBefore" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "FuelStation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "vendorId" TEXT,
    "country" TEXT,
    "region" TEXT,
    "town" TEXT,
    "address" TEXT,
    "gpsLat" DECIMAL(10,6),
    "gpsLng" DECIMAL(10,6),
    "paymentTerms" TEXT[] DEFAULT ARRAY['CASH']::TEXT[],
    "defaultPaymentTerm" TEXT NOT NULL DEFAULT 'CASH',
    "creditLimit" DECIMAL(16,2),
    "creditDays" INTEGER,
    "accountNumber" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "contractRef" TEXT,
    "contractStart" TIMESTAMP(3),
    "contractEnd" TIMESTAMP(3),
    "fuelTypes" "FuelKind"[] DEFAULT ARRAY['DIESEL']::"FuelKind"[],
    "contacts" JSONB,
    "paymentDetails" TEXT,
    "rating" INTEGER,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelStation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelPrice" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "stationId" TEXT,
    "depotId" TEXT,
    "region" TEXT,
    "country" TEXT,
    "fuelType" "FuelKind" NOT NULL DEFAULT 'DIESEL',
    "pricePerLitre" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "note" TEXT,
    "enteredById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FuelPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelPrep" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "bookingId" TEXT,
    "tripId" TEXT,
    "vehicleId" TEXT NOT NULL,
    "driverId" TEXT,
    "plannedLitres" DECIMAL(10,2) NOT NULL,
    "tankLitres" DECIMAL(10,2),
    "litresToIssue" DECIMAL(10,2) NOT NULL,
    "planBasis" JSONB,
    "method" TEXT NOT NULL,
    "stationId" TEXT,
    "depotId" TEXT,
    "voucherId" TEXT,
    "fuelCardId" TEXT,
    "pricePerLitre" DECIMAL(12,2),
    "estimatedCost" DECIMAL(16,2),
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "fuelTransactionId" TEXT,
    "note" TEXT,
    "cancelReason" TEXT,
    "preparedById" TEXT,
    "preparedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelPrep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelLossCase" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DETECTED',
    "detectedBy" TEXT NOT NULL DEFAULT 'AUTO_TRIP_CLOSE',
    "readingMissing" BOOLEAN NOT NULL DEFAULT false,
    "driverId" TEXT,
    "employeeId" TEXT,
    "driverName" TEXT,
    "coordinatorId" TEXT,
    "tripId" TEXT,
    "tripNumber" TEXT,
    "vehicleId" TEXT,
    "horseReg" TEXT,
    "trailerReg" TEXT,
    "loadState" TEXT,
    "operation" TEXT,
    "routeId" TEXT,
    "routeName" TEXT,
    "origin" TEXT,
    "destination" TEXT,
    "tripStart" TIMESTAMP(3),
    "tripEnd" TIMESTAMP(3),
    "plannedKm" DECIMAL(10,1),
    "actualKm" DECIMAL(10,1),
    "kmSource" TEXT,
    "allocatedLitres" DECIMAL(10,2),
    "issuedLitres" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "tankStartLitres" DECIMAL(10,2),
    "tankEndLitres" DECIMAL(10,2),
    "usedLitres" DECIMAL(10,2),
    "expectedLitres" DECIMAL(10,2),
    "toleranceLitres" DECIMAL(10,2),
    "excessLitres" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "expectedLPer100" DECIMAL(8,2),
    "actualLPer100" DECIMAL(8,2),
    "overRatio" DECIMAL(8,3),
    "pricePerLitre" DECIMAL(12,2),
    "excessAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "cause" TEXT,
    "evidence" JSONB,
    "calculation" JSONB,
    "driverExplanation" TEXT,
    "driverNotifiedAt" TIMESTAMP(3),
    "driverRespondedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "waivedById" TEXT,
    "waiveReason" TEXT,
    "decisionNote" TEXT,
    "readyForHrAt" TIMESTAMP(3),
    "hrAcceptedById" TEXT,
    "hrAcceptedAt" TIMESTAMP(3),
    "recoveryAmount" DECIMAL(16,2),
    "instalments" INTEGER,
    "monthlyAmount" DECIMAL(16,2),
    "startPeriod" TEXT,
    "recoveredAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "balance" DECIMAL(16,2),
    "writtenOffById" TEXT,
    "writeOffReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelLossCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelLossCaseTransaction" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "fuelTransactionId" TEXT NOT NULL,
    "litres" DECIMAL(10,2) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "filledAt" TIMESTAMP(3),
    "stationName" TEXT,

    CONSTRAINT "FuelLossCaseTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelLossRecovery" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "balanceAfter" DECIMAL(16,2) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'PAYROLL',
    "reference" TEXT,
    "note" TEXT,
    "recordedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FuelLossRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelLossCaseEvent" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "note" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FuelLossCaseEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelModuleSetting" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tolerancePercent" DECIMAL(5,2) NOT NULL DEFAULT 5,
    "minExcessLitres" DECIMAL(10,2) NOT NULL DEFAULT 20,
    "idleAllowanceLitresPerDay" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "approvalThresholdAmount" DECIMAL(16,2),
    "requireEndTankReading" BOOLEAN NOT NULL DEFAULT false,
    "autoDetectOnClose" BOOLEAN NOT NULL DEFAULT true,
    "loadedNoFuelAmberHours" INTEGER NOT NULL DEFAULT 4,
    "loadedNoFuelRedHours" INTEGER NOT NULL DEFAULT 12,
    "noUpdateHours" INTEGER NOT NULL DEFAULT 24,
    "creditAlertPercent" INTEGER NOT NULL DEFAULT 80,
    "priceChangeAlertPercent" DECIMAL(5,2) NOT NULL DEFAULT 5,
    "defaultCurrency" TEXT NOT NULL DEFAULT 'TZS',
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelModuleSetting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FuelStation_companyId_isActive_idx" ON "FuelStation"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "FuelStation_companyId_name_key" ON "FuelStation"("companyId", "name");

-- CreateIndex
CREATE INDEX "FuelPrice_companyId_stationId_fuelType_effectiveFrom_idx" ON "FuelPrice"("companyId", "stationId", "fuelType", "effectiveFrom");

-- CreateIndex
CREATE INDEX "FuelPrice_companyId_region_fuelType_effectiveFrom_idx" ON "FuelPrice"("companyId", "region", "fuelType", "effectiveFrom");

-- CreateIndex
CREATE INDEX "FuelPrep_companyId_status_idx" ON "FuelPrep"("companyId", "status");

-- CreateIndex
CREATE INDEX "FuelPrep_tripId_idx" ON "FuelPrep"("tripId");

-- CreateIndex
CREATE INDEX "FuelPrep_bookingId_idx" ON "FuelPrep"("bookingId");

-- CreateIndex
CREATE INDEX "FuelPrep_vehicleId_idx" ON "FuelPrep"("vehicleId");

-- CreateIndex
CREATE INDEX "FuelLossCase_companyId_status_idx" ON "FuelLossCase"("companyId", "status");

-- CreateIndex
CREATE INDEX "FuelLossCase_driverId_idx" ON "FuelLossCase"("driverId");

-- CreateIndex
CREATE INDEX "FuelLossCase_employeeId_idx" ON "FuelLossCase"("employeeId");

-- CreateIndex
CREATE INDEX "FuelLossCase_tripId_idx" ON "FuelLossCase"("tripId");

-- CreateIndex
CREATE INDEX "FuelLossCase_vehicleId_idx" ON "FuelLossCase"("vehicleId");

-- CreateIndex
CREATE UNIQUE INDEX "FuelLossCase_companyId_number_key" ON "FuelLossCase"("companyId", "number");

-- CreateIndex
CREATE INDEX "FuelLossCaseTransaction_fuelTransactionId_idx" ON "FuelLossCaseTransaction"("fuelTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "FuelLossCaseTransaction_caseId_fuelTransactionId_key" ON "FuelLossCaseTransaction"("caseId", "fuelTransactionId");

-- CreateIndex
CREATE INDEX "FuelLossRecovery_caseId_period_idx" ON "FuelLossRecovery"("caseId", "period");

-- CreateIndex
CREATE INDEX "FuelLossRecovery_companyId_period_idx" ON "FuelLossRecovery"("companyId", "period");

-- CreateIndex
CREATE INDEX "FuelLossCaseEvent_caseId_createdAt_idx" ON "FuelLossCaseEvent"("caseId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FuelModuleSetting_companyId_key" ON "FuelModuleSetting"("companyId");

-- CreateIndex
CREATE INDEX "RouteRefuelPoint_stationId_idx" ON "RouteRefuelPoint"("stationId");

-- CreateIndex
CREATE UNIQUE INDEX "VehicleLogbookEntry_fuelTransactionId_key" ON "VehicleLogbookEntry"("fuelTransactionId");

-- CreateIndex
CREATE INDEX "FuelTransaction_stationId_idx" ON "FuelTransaction"("stationId");

-- AddForeignKey
ALTER TABLE "FuelPrice" ADD CONSTRAINT "FuelPrice_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "FuelStation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuelLossCaseTransaction" ADD CONSTRAINT "FuelLossCaseTransaction_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "FuelLossCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuelLossRecovery" ADD CONSTRAINT "FuelLossRecovery_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "FuelLossCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuelLossCaseEvent" ADD CONSTRAINT "FuelLossCaseEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "FuelLossCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── Data: stations from the refuel points already set up ────────────────────
-- One station per company per name (case and spaces ignored), taken from route
-- and trip refuel points. Free-typed names on fuel transactions do not create
-- stations; they are linked only when they match a station exactly.
INSERT INTO "FuelStation" ("id", "companyId", "name", "region", "country", "currency", "createdAt", "updatedAt")
SELECT 'fst_' || md5(src."companyId" || '|' || lower(src.name)), src."companyId", src.name, src.region, src.country, COALESCE(src.currency, 'TZS'), NOW(), NOW()
FROM (
  SELECT DISTINCT ON (p."companyId", lower(btrim(p."stationName")))
         p."companyId", btrim(p."stationName") AS name, p.region, p.country, p.currency
  FROM (
    SELECT "companyId", "stationName", region, country, currency, "updatedAt" FROM "RouteRefuelPoint"
    UNION ALL
    SELECT "companyId", "stationName", region, country, NULL, "updatedAt" FROM "TripFuelPoint"
  ) p
  WHERE p."stationName" IS NOT NULL AND btrim(p."stationName") <> ''
  ORDER BY p."companyId", lower(btrim(p."stationName")), p."updatedAt" DESC
) src
ON CONFLICT ("companyId", "name") DO NOTHING;

UPDATE "RouteRefuelPoint" r SET "stationId" = s.id
FROM "FuelStation" s
WHERE r."stationId" IS NULL AND s."companyId" = r."companyId" AND lower(s.name) = lower(btrim(r."stationName"));

UPDATE "TripFuelPoint" t SET "stationId" = s.id
FROM "FuelStation" s
WHERE t."stationId" IS NULL AND s."companyId" = t."companyId" AND lower(s.name) = lower(btrim(t."stationName"));

UPDATE "FuelTransaction" f SET "stationId" = s.id
FROM "FuelStation" s
WHERE f."stationId" IS NULL AND f."depotId" IS NULL AND s."companyId" = f."companyId" AND lower(s.name) = lower(btrim(f."stationName"));

-- The price each route refuel point carries becomes the station's price history.
INSERT INTO "FuelPrice" ("id", "companyId", "stationId", "region", "country", "fuelType", "pricePerLitre", "currency", "effectiveFrom", "source", "note", "createdAt")
SELECT DISTINCT ON (r."stationId")
       'fpr_' || md5(r.id), r."companyId", r."stationId", r.region, r.country, 'DIESEL', r."pricePerLitre", COALESCE(r.currency, 'TZS'), r."updatedAt", 'ROUTE_POINT', 'Carried over from the route refuel point', NOW()
FROM "RouteRefuelPoint" r
WHERE r."stationId" IS NOT NULL AND r."pricePerLitre" IS NOT NULL AND r."pricePerLitre" > 0
ORDER BY r."stationId", r."updatedAt" DESC;
