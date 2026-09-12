-- Fleet Phase 2: fuel, earnings/allowances, expenses, fines, compliance, workshop.

CREATE TYPE "FuelRequestStatus" AS ENUM ('REQUESTED','APPROVED','ISSUED','REJECTED','RECONCILED');
CREATE TYPE "FleetApprovalStatus" AS ENUM ('DRAFT','SUBMITTED','COORDINATOR_APPROVED','MANAGER_APPROVED','FINANCE_APPROVED','APPROVED','SENT_TO_TREASURY','PAID','REJECTED','RETURNED');
CREATE TYPE "EarningKind" AS ENUM ('ONGOING_MILEAGE','RETURN_MILEAGE','ADDITIONAL_MILEAGE','CROSS_BORDER_ALLOWANCE','ROUTE_ALLOWANCE','NIGHT_OUT','SAFARI','WAITING_TIME','SAFE_DRIVING_BONUS','FUEL_EFFICIENCY_BONUS','TRIP_COMPLETION_BONUS');
CREATE TYPE "EarningPayVia" AS ENUM ('TREASURY','PAYROLL','OFFCYCLE_PAYROLL','REIMBURSEMENT','TRIP_ADVANCE','CASH_ADVANCE');
CREATE TYPE "ExpenseCategory" AS ENUM ('FUEL','TOLL','BORDER_FEE','PARKING','WEIGHBRIDGE','REPAIR','SPARE_PARTS','TYRES','ACCOMMODATION','MEALS','LOADING','OFFLOADING','COMMUNICATION','ROAD_PERMIT','CUSTOMS','OTHER');
CREATE TYPE "FineStatus" AS ENUM ('RECORDED','DISPUTED','CONFIRMED','PAID','CANCELLED');
CREATE TYPE "FineResponsibleParty" AS ENUM ('DRIVER','COMPANY','CLIENT','OTHER');
CREATE TYPE "ComplianceOwnerType" AS ENUM ('VEHICLE','DRIVER');
CREATE TYPE "ComplianceDocKind" AS ENUM ('REGISTRATION','INSURANCE','ROAD_LICENCE','INSPECTION','COMESA_YELLOW_CARD','CROSS_BORDER_PERMIT','TRANSIT_PERMIT','CARGO_PERMIT','SPEED_LIMITER','TRACKING_CERT','SERVICE_CERT','OWNERSHIP_DOC','DRIVING_LICENCE','PASSPORT','VISA','NIDA','MEDICAL','DEFENSIVE_DRIVING','DANGEROUS_GOODS','EMPLOYMENT','OTHER');
CREATE TYPE "ComplianceStatus" AS ENUM ('VALID','EXPIRING','EXPIRED');
CREATE TYPE "IssueSeverity" AS ENUM ('LOW','MEDIUM','HIGH','CRITICAL');
CREATE TYPE "VehicleIssueStatus" AS ENUM ('REPORTED','REVIEWED','CONVERTED_TO_JOB','DISMISSED','CLOSED');
CREATE TYPE "WorkshopJobStatus" AS ENUM ('REPORTED','REVIEWED','ASSIGNED','DIAGNOSIS','AWAITING_APPROVAL','WAITING_FOR_PARTS','UNDER_REPAIR','TESTING','COMPLETED','RELEASED');

CREATE TABLE "FuelRequest" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT, "vehicleId" TEXT, "driverId" TEXT, "routeId" TEXT,
  "requestedLitres" DECIMAL(10,2), "approvedLitres" DECIMAL(10,2), "expectedLitres" DECIMAL(10,2), "currentOdometer" DECIMAL(12,1),
  "gaugePhotoKey" TEXT, "odometerPhotoKey" TEXT, "gpsLat" DECIMAL(10,6), "gpsLng" DECIMAL(10,6), "stationName" TEXT,
  "reason" TEXT, "isEmergency" BOOLEAN NOT NULL DEFAULT false, "status" "FuelRequestStatus" NOT NULL DEFAULT 'REQUESTED',
  "approvedById" TEXT, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FuelRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FuelRequest_companyId_status_idx" ON "FuelRequest"("companyId","status");
CREATE INDEX "FuelRequest_vehicleId_idx" ON "FuelRequest"("vehicleId");
CREATE INDEX "FuelRequest_tripId_idx" ON "FuelRequest"("tripId");

