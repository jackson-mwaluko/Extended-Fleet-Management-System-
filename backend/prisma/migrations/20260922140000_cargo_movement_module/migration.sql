-- Cargo Movement / Loading & Offloading module — additive, non-destructive.
-- Does NOT delete, merge or modify existing LoadingRecord/OffloadingRecord rows.

-- CreateEnum
CREATE TYPE "TripKind" AS ENUM ('DISPATCH', 'CARGO_MOVEMENT');
CREATE TYPE "TripDirection" AS ENUM ('NB', 'SB');
CREATE TYPE "CargoContainerSize" AS ENUM ('C20', 'C40', 'LOOSE');
CREATE TYPE "RateBasis" AS ENUM ('PER_TON', 'PER_CONTAINER');
CREATE TYPE "LocationType" AS ENUM ('LOADING_POINT', 'OFFLOADING_POINT', 'BOTH');
CREATE TYPE "TripRecordSource" AS ENUM ('DISPATCH', 'CARGO_MOVEMENT');
CREATE TYPE "PodStatus" AS ENUM ('PENDING', 'UPLOADED');
CREATE TYPE "CargoImportKind" AS ENUM ('LOADING', 'OFFLOADING');
CREATE TYPE "CargoImportBatchStatus" AS ENUM ('PENDING', 'REVIEWED', 'COMMITTED', 'FAILED');
CREATE TYPE "CargoImportMatchStatus" AS ENUM ('AUTO', 'ALIAS', 'UNMATCHED', 'AMBIGUOUS', 'INVALID');

-- Extend TripStatus (existing dispatch values unchanged)
ALTER TYPE "TripStatus" ADD VALUE IF NOT EXISTS 'ALLOCATED';
ALTER TYPE "TripStatus" ADD VALUE IF NOT EXISTS 'OFFLOADED';
ALTER TYPE "TripStatus" ADD VALUE IF NOT EXISTS 'CLOSED';

-- CreateTable CargoType
CREATE TABLE "CargoType" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "CargoType_pkey" PRIMARY KEY ("id")
);

-- CreateTable Location
CREATE TABLE "Location" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT,
    "type" "LocationType" NOT NULL DEFAULT 'BOTH',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "Location_pkey" PRIMARY KEY ("id")
);

-- CreateTable CargoRate
CREATE TABLE "CargoRate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "cargoTypeId" TEXT NOT NULL,
    "loadingLocationId" TEXT NOT NULL,
    "destinationLocationId" TEXT NOT NULL,
    "containerSize" "CargoContainerSize" NOT NULL,
    "rate" DECIMAL(14,2) NOT NULL,
    "rateBasis" "RateBasis" NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CargoRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable ClientAlias
CREATE TABLE "ClientAlias" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "sourceValue" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClientAlias_pkey" PRIMARY KEY ("id")
);

-- CreateTable FleetCargoSettings
CREATE TABLE "FleetCargoSettings" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "defaultCurrency" TEXT NOT NULL DEFAULT 'USD',
    "varianceTonnageThreshold" DECIMAL(8,2) NOT NULL DEFAULT 0.5,
    "variancePercentThreshold" DECIMAL(6,2) NOT NULL DEFAULT 2,
    "transitWarningDays" INTEGER NOT NULL DEFAULT 7,
    "monthlyBudget" DECIMAL(14,2),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "FleetCargoSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable ShipmentNumberSequence
CREATE TABLE "ShipmentNumberSequence" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "yearMonth" TEXT NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ShipmentNumberSequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable TripDetention
CREATE TABLE "TripDetention" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "detentionDays" DECIMAL(8,2) NOT NULL,
    "ratePerDay" DECIMAL(14,2) NOT NULL,
    "totalDetention" DECIMAL(14,2) NOT NULL,
    "discountPercent" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "amountAfterDiscount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "remarks" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TripDetention_pkey" PRIMARY KEY ("id")
);

-- CreateTable CargoImportBatch
CREATE TABLE "CargoImportBatch" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" "CargoImportKind" NOT NULL,
    "fileName" TEXT,
    "dryRun" BOOLEAN NOT NULL DEFAULT true,
    "status" "CargoImportBatchStatus" NOT NULL DEFAULT 'PENDING',
    "summary" JSONB,
    "createdById" TEXT,
    "committedById" TEXT,
    "committedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CargoImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable CargoImportBatchRow
CREATE TABLE "CargoImportBatchRow" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "sourceData" JSONB NOT NULL,
    "matchStatus" "CargoImportMatchStatus" NOT NULL,
    "tripId" TEXT,
    "errors" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CargoImportBatchRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable CargoTripFieldAudit
