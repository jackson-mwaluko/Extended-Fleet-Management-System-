-- Trip Closeout & Compliance, Vehicle Logbook, Safety Rules, Road Patrol link.

-- Enums
CREATE TYPE "TripComplianceStatus" AS ENUM ('AWAITING_DRIVER', 'AWAITING_TRACKING', 'AWAITING_TC', 'AWAITING_SHEQ', 'AWAITING_MANAGEMENT', 'RETURNED_FOR_CORRECTION', 'CLOSED');
CREATE TYPE "SignOffStage" AS ENUM ('DRIVER', 'TRACKING', 'TC', 'SHEQ', 'MANAGEMENT');
CREATE TYPE "SignOffDecision" AS ENUM ('CONFIRMED', 'VERIFIED', 'REVIEWED', 'APPROVED', 'RETURNED');
CREATE TYPE "TripViolationType" AS ENUM ('OVERSPEEDING', 'HARSH_BRAKING', 'NIGHT_DRIVING', 'EXCESSIVE_IDLING', 'CONTINUOUS_DRIVING_24H', 'CONTINUOUS_DRIVING_10H', 'NO_GO_ZONE', 'UNAUTHORIZED_PARKING', 'OTHER');
CREATE TYPE "TripViolationStatus" AS ENUM ('OPEN', 'VERIFIED', 'EXPLAINED', 'ACTIONED', 'DISMISSED', 'CLOSED');
CREATE TYPE "ViolationSource" AS ENUM ('GPS_IMPORT', 'TRACKING_OFFICER', 'ROAD_PATROL', 'SYSTEM');
CREATE TYPE "LogbookEntryType" AS ENUM ('FUEL', 'OIL', 'REPAIR', 'SERVICE', 'DEFECT');

-- Road Patrol trip link + extra roadside fields
ALTER TABLE "RoadPatrolInspection" ADD COLUMN "tripId" TEXT;
ALTER TABLE "RoadPatrolInspection" ADD COLUMN "driverVerified" BOOLEAN;
ALTER TABLE "RoadPatrolInspection" ADD COLUMN "safetyEquipmentCondition" TEXT;
ALTER TABLE "RoadPatrolInspection" ADD COLUMN "licenceValid" BOOLEAN;
ALTER TABLE "RoadPatrolInspection" ADD COLUMN "cargoSealCondition" TEXT;
ALTER TABLE "RoadPatrolInspection" ADD COLUMN "observedViolation" TEXT;
CREATE INDEX "RoadPatrolInspection_tripId_idx" ON "RoadPatrolInspection"("tripId");

