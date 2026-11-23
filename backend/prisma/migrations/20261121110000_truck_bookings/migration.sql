CREATE TABLE IF NOT EXISTS "TruckBooking" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "clientId" TEXT,
  "clientName" TEXT,
  "vehicleId" TEXT NOT NULL,
  "trailerId" TEXT,
  "driverId" TEXT,
  "operation" TEXT NOT NULL DEFAULT 'TRANSIT',
  "transporter" TEXT,
  "horseReg" TEXT NOT NULL,
  "trailerReg" TEXT,
  "trailerType" TEXT,
  "driverName" TEXT,
  "driverPhone" TEXT,
  "licenceNumber" TEXT,
  "passportNumber" TEXT,
  "weightKg" DECIMAL(12,2),
  "eta" TIMESTAMP(3),
  "currentLocation" TEXT,
  "compliance" JSONB,
  "status" TEXT NOT NULL DEFAULT 'BOOKED',
  "notes" TEXT,
  "cancelReason" TEXT,
  "source" TEXT NOT NULL DEFAULT 'FORM',
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TruckBooking_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TruckBooking_companyId_number_key" ON "TruckBooking"("companyId", "number");
CREATE INDEX IF NOT EXISTS "TruckBooking_companyId_status_idx" ON "TruckBooking"("companyId", "status");
CREATE INDEX IF NOT EXISTS "TruckBooking_vehicleId_status_idx" ON "TruckBooking"("vehicleId", "status");
CREATE INDEX IF NOT EXISTS "TruckBooking_clientId_idx" ON "TruckBooking"("clientId");
