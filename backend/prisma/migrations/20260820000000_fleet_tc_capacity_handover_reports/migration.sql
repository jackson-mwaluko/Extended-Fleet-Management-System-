-- Fleet V6: TC capacity, temporary handover and leave cover.
ALTER TABLE "FleetSetting" ADD COLUMN IF NOT EXISTS "maxTrucksPerCoordinator" INTEGER;

DO $$ BEGIN
  CREATE TYPE "FleetHandoverReason" AS ENUM ('EMERGENCY', 'LEAVE', 'MANAGER_COVER', 'TRAINING', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "FleetHandoverStatus" AS ENUM ('DRAFT', 'INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "FleetHandoverInviteStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "FleetHandoverVehicleStatus" AS ENUM ('PENDING', 'TEMPORARILY_ASSIGNED', 'RESTORED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "FleetCoordinatorHandover" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "sourceCoordinatorId" TEXT NOT NULL,
  "reasonType" "FleetHandoverReason" NOT NULL DEFAULT 'OTHER',
  "reason" TEXT,
  "leaveRequestId" TEXT,
  "startDate" TIMESTAMP(3) NOT NULL,
  "endDate" TIMESTAMP(3) NOT NULL,
  "status" "FleetHandoverStatus" NOT NULL DEFAULT 'DRAFT',
  "managerInitiated" BOOLEAN NOT NULL DEFAULT false,
  "createdById" TEXT,
  "completedById" TEXT,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetCoordinatorHandover_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "FleetHandoverInvite" (
  "id" TEXT NOT NULL,
  "handoverId" TEXT NOT NULL,
  "recipientCoordinatorId" TEXT NOT NULL,
  "status" "FleetHandoverInviteStatus" NOT NULL DEFAULT 'PENDING',
  "message" TEXT,
  "responseNote" TEXT,
  "respondedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetHandoverInvite_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "FleetHandoverVehicle" (
  "id" TEXT NOT NULL,
  "inviteId" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "originalCoordinatorId" TEXT NOT NULL,
  "temporaryCoordinatorId" TEXT NOT NULL,
  "status" "FleetHandoverVehicleStatus" NOT NULL DEFAULT 'PENDING',
  "assignedAt" TIMESTAMP(3),
  "restoredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FleetHandoverVehicle_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "FleetHandoverInvite_handoverId_recipientCoordinatorId_key" ON "FleetHandoverInvite"("handoverId", "recipientCoordinatorId");
CREATE UNIQUE INDEX IF NOT EXISTS "FleetHandoverVehicle_inviteId_vehicleId_key" ON "FleetHandoverVehicle"("inviteId", "vehicleId");
CREATE INDEX IF NOT EXISTS "FleetCoordinatorHandover_companyId_status_idx" ON "FleetCoordinatorHandover"("companyId", "status");
CREATE INDEX IF NOT EXISTS "FleetCoordinatorHandover_sourceCoordinatorId_startDate_endDate_idx" ON "FleetCoordinatorHandover"("sourceCoordinatorId", "startDate", "endDate");
CREATE INDEX IF NOT EXISTS "FleetCoordinatorHandover_leaveRequestId_idx" ON "FleetCoordinatorHandover"("leaveRequestId");
CREATE INDEX IF NOT EXISTS "FleetHandoverInvite_recipientCoordinatorId_status_idx" ON "FleetHandoverInvite"("recipientCoordinatorId", "status");
CREATE INDEX IF NOT EXISTS "FleetHandoverVehicle_vehicleId_status_idx" ON "FleetHandoverVehicle"("vehicleId", "status");
CREATE INDEX IF NOT EXISTS "FleetHandoverVehicle_temporaryCoordinatorId_status_idx" ON "FleetHandoverVehicle"("temporaryCoordinatorId", "status");

DO $$ BEGIN
  ALTER TABLE "FleetHandoverInvite" ADD CONSTRAINT "FleetHandoverInvite_handoverId_fkey"
  FOREIGN KEY ("handoverId") REFERENCES "FleetCoordinatorHandover"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  INSERT INTO "Setting" ("key", "value", "updatedAt")
  VALUES ('fleet.defaultMaxTrucksPerCoordinator', '50', CURRENT_TIMESTAMP)
  ON CONFLICT ("key") DO NOTHING;
EXCEPTION WHEN undefined_table THEN NULL; END $$;
