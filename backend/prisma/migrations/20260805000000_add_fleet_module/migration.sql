-- Fleet & Transport Operations (Phase 1). Adds FLEET notification type, enums,
-- tables, indexes, unique constraints and intra-module foreign keys.

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'FLEET';

-- Enums
CREATE TYPE "OwnershipType" AS ENUM ('OWNED', 'LEASED', 'RENTED', 'CONTRACTED');
CREATE TYPE "FuelKind" AS ENUM ('DIESEL', 'PETROL', 'ELECTRIC', 'HYBRID', 'GAS');
CREATE TYPE "VehicleStatus" AS ENUM ('AVAILABLE','ASSIGNED','LOADING','LOADED','IN_TRANSIT','OFFLOADING','UNDER_MAINTENANCE','BREAKDOWN','ACCIDENT','SUSPENDED','OUT_OF_SERVICE','RETIRED');
CREATE TYPE "TrailerStatus" AS ENUM ('AVAILABLE','ASSIGNED','IN_USE','UNDER_MAINTENANCE','OUT_OF_SERVICE','RETIRED');
CREATE TYPE "DriverOpStatus" AS ENUM ('AVAILABLE','ASSIGNED','ON_TRIP','ON_LEAVE','SUSPENDED','MEDICAL_RESTRICTION','LICENCE_EXPIRED','INACTIVE','TERMINATED');
CREATE TYPE "DriverCategory" AS ENUM ('LOCAL','LONG_HAUL','CROSS_BORDER','DANGEROUS_GOODS','HEAVY_MACHINERY','GENERAL');
CREATE TYPE "DriverDocType" AS ENUM ('DRIVING_LICENCE','PASSPORT','VISA','NIDA','MEDICAL_CERTIFICATE','DEFENSIVE_DRIVING','DANGEROUS_GOODS','CROSS_BORDER_PERMIT','EMPLOYMENT_DOC','OTHER');
CREATE TYPE "QrEntityType" AS ENUM ('VEHICLE','TRAILER');
CREATE TYPE "TripPriority" AS ENUM ('LOW','NORMAL','HIGH','URGENT');
CREATE TYPE "TripStatus" AS ENUM ('DRAFT','AWAITING_APPROVAL','OFFERED_TO_DRIVER','ACCEPTED','DECLINED','PRE_TRIP_INSPECTION','READY_FOR_LOADING','LOADING','LOADED','DEPARTED','IN_TRANSIT','DELAYED','AT_BORDER','ARRIVED','OFFLOADING','DELIVERED','RETURN_JOURNEY','COMPLETED','CANCELLED','SUSPENDED');
CREATE TYPE "TripOfferStatus" AS ENUM ('PENDING','ACCEPTED','DECLINED','EXPIRED','WITHDRAWN');
CREATE TYPE "SafetyResultValue" AS ENUM ('PASS','FAIL','NOT_APPLICABLE');
CREATE TYPE "SafetySeverity" AS ENUM ('MINOR','MAJOR','CRITICAL');
CREATE TYPE "SafetyInspectionStatus" AS ENUM ('IN_PROGRESS','PASSED','BLOCKED','OVERRIDDEN');
CREATE TYPE "EmergencyCategory" AS ENUM ('ACCIDENT','DANGEROUS_DRIVING','BREAKDOWN','UNSAFE_CONDITION','ABANDONED_TRUCK','CARGO_PROBLEM','ENVIRONMENTAL','OTHER');
CREATE TYPE "EmergencyStatus" AS ENUM ('NEW','ACKNOWLEDGED','IN_REVIEW','RESOLVED','DISMISSED');
CREATE TYPE "RoadPatrolOutcome" AS ENUM ('CLEAR','OBSERVATION','HELD','ESCALATED');

-- FleetAccessGrant
CREATE TABLE "FleetAccessGrant" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "companyId" TEXT, "permission" TEXT NOT NULL,
  "grantedById" TEXT NOT NULL, "reason" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "effectiveTo" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetAccessGrant_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FleetAccessGrant_userId_isActive_idx" ON "FleetAccessGrant"("userId","isActive");
CREATE INDEX "FleetAccessGrant_permission_idx" ON "FleetAccessGrant"("permission");
CREATE UNIQUE INDEX "FleetAccessGrant_userId_permission_companyId_key" ON "FleetAccessGrant"("userId","permission","companyId");

