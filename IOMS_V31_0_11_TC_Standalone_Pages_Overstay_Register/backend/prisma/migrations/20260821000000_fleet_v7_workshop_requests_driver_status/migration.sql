CREATE TYPE "WorkshopStockRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'PARTIALLY_FULFILLED', 'FULFILLED', 'REJECTED', 'CANCELLED', 'RETURNED');
CREATE TYPE "DriverStatusActionType" AS ENUM ('STATUS_CHANGE', 'PROGRESS_UPDATE', 'REINSTATEMENT');

CREATE TABLE "WorkshopStockRequest" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "itemId" TEXT NOT NULL,
  "driverId" TEXT NOT NULL,
  "employeeId" TEXT,
  "vehicleId" TEXT,
  "tripId" TEXT,
  "quantityRequested" INTEGER NOT NULL DEFAULT 1,
  "quantityApproved" INTEGER,
  "quantityIssued" INTEGER NOT NULL DEFAULT 0,
  "status" "WorkshopStockRequestStatus" NOT NULL DEFAULT 'PENDING',
  "reason" TEXT NOT NULL,
  "workshopNote" TEXT,
  "returnRequired" BOOLEAN NOT NULL DEFAULT false,
  "requestedById" TEXT NOT NULL,
  "reviewedById" TEXT,
  "fulfilledById" TEXT,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMP(3),
  "fulfilledAt" TIMESTAMP(3),
  "returnedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkshopStockRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DriverStatusHistory" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "driverId" TEXT NOT NULL,
  "previousStatus" "DriverOpStatus",
  "newStatus" "DriverOpStatus" NOT NULL,
  "actionType" "DriverStatusActionType" NOT NULL DEFAULT 'STATUS_CHANGE',
  "reason" TEXT NOT NULL,
  "progressNote" TEXT,
  "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "effectiveTo" TIMESTAMP(3),
  "resolvedAt" TIMESTAMP(3),
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DriverStatusHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WorkshopStockRequest_companyId_status_idx" ON "WorkshopStockRequest"("companyId", "status");
CREATE INDEX "WorkshopStockRequest_driverId_status_idx" ON "WorkshopStockRequest"("driverId", "status");
CREATE INDEX "WorkshopStockRequest_itemId_idx" ON "WorkshopStockRequest"("itemId");
CREATE INDEX "WorkshopStockRequest_vehicleId_idx" ON "WorkshopStockRequest"("vehicleId");
CREATE INDEX "DriverStatusHistory_driverId_createdAt_idx" ON "DriverStatusHistory"("driverId", "createdAt");
CREATE INDEX "DriverStatusHistory_companyId_newStatus_idx" ON "DriverStatusHistory"("companyId", "newStatus");

ALTER TABLE "WorkshopStockRequest" ADD CONSTRAINT "WorkshopStockRequest_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