CREATE TABLE "CargoTripFieldAudit" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "fieldName" TEXT NOT NULL,
    "oldValue" TEXT,
    "newValue" TEXT,
    "reason" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CargoTripFieldAudit_pkey" PRIMARY KEY ("id")
);

-- AlterTable Trip — additive columns only; defaults preserve dispatch behaviour
ALTER TABLE "Trip" ADD COLUMN "tripKind" "TripKind" NOT NULL DEFAULT 'DISPATCH';
ALTER TABLE "Trip" ADD COLUMN "shipmentNumber" TEXT;
ALTER TABLE "Trip" ADD COLUMN "projectNumber" TEXT;
ALTER TABLE "Trip" ADD COLUMN "direction" "TripDirection";
ALTER TABLE "Trip" ADD COLUMN "allocationDate" TIMESTAMP(3);
ALTER TABLE "Trip" ADD COLUMN "cargoTypeId" TEXT;
ALTER TABLE "Trip" ADD COLUMN "loadingLocationId" TEXT;
ALTER TABLE "Trip" ADD COLUMN "destinationLocationId" TEXT;
ALTER TABLE "Trip" ADD COLUMN "containerSize" "CargoContainerSize";
ALTER TABLE "Trip" ADD COLUMN "cargoRateId" TEXT;
ALTER TABLE "Trip" ADD COLUMN "rate" DECIMAL(14,2);
ALTER TABLE "Trip" ADD COLUMN "rateBasis" "RateBasis";
ALTER TABLE "Trip" ADD COLUMN "rateOverrideReason" TEXT;
ALTER TABLE "Trip" ADD COLUMN "billableQuantity" DECIMAL(12,2);
ALTER TABLE "Trip" ADD COLUMN "expectedRevenue" DECIMAL(14,2);
ALTER TABLE "Trip" ADD COLUMN "actualRevenue" DECIMAL(14,2);
ALTER TABLE "Trip" ADD COLUMN "subContractor" TEXT;
ALTER TABLE "Trip" ADD COLUMN "reviewRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Trip" ADD COLUMN "reviewReason" TEXT;
ALTER TABLE "Trip" ADD COLUMN "comment" TEXT;
ALTER TABLE "Trip" ADD COLUMN "podStatus" "PodStatus";
ALTER TABLE "Trip" ADD COLUMN "cancellationReason" TEXT;
ALTER TABLE "Trip" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "Trip" ADD COLUMN "cancelledById" TEXT;
ALTER TABLE "Trip" ADD COLUMN "closedAt" TIMESTAMP(3);
ALTER TABLE "Trip" ADD COLUMN "closedById" TEXT;
ALTER TABLE "Trip" ADD COLUMN "inTransitAt" TIMESTAMP(3);

-- AlterTable LoadingRecord — non-breaking extensions
ALTER TABLE "LoadingRecord" ADD COLUMN "recordSource" "TripRecordSource";
ALTER TABLE "LoadingRecord" ADD COLUMN "loadedById" TEXT;
ALTER TABLE "LoadingRecord" ADD COLUMN "actualTonnage" DECIMAL(12,2);
ALTER TABLE "LoadingRecord" ADD COLUMN "expectedRevenue" DECIMAL(14,2);
ALTER TABLE "LoadingRecord" ADD COLUMN "remarks" TEXT;
ALTER TABLE "LoadingRecord" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable OffloadingRecord — non-breaking extensions
ALTER TABLE "OffloadingRecord" ADD COLUMN "recordSource" "TripRecordSource";
ALTER TABLE "OffloadingRecord" ADD COLUMN "offloadedDate" TIMESTAMP(3);
ALTER TABLE "OffloadingRecord" ADD COLUMN "offloadedById" TEXT;
ALTER TABLE "OffloadingRecord" ADD COLUMN "offloadingLocationId" TEXT;
ALTER TABLE "OffloadingRecord" ADD COLUMN "actualRevenue" DECIMAL(14,2);
ALTER TABLE "OffloadingRecord" ADD COLUMN "varianceTonnage" DECIMAL(12,2);
ALTER TABLE "OffloadingRecord" ADD COLUMN "variancePercent" DECIMAL(8,4);
ALTER TABLE "OffloadingRecord" ADD COLUMN "podStatus" "PodStatus";
ALTER TABLE "OffloadingRecord" ADD COLUMN "remarks" TEXT;
ALTER TABLE "OffloadingRecord" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Indexes & constraints
CREATE UNIQUE INDEX "CargoType_companyId_name_key" ON "CargoType"("companyId", "name");
CREATE INDEX "CargoType_companyId_isActive_idx" ON "CargoType"("companyId", "isActive");