-- FleetSetting
CREATE TABLE "FleetSetting" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "allowExternalDrivers" BOOLEAN NOT NULL DEFAULT false,
  "driverPaymentMode" TEXT NOT NULL DEFAULT 'TREASURY', "fuelReservePercent" DECIMAL(5,2) NOT NULL DEFAULT 10,
  "complianceAlertDays" TEXT NOT NULL DEFAULT '90,60,30,14,7,1', "requireSafetyBeforeDeparture" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetSetting_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FleetSetting_companyId_key" ON "FleetSetting"("companyId");

-- Vehicle
CREATE TABLE "Vehicle" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "branchId" TEXT, "costCentreId" TEXT,
  "fleetNumber" TEXT NOT NULL, "registrationNumber" TEXT NOT NULL, "make" TEXT, "model" TEXT, "year" INTEGER,
  "colour" TEXT, "category" TEXT, "chassisNumber" TEXT, "engineNumber" TEXT, "engineCapacity" TEXT,
  "fuelType" "FuelKind" NOT NULL DEFAULT 'DIESEL', "tankCapacity" DECIMAL(10,2), "kmPerLitre" DECIMAL(8,2),
  "grossWeight" DECIMAL(12,2), "tareWeight" DECIMAL(12,2), "payloadCapacity" DECIMAL(12,2), "axleConfig" TEXT,
  "ownershipType" "OwnershipType" NOT NULL DEFAULT 'OWNED', "acquisitionDate" TIMESTAMP(3), "currentOdometer" DECIMAL(12,1),
  "status" "VehicleStatus" NOT NULL DEFAULT 'AVAILABLE', "assignedCoordinatorId" TEXT, "assignedDriverId" TEXT,
  "trackerDeviceId" TEXT, "photos" JSONB, "notes" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT, "updatedById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, "deletedAt" TIMESTAMP(3),
  CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Vehicle_companyId_fleetNumber_key" ON "Vehicle"("companyId","fleetNumber");
CREATE UNIQUE INDEX "Vehicle_companyId_registrationNumber_key" ON "Vehicle"("companyId","registrationNumber");
CREATE INDEX "Vehicle_companyId_status_idx" ON "Vehicle"("companyId","status");
CREATE INDEX "Vehicle_assignedDriverId_idx" ON "Vehicle"("assignedDriverId");

-- Trailer
CREATE TABLE "Trailer" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "branchId" TEXT, "fleetNumber" TEXT NOT NULL,
  "registrationNumber" TEXT NOT NULL, "trailerType" TEXT, "make" TEXT, "model" TEXT, "year" INTEGER,
  "chassisNumber" TEXT, "payloadCapacity" DECIMAL(12,2), "axles" INTEGER, "canvasDetails" TEXT,
  "ownershipType" "OwnershipType" NOT NULL DEFAULT 'OWNED', "status" "TrailerStatus" NOT NULL DEFAULT 'AVAILABLE',
  "assignedVehicleId" TEXT, "photos" JSONB, "notes" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT, "updatedById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, "deletedAt" TIMESTAMP(3),
  CONSTRAINT "Trailer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Trailer_companyId_fleetNumber_key" ON "Trailer"("companyId","fleetNumber");
CREATE UNIQUE INDEX "Trailer_companyId_registrationNumber_key" ON "Trailer"("companyId","registrationNumber");
CREATE INDEX "Trailer_companyId_status_idx" ON "Trailer"("companyId","status");

-- DriverProfile
CREATE TABLE "DriverProfile" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "employeeId" TEXT, "externalName" TEXT, "externalPhone" TEXT,
  "licenceNumber" TEXT, "licenceName" TEXT, "licenceClass" TEXT, "licenceIssue" TIMESTAMP(3), "licenceExpiry" TIMESTAMP(3),
  "nationality" TEXT, "passportNumber" TEXT, "passportExpiry" TIMESTAMP(3), "category" "DriverCategory" NOT NULL DEFAULT 'GENERAL',
  "assignedCoordinatorId" TEXT, "assignedVehicleId" TEXT, "opStatus" "DriverOpStatus" NOT NULL DEFAULT 'AVAILABLE',
  "riskRating" INTEGER, "safetyScore" INTEGER, "fuelScore" INTEGER, "performanceScore" INTEGER,
  "isActive" BOOLEAN NOT NULL DEFAULT true, "createdById" TEXT, "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, "deletedAt" TIMESTAMP(3),
  CONSTRAINT "DriverProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DriverProfile_employeeId_key" ON "DriverProfile"("employeeId");
CREATE INDEX "DriverProfile_companyId_opStatus_idx" ON "DriverProfile"("companyId","opStatus");

