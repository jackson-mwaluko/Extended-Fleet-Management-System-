-- Driver/Fleet workspace integration: operational roles, route refuelling points,
-- daily vehicle checks and proof-of-delivery evidence.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'DRIVER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'TRANSPORT_COORDINATOR';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'TRANSPORT_MANAGER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'OPERATIONS_MANAGER';

CREATE TABLE IF NOT EXISTS "RouteRefuelPoint" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "routeId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "locationName" TEXT NOT NULL,
  "region" TEXT,
  "country" TEXT,
  "distanceFromOriginKm" DECIMAL(10,1),
  "expectedLitres" DECIMAL(10,2),
  "stationName" TEXT,
  "notes" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RouteRefuelPoint_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RouteRefuelPoint_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "RouteRefuelPoint_routeId_sequence_key" ON "RouteRefuelPoint"("routeId", "sequence");
CREATE INDEX IF NOT EXISTS "RouteRefuelPoint_companyId_routeId_idx" ON "RouteRefuelPoint"("companyId", "routeId");

ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "tyreCondition" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "engineCondition" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "engineOilLevel" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "coolantLevel" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "brakeCondition" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "lightsCondition" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "batteryCondition" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "mirrorsCondition" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "hornCondition" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "fireExtinguisherPresent" BOOLEAN;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "warningTrianglePresent" BOOLEAN;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "firstAidKitPresent" BOOLEAN;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "checkPassed" BOOLEAN;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "checkNotes" TEXT;
ALTER TABLE "TripDailyUpdate" ADD COLUMN IF NOT EXISTS "proofOfDeliveryKey" TEXT;