CREATE UNIQUE INDEX "Location_companyId_name_country_key" ON "Location"("companyId", "name", "country");
CREATE INDEX "Location_companyId_isActive_type_idx" ON "Location"("companyId", "isActive", "type");

CREATE INDEX "CargoRate_companyId_clientId_cargoTypeId_loadingLocationId_destinationLocationId_containerSize_isActive_idx" ON "CargoRate"("companyId", "clientId", "cargoTypeId", "loadingLocationId", "destinationLocationId", "containerSize", "isActive");
CREATE INDEX "CargoRate_companyId_effectiveFrom_effectiveTo_idx" ON "CargoRate"("companyId", "effectiveFrom", "effectiveTo");

CREATE UNIQUE INDEX "ClientAlias_companyId_alias_key" ON "ClientAlias"("companyId", "alias");
CREATE INDEX "ClientAlias_companyId_clientId_idx" ON "ClientAlias"("companyId", "clientId");

CREATE UNIQUE INDEX "FleetCargoSettings_companyId_key" ON "FleetCargoSettings"("companyId");

CREATE UNIQUE INDEX "ShipmentNumberSequence_companyId_yearMonth_key" ON "ShipmentNumberSequence"("companyId", "yearMonth");
CREATE INDEX "ShipmentNumberSequence_companyId_idx" ON "ShipmentNumberSequence"("companyId");

CREATE UNIQUE INDEX "TripDetention_tripId_key" ON "TripDetention"("tripId");
CREATE INDEX "TripDetention_companyId_idx" ON "TripDetention"("companyId");

CREATE INDEX "CargoImportBatch_companyId_status_createdAt_idx" ON "CargoImportBatch"("companyId", "status", "createdAt");
CREATE INDEX "CargoImportBatchRow_batchId_rowNumber_idx" ON "CargoImportBatchRow"("batchId", "rowNumber");

CREATE INDEX "CargoTripFieldAudit_tripId_createdAt_idx" ON "CargoTripFieldAudit"("tripId", "createdAt");
CREATE INDEX "CargoTripFieldAudit_companyId_tripId_idx" ON "CargoTripFieldAudit"("companyId", "tripId");

CREATE UNIQUE INDEX "Trip_companyId_shipmentNumber_key" ON "Trip"("companyId", "shipmentNumber");
CREATE INDEX "Trip_companyId_tripKind_status_idx" ON "Trip"("companyId", "tripKind", "status");
CREATE INDEX "Trip_companyId_allocationDate_idx" ON "Trip"("companyId", "allocationDate");
CREATE INDEX "Trip_companyId_shipmentNumber_idx" ON "Trip"("companyId", "shipmentNumber");
CREATE INDEX "Trip_trailerId_idx" ON "Trip"("trailerId");
CREATE INDEX "Trip_clientId_idx" ON "Trip"("clientId");

CREATE INDEX "LoadingRecord_companyId_recordSource_idx" ON "LoadingRecord"("companyId", "recordSource");
CREATE INDEX "OffloadingRecord_companyId_recordSource_idx" ON "OffloadingRecord"("companyId", "recordSource");

-- Cargo Movement only: at most one loading/offloading record per trip when recordSource = CARGO_MOVEMENT.
-- Legacy/dispatch rows (recordSource IS NULL or DISPATCH) are unaffected.
CREATE UNIQUE INDEX "LoadingRecord_tripId_cargo_movement_key"
  ON "LoadingRecord"("tripId")
  WHERE "recordSource" = 'CARGO_MOVEMENT';

CREATE UNIQUE INDEX "OffloadingRecord_tripId_cargo_movement_key"
  ON "OffloadingRecord"("tripId")
  WHERE "recordSource" = 'CARGO_MOVEMENT';

-- Foreign keys
ALTER TABLE "CargoRate" ADD CONSTRAINT "CargoRate_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CargoRate" ADD CONSTRAINT "CargoRate_cargoTypeId_fkey" FOREIGN KEY ("cargoTypeId") REFERENCES "CargoType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CargoRate" ADD CONSTRAINT "CargoRate_loadingLocationId_fkey" FOREIGN KEY ("loadingLocationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CargoRate" ADD CONSTRAINT "CargoRate_destinationLocationId_fkey" FOREIGN KEY ("destinationLocationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ClientAlias" ADD CONSTRAINT "ClientAlias_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TripDetention" ADD CONSTRAINT "TripDetention_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CargoImportBatchRow" ADD CONSTRAINT "CargoImportBatchRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CargoImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