-- DriverDocument
CREATE TABLE "DriverDocument" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "driverId" TEXT NOT NULL, "type" "DriverDocType" NOT NULL,
  "number" TEXT, "issueDate" TIMESTAMP(3), "expiryDate" TIMESTAMP(3), "fileKey" TEXT, "fileUrl" TEXT,
  "verified" BOOLEAN NOT NULL DEFAULT false, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DriverDocument_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DriverDocument_driverId_type_idx" ON "DriverDocument"("driverId","type");
CREATE INDEX "DriverDocument_companyId_expiryDate_idx" ON "DriverDocument"("companyId","expiryDate");

-- VehicleDriverAssignment
CREATE TABLE "VehicleDriverAssignment" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "vehicleId" TEXT NOT NULL, "driverId" TEXT NOT NULL,
  "assignedById" TEXT, "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "unassignedAt" TIMESTAMP(3), "reason" TEXT,
  CONSTRAINT "VehicleDriverAssignment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "VehicleDriverAssignment_vehicleId_unassignedAt_idx" ON "VehicleDriverAssignment"("vehicleId","unassignedAt");
CREATE INDEX "VehicleDriverAssignment_driverId_idx" ON "VehicleDriverAssignment"("driverId");

-- VehicleTrailerAssignment
CREATE TABLE "VehicleTrailerAssignment" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "vehicleId" TEXT NOT NULL, "trailerId" TEXT NOT NULL,
  "assignedById" TEXT, "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "unassignedAt" TIMESTAMP(3),
  CONSTRAINT "VehicleTrailerAssignment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "VehicleTrailerAssignment_vehicleId_unassignedAt_idx" ON "VehicleTrailerAssignment"("vehicleId","unassignedAt");
CREATE INDEX "VehicleTrailerAssignment_trailerId_idx" ON "VehicleTrailerAssignment"("trailerId");

-- QRCodeRecord
CREATE TABLE "QRCodeRecord" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "entityType" "QrEntityType" NOT NULL, "vehicleId" TEXT,
  "trailerId" TEXT, "token" TEXT NOT NULL, "scanCount" INTEGER NOT NULL DEFAULT 0, "lastScannedAt" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QRCodeRecord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "QRCodeRecord_vehicleId_key" ON "QRCodeRecord"("vehicleId");
CREATE UNIQUE INDEX "QRCodeRecord_trailerId_key" ON "QRCodeRecord"("trailerId");
CREATE UNIQUE INDEX "QRCodeRecord_token_key" ON "QRCodeRecord"("token");
CREATE INDEX "QRCodeRecord_companyId_entityType_idx" ON "QRCodeRecord"("companyId","entityType");

-- Client
CREATE TABLE "Client" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "name" TEXT NOT NULL, "code" TEXT, "email" TEXT, "phone" TEXT,
  "address" TEXT, "tin" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT true, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, "deletedAt" TIMESTAMP(3),
  CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Client_companyId_isActive_idx" ON "Client"("companyId","isActive");

-- Route
CREATE TABLE "Route" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "name" TEXT NOT NULL, "origin" TEXT, "destination" TEXT,
  "distanceKm" DECIMAL(10,1), "expectedHours" DECIMAL(8,2), "isCrossBorder" BOOLEAN NOT NULL DEFAULT false,
  "fuelStandardKmPerL" DECIMAL(8,2), "mileageRate" DECIMAL(12,2), "allowanceRate" DECIMAL(12,2),
  "currency" TEXT NOT NULL DEFAULT 'TZS', "isActive" BOOLEAN NOT NULL DEFAULT true, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Route_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Route_companyId_isActive_idx" ON "Route"("companyId","isActive");