-- Safety rules
CREATE TABLE "FleetSafetyRule" (
  "id" TEXT NOT NULL,
  "companyId" TEXT,
  "maxSpeedKph" INTEGER NOT NULL DEFAULT 80,
  "maxContinuousHours" DECIMAL(5,2) NOT NULL DEFAULT 10,
  "maxDailyHours" DECIMAL(5,2) NOT NULL DEFAULT 24,
  "nightStartHour" INTEGER NOT NULL DEFAULT 22,
  "nightEndHour" INTEGER NOT NULL DEFAULT 5,
  "allowedNightMinutes" INTEGER NOT NULL DEFAULT 0,
  "maxIdleMinutes" INTEGER NOT NULL DEFAULT 15,
  "geofenceRules" JSONB,
  "parkingRules" JSONB,
  "weights" JSONB,
  "scoreBase" INTEGER NOT NULL DEFAULT 100,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetSafetyRule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FleetSafetyRule_companyId_key" ON "FleetSafetyRule"("companyId");

-- Trip compliance
CREATE TABLE "TripCompliance" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "tripId" TEXT NOT NULL,
  "status" "TripComplianceStatus" NOT NULL DEFAULT 'AWAITING_DRIVER',
  "reviewStatus" TEXT NOT NULL DEFAULT 'PENDING',
  "safetyScore" INTEGER,
  "scoreBreakdown" JSONB,
  "maxSpeedKph" DECIMAL(6,2),
  "totalViolations" INTEGER NOT NULL DEFAULT 0,
  "startOdometer" INTEGER,
  "endOdometer" INTEGER,
  "distanceKm" DECIMAL(10,1),
  "podStatus" TEXT NOT NULL DEFAULT 'PENDING',
  "reopenReason" TEXT,
  "reopenedById" TEXT,
  "closedAt" TIMESTAMP(3),
  "closedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TripCompliance_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TripCompliance_tripId_key" ON "TripCompliance"("tripId");
CREATE INDEX "TripCompliance_companyId_status_idx" ON "TripCompliance"("companyId", "status");

-- Trip violations
CREATE TABLE "TripViolation" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "complianceId" TEXT NOT NULL,
  "tripId" TEXT NOT NULL,
  "vehicleId" TEXT,
  "driverId" TEXT,
  "type" "TripViolationType" NOT NULL,
  "recordedAt" TIMESTAMP(3),
  "gpsLat" DECIMAL(10,6),
  "gpsLng" DECIMAL(10,6),
  "location" TEXT,
  "recordedValue" DECIMAL(12,2),
  "allowedLimit" DECIMAL(12,2),
  "durationMinutes" DECIMAL(10,2),
  "trackingReference" TEXT,
  "driverExplanation" TEXT,
  "trackingOfficerComment" TEXT,
  "tcComment" TEXT,
  "sheqAction" TEXT,
  "status" "TripViolationStatus" NOT NULL DEFAULT 'OPEN',
  "source" "ViolationSource" NOT NULL DEFAULT 'GPS_IMPORT',
  "weight" INTEGER NOT NULL DEFAULT 0,
  "verifiedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TripViolation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TripViolation_companyId_type_idx" ON "TripViolation"("companyId", "type");
CREATE INDEX "TripViolation_tripId_idx" ON "TripViolation"("tripId");
CREATE INDEX "TripViolation_driverId_idx" ON "TripViolation"("driverId");
ALTER TABLE "TripViolation" ADD CONSTRAINT "TripViolation_complianceId_fkey" FOREIGN KEY ("complianceId") REFERENCES "TripCompliance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Trip sign-offs
CREATE TABLE "TripSignOff" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "complianceId" TEXT NOT NULL,
  "tripId" TEXT NOT NULL,
  "stage" "SignOffStage" NOT NULL,
  "decision" "SignOffDecision" NOT NULL,
  "userId" TEXT,
  "employeeId" TEXT,
  "role" TEXT,
  "comment" TEXT,
  "ipAddress" TEXT,
  "device" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TripSignOff_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TripSignOff_complianceId_idx" ON "TripSignOff"("complianceId");
ALTER TABLE "TripSignOff" ADD CONSTRAINT "TripSignOff_complianceId_fkey" FOREIGN KEY ("complianceId") REFERENCES "TripCompliance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Vehicle logbook
CREATE TABLE "VehicleLogbookEntry" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "tripId" TEXT,
  "driverId" TEXT,
  "entryDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "type" "LogbookEntryType" NOT NULL DEFAULT 'FUEL',
  "startOdometer" INTEGER,
  "endOdometer" INTEGER,
  "distanceKm" DECIMAL(10,1),
  "fuelLitres" DECIMAL(10,2),
  "fuelOdometer" INTEGER,
  "fuelStation" TEXT,
  "fuelCost" DECIMAL(14,2),
  "fuelReceiptKey" TEXT,
  "odometerPhotoKey" TEXT,
  "oilLitres" DECIMAL(8,2),
  "oilOdometer" INTEGER,
  "oilType" TEXT,
  "oilReceiptKey" TEXT,
  "repairDescription" TEXT,
  "workshopJobNumber" TEXT,
  "partsUsed" TEXT,
  "repairCost" DECIMAL(14,2),
  "authorizedById" TEXT,
  "authorizedAt" TIMESTAMP(3),
  "attachments" JSONB,
  "notes" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VehicleLogbookEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "VehicleLogbookEntry_companyId_vehicleId_idx" ON "VehicleLogbookEntry"("companyId", "vehicleId");
CREATE INDEX "VehicleLogbookEntry_tripId_idx" ON "VehicleLogbookEntry"("tripId");