CREATE TABLE "FuelTransaction" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "fuelRequestId" TEXT, "tripId" TEXT, "vehicleId" TEXT, "driverId" TEXT,
  "litres" DECIMAL(10,2) NOT NULL, "pricePerLitre" DECIMAL(12,2) NOT NULL, "totalAmount" DECIMAL(14,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'TZS', "stationName" TEXT, "odometer" DECIMAL(12,1), "receiptKey" TEXT, "voucherNumber" TEXT,
  "gpsLat" DECIMAL(10,6), "gpsLng" DECIMAL(10,6), "filledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FuelTransaction_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FuelTransaction_companyId_vehicleId_idx" ON "FuelTransaction"("companyId","vehicleId");
CREATE INDEX "FuelTransaction_tripId_idx" ON "FuelTransaction"("tripId");

CREATE TABLE "FleetEarning" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT, "driverId" TEXT NOT NULL, "kind" "EarningKind" NOT NULL,
  "distanceKm" DECIMAL(10,1), "rate" DECIMAL(12,2), "amount" DECIMAL(14,2) NOT NULL, "currency" TEXT NOT NULL DEFAULT 'TZS',
  "payVia" "EarningPayVia" NOT NULL DEFAULT 'TREASURY', "notes" TEXT, "status" "FleetApprovalStatus" NOT NULL DEFAULT 'DRAFT',
  "paymentRequestId" TEXT, "payrollExported" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT, "approvedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetEarning_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FleetEarning_companyId_status_idx" ON "FleetEarning"("companyId","status");
CREATE INDEX "FleetEarning_driverId_idx" ON "FleetEarning"("driverId");
CREATE INDEX "FleetEarning_tripId_idx" ON "FleetEarning"("tripId");

CREATE TABLE "TripExpense" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT, "driverId" TEXT, "vehicleId" TEXT, "category" "ExpenseCategory" NOT NULL,
  "description" TEXT, "amount" DECIMAL(14,2) NOT NULL, "currency" TEXT NOT NULL DEFAULT 'TZS', "receiptKey" TEXT,
  "status" "FleetApprovalStatus" NOT NULL DEFAULT 'DRAFT', "paymentRequestId" TEXT, "createdById" TEXT, "approvedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TripExpense_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TripExpense_companyId_status_idx" ON "TripExpense"("companyId","status");
CREATE INDEX "TripExpense_tripId_idx" ON "TripExpense"("tripId");

CREATE TABLE "Fine" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT, "driverId" TEXT, "vehicleId" TEXT, "trailerId" TEXT,
  "category" TEXT NOT NULL, "authority" TEXT, "reference" TEXT, "fineDate" TIMESTAMP(3), "location" TEXT,
  "amount" DECIMAL(14,2) NOT NULL, "currency" TEXT NOT NULL DEFAULT 'TZS', "description" TEXT, "driverExplanation" TEXT,
  "documentKey" TEXT, "responsibleParty" "FineResponsibleParty" NOT NULL DEFAULT 'DRIVER', "status" "FineStatus" NOT NULL DEFAULT 'RECORDED',
  "paymentRequestId" TEXT, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Fine_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Fine_companyId_status_idx" ON "Fine"("companyId","status");
CREATE INDEX "Fine_driverId_idx" ON "Fine"("driverId");

CREATE TABLE "ComplianceDocument" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "ownerType" "ComplianceOwnerType" NOT NULL, "vehicleId" TEXT, "driverId" TEXT,
  "kind" "ComplianceDocKind" NOT NULL, "number" TEXT, "issueDate" TIMESTAMP(3), "expiryDate" TIMESTAMP(3),
  "blocksTrip" BOOLEAN NOT NULL DEFAULT false, "fileKey" TEXT, "lastAlertDays" INTEGER, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ComplianceDocument_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ComplianceDocument_companyId_expiryDate_idx" ON "ComplianceDocument"("companyId","expiryDate");
CREATE INDEX "ComplianceDocument_vehicleId_idx" ON "ComplianceDocument"("vehicleId");
CREATE INDEX "ComplianceDocument_driverId_idx" ON "ComplianceDocument"("driverId");

CREATE TABLE "VehicleIssue" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "vehicleId" TEXT NOT NULL, "tripId" TEXT, "reportedById" TEXT,
  "title" TEXT NOT NULL, "description" TEXT, "severity" "IssueSeverity" NOT NULL DEFAULT 'MEDIUM', "status" "VehicleIssueStatus" NOT NULL DEFAULT 'REPORTED',
  "photos" JSONB, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VehicleIssue_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "VehicleIssue_companyId_status_idx" ON "VehicleIssue"("companyId","status");
CREATE INDEX "VehicleIssue_vehicleId_idx" ON "VehicleIssue"("vehicleId");

CREATE TABLE "WorkshopJob" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "vehicleId" TEXT NOT NULL, "issueId" TEXT, "jobNumber" TEXT NOT NULL,
  "description" TEXT, "diagnosis" TEXT, "status" "WorkshopJobStatus" NOT NULL DEFAULT 'REPORTED', "vendorId" TEXT, "assignedToId" TEXT,
  "labourCost" DECIMAL(14,2) NOT NULL DEFAULT 0, "partsCost" DECIMAL(14,2) NOT NULL DEFAULT 0, "totalCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'TZS', "downtimeHours" DECIMAL(10,1), "approvalStatus" "FleetApprovalStatus" NOT NULL DEFAULT 'DRAFT',
  "paymentRequestId" TEXT, "releasedById" TEXT, "releasedAt" TIMESTAMP(3), "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkshopJob_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkshopJob_jobNumber_key" ON "WorkshopJob"("jobNumber");
CREATE INDEX "WorkshopJob_companyId_status_idx" ON "WorkshopJob"("companyId","status");
CREATE INDEX "WorkshopJob_vehicleId_idx" ON "WorkshopJob"("vehicleId");

CREATE TABLE "WorkshopPart" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "jobId" TEXT NOT NULL, "inventoryItemId" TEXT, "name" TEXT NOT NULL,
  "quantity" DECIMAL(12,2) NOT NULL, "unitCost" DECIMAL(14,2) NOT NULL DEFAULT 0, "totalCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "issuedFromStock" BOOLEAN NOT NULL DEFAULT false, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkshopPart_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkshopPart_jobId_idx" ON "WorkshopPart"("jobId");

-- FKs (intra-module)
ALTER TABLE "FuelTransaction" ADD CONSTRAINT "FuelTransaction_fuelRequestId_fkey" FOREIGN KEY ("fuelRequestId") REFERENCES "FuelRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkshopJob" ADD CONSTRAINT "WorkshopJob_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "VehicleIssue"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkshopPart" ADD CONSTRAINT "WorkshopPart_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "WorkshopJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