-- Trip
CREATE TABLE "Trip" (
  "id" TEXT NOT NULL, "number" TEXT NOT NULL, "companyId" TEXT NOT NULL, "branchId" TEXT, "costCentreId" TEXT,
  "clientId" TEXT, "routeId" TEXT, "origin" TEXT, "destination" TEXT, "loadingPoint" TEXT, "offloadingPoint" TEXT,
  "vehicleId" TEXT, "trailerId" TEXT, "driverId" TEXT, "coordinatorId" TEXT, "cargoDescription" TEXT,
  "cargoCategory" TEXT, "cargoQuantity" DECIMAL(12,2), "cargoWeight" DECIMAL(12,2), "containerNumber" TEXT,
  "sealNumber" TEXT, "referenceNumber" TEXT, "expectedDeparture" TIMESTAMP(3), "actualDeparture" TIMESTAMP(3),
  "expectedArrival" TIMESTAMP(3), "actualArrival" TIMESTAMP(3), "standardDistanceKm" DECIMAL(10,1),
  "fuelAllocationLitres" DECIMAL(10,2), "mileageAllowance" DECIMAL(12,2), "returnMileageAllowance" DECIMAL(12,2),
  "currency" TEXT NOT NULL DEFAULT 'TZS', "specialInstructions" TEXT, "priority" "TripPriority" NOT NULL DEFAULT 'NORMAL',
  "status" "TripStatus" NOT NULL DEFAULT 'DRAFT', "safetyCleared" BOOLEAN NOT NULL DEFAULT false,
  "createdById" TEXT, "updatedById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, "deletedAt" TIMESTAMP(3),
  CONSTRAINT "Trip_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Trip_number_key" ON "Trip"("number");
CREATE INDEX "Trip_companyId_status_idx" ON "Trip"("companyId","status");
CREATE INDEX "Trip_driverId_idx" ON "Trip"("driverId");
CREATE INDEX "Trip_vehicleId_idx" ON "Trip"("vehicleId");

-- TripOffer
CREATE TABLE "TripOffer" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT NOT NULL, "driverId" TEXT NOT NULL,
  "status" "TripOfferStatus" NOT NULL DEFAULT 'PENDING', "offeredById" TEXT,
  "offeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "respondedAt" TIMESTAMP(3),
  "declineReason" TEXT, "comment" TEXT,
  CONSTRAINT "TripOffer_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TripOffer_tripId_status_idx" ON "TripOffer"("tripId","status");
CREATE INDEX "TripOffer_driverId_status_idx" ON "TripOffer"("driverId","status");

-- TripStatusHistory
CREATE TABLE "TripStatusHistory" (
  "id" TEXT NOT NULL, "tripId" TEXT NOT NULL, "fromStatus" "TripStatus", "toStatus" "TripStatus" NOT NULL,
  "changedById" TEXT, "reason" TEXT, "gpsLat" DECIMAL(10,6), "gpsLng" DECIMAL(10,6),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TripStatusHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TripStatusHistory_tripId_idx" ON "TripStatusHistory"("tripId");

-- SafetyChecklistTemplate / Item
CREATE TABLE "SafetyChecklistTemplate" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "name" TEXT NOT NULL, "vehicleCategory" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SafetyChecklistTemplate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SafetyChecklistTemplate_companyId_isActive_idx" ON "SafetyChecklistTemplate"("companyId","isActive");
CREATE TABLE "SafetyChecklistItem" (
  "id" TEXT NOT NULL, "templateId" TEXT NOT NULL, "label" TEXT NOT NULL, "critical" BOOLEAN NOT NULL DEFAULT false,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "SafetyChecklistItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SafetyChecklistItem_templateId_idx" ON "SafetyChecklistItem"("templateId");

-- SafetyInspection / Result
CREATE TABLE "SafetyInspection" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT, "vehicleId" TEXT, "driverId" TEXT, "templateId" TEXT,
  "status" "SafetyInspectionStatus" NOT NULL DEFAULT 'IN_PROGRESS', "criticalFailures" INTEGER NOT NULL DEFAULT 0,
  "overriddenById" TEXT, "overrideReason" TEXT, "overrideAttachmentKey" TEXT, "overriddenAt" TIMESTAMP(3),
  "inspectedById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SafetyInspection_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SafetyInspection_companyId_status_idx" ON "SafetyInspection"("companyId","status");
CREATE INDEX "SafetyInspection_tripId_idx" ON "SafetyInspection"("tripId");
CREATE TABLE "SafetyInspectionResult" (
  "id" TEXT NOT NULL, "inspectionId" TEXT NOT NULL, "label" TEXT NOT NULL, "critical" BOOLEAN NOT NULL DEFAULT false,
  "value" "SafetyResultValue" NOT NULL DEFAULT 'PASS', "severity" "SafetySeverity", "comment" TEXT, "photoKey" TEXT,
  "correctiveAction" TEXT,
  CONSTRAINT "SafetyInspectionResult_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SafetyInspectionResult_inspectionId_idx" ON "SafetyInspectionResult"("inspectionId");

-- LoadingRecord
CREATE TABLE "LoadingRecord" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT NOT NULL, "loadedAt" TIMESTAMP(3), "location" TEXT,
  "gpsLat" DECIMAL(10,6), "gpsLng" DECIMAL(10,6), "odometer" DECIMAL(12,1), "odometerPhotoKey" TEXT,
  "cargoQuantity" DECIMAL(12,2), "cargoWeight" DECIMAL(12,2), "cargoCondition" TEXT, "containerNumber" TEXT,
  "sealNumber" TEXT, "photos" JSONB, "deliveryNoteKey" TEXT, "driverComment" TEXT, "verifiedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoadingRecord_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LoadingRecord_tripId_idx" ON "LoadingRecord"("tripId");

-- OffloadingRecord
CREATE TABLE "OffloadingRecord" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT NOT NULL, "arrivedAt" TIMESTAMP(3),
  "offloadStart" TIMESTAMP(3), "offloadEnd" TIMESTAMP(3), "gpsLat" DECIMAL(10,6), "gpsLng" DECIMAL(10,6),
  "finalOdometer" DECIMAL(12,1), "odometerPhotoKey" TEXT, "quantityDelivered" DECIMAL(12,2), "cargoCondition" TEXT,
  "shortage" DECIMAL(12,2), "damageNotes" TEXT, "customerName" TEXT, "customerSignatureKey" TEXT, "podKey" TEXT,
  "photos" JSONB, "driverComment" TEXT, "verifiedById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OffloadingRecord_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OffloadingRecord_tripId_idx" ON "OffloadingRecord"("tripId");

-- RoadPatrolInspection
CREATE TABLE "RoadPatrolInspection" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "qrToken" TEXT, "vehicleId" TEXT, "trailerId" TEXT, "driverId" TEXT,
  "officerId" TEXT, "officerName" TEXT, "checkpoint" TEXT, "gpsLat" DECIMAL(10,6), "gpsLng" DECIMAL(10,6),
  "outcome" "RoadPatrolOutcome" NOT NULL DEFAULT 'CLEAR', "roadworthy" BOOLEAN, "tyreCondition" TEXT,
  "canvasCondition" TEXT, "trailerCondition" TEXT, "visibleDamage" TEXT, "documentsVerified" BOOLEAN NOT NULL DEFAULT false,
  "observations" TEXT, "photos" JSONB, "escalated" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RoadPatrolInspection_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RoadPatrolInspection_companyId_createdAt_idx" ON "RoadPatrolInspection"("companyId","createdAt");
CREATE INDEX "RoadPatrolInspection_vehicleId_idx" ON "RoadPatrolInspection"("vehicleId");

-- EmergencyReport
CREATE TABLE "EmergencyReport" (
  "id" TEXT NOT NULL, "reference" TEXT NOT NULL, "companyId" TEXT NOT NULL, "qrToken" TEXT, "vehicleId" TEXT,
  "category" "EmergencyCategory" NOT NULL, "description" TEXT NOT NULL, "reporterName" TEXT, "reporterPhone" TEXT,
  "gpsLat" DECIMAL(10,6), "gpsLng" DECIMAL(10,6), "photoKeys" JSONB, "status" "EmergencyStatus" NOT NULL DEFAULT 'NEW',
  "handledById" TEXT, "handledAt" TIMESTAMP(3), "ipHash" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmergencyReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EmergencyReport_reference_key" ON "EmergencyReport"("reference");
CREATE INDEX "EmergencyReport_companyId_status_idx" ON "EmergencyReport"("companyId","status");
CREATE INDEX "EmergencyReport_vehicleId_idx" ON "EmergencyReport"("vehicleId");

-- LocationPing
CREATE TABLE "LocationPing" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT, "vehicleId" TEXT, "driverId" TEXT, "source" TEXT NOT NULL,
  "gpsLat" DECIMAL(10,6) NOT NULL, "gpsLng" DECIMAL(10,6) NOT NULL, "speed" DECIMAL(8,2),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LocationPing_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LocationPing_tripId_idx" ON "LocationPing"("tripId");
CREATE INDEX "LocationPing_vehicleId_createdAt_idx" ON "LocationPing"("vehicleId","createdAt");

-- Foreign keys (intra-module parent → child)
ALTER TABLE "DriverDocument" ADD CONSTRAINT "DriverDocument_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "DriverProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VehicleDriverAssignment" ADD CONSTRAINT "VehicleDriverAssignment_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VehicleTrailerAssignment" ADD CONSTRAINT "VehicleTrailerAssignment_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QRCodeRecord" ADD CONSTRAINT "QRCodeRecord_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QRCodeRecord" ADD CONSTRAINT "QRCodeRecord_trailerId_fkey" FOREIGN KEY ("trailerId") REFERENCES "Trailer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TripOffer" ADD CONSTRAINT "TripOffer_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TripStatusHistory" ADD CONSTRAINT "TripStatusHistory_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SafetyChecklistItem" ADD CONSTRAINT "SafetyChecklistItem_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "SafetyChecklistTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SafetyInspection" ADD CONSTRAINT "SafetyInspection_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SafetyInspectionResult" ADD CONSTRAINT "SafetyInspectionResult_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "SafetyInspection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoadingRecord" ADD CONSTRAINT "LoadingRecord_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OffloadingRecord" ADD CONSTRAINT "OffloadingRecord_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
