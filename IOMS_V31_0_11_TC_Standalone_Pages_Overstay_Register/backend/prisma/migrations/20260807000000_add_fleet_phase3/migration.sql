-- Fleet Phase 3: geofencing, route profitability, predictive-maintenance inputs, messaging.

CREATE TYPE "GeofenceType" AS ENUM ('CIRCLE','POLYGON');
CREATE TYPE "GeofenceEventType" AS ENUM ('ENTER','EXIT');
CREATE TYPE "MessageThreadScope" AS ENUM ('TRIP','GENERAL','INCIDENT','COMPLIANCE');

CREATE TABLE "Geofence" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "name" TEXT NOT NULL, "type" "GeofenceType" NOT NULL DEFAULT 'CIRCLE',
  "centerLat" DECIMAL(10,6), "centerLng" DECIMAL(10,6), "radiusM" INTEGER, "polygon" JSONB,
  "alertOnEnter" BOOLEAN NOT NULL DEFAULT false, "alertOnExit" BOOLEAN NOT NULL DEFAULT true, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Geofence_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Geofence_companyId_isActive_idx" ON "Geofence"("companyId","isActive");

CREATE TABLE "GeofenceEvent" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "geofenceId" TEXT NOT NULL, "vehicleId" TEXT, "tripId" TEXT, "driverId" TEXT,
  "type" "GeofenceEventType" NOT NULL, "gpsLat" DECIMAL(10,6) NOT NULL, "gpsLng" DECIMAL(10,6) NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GeofenceEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GeofenceEvent_companyId_geofenceId_idx" ON "GeofenceEvent"("companyId","geofenceId");
CREATE INDEX "GeofenceEvent_tripId_idx" ON "GeofenceEvent"("tripId");

CREATE TABLE "TripBilling" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "tripId" TEXT NOT NULL, "revenue" DECIMAL(16,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'TZS', "clientRate" DECIMAL(16,2), "invoiceNumber" TEXT, "notes" TEXT,
  "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TripBilling_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TripBilling_tripId_key" ON "TripBilling"("tripId");
CREATE INDEX "TripBilling_companyId_idx" ON "TripBilling"("companyId");

CREATE TABLE "ServiceSchedule" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "vehicleId" TEXT NOT NULL, "intervalKm" INTEGER, "intervalDays" INTEGER,
  "lastServiceKm" DECIMAL(12,1), "lastServiceDate" TIMESTAMP(3), "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ServiceSchedule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ServiceSchedule_vehicleId_key" ON "ServiceSchedule"("vehicleId");
CREATE INDEX "ServiceSchedule_companyId_idx" ON "ServiceSchedule"("companyId");

CREATE TABLE "MessageThread" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "scope" "MessageThreadScope" NOT NULL DEFAULT 'GENERAL', "subject" TEXT NOT NULL,
  "tripId" TEXT, "participants" JSONB, "createdById" TEXT, "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MessageThread_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MessageThread_companyId_scope_idx" ON "MessageThread"("companyId","scope");
CREATE INDEX "MessageThread_tripId_idx" ON "MessageThread"("tripId");

CREATE TABLE "Message" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "threadId" TEXT NOT NULL, "senderId" TEXT, "body" TEXT NOT NULL,
  "attachments" JSONB, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Message_threadId_idx" ON "Message"("threadId");

ALTER TABLE "GeofenceEvent" ADD CONSTRAINT "GeofenceEvent_geofenceId_fkey" FOREIGN KEY ("geofenceId") REFERENCES "Geofence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Message" ADD CONSTRAINT "Message_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "MessageThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
