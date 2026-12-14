-- Workshop & Stores phase 1: stores (warehouses), stock held per store at an
-- average cost, material requisitions and stocktakes. Adds nullable columns to
-- StockMovement and FinSupplierBill; existing rows are untouched. Safe to run twice.

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN IF NOT EXISTS "companyId" TEXT,
ADD COLUMN IF NOT EXISTS "countId" TEXT,
ADD COLUMN IF NOT EXISTS "currency" TEXT,
ADD COLUMN IF NOT EXISTS "jobId" TEXT,
ADD COLUMN IF NOT EXISTS "kind" TEXT,
ADD COLUMN IF NOT EXISTS "postingKey" TEXT,
ADD COLUMN IF NOT EXISTS "qty" DECIMAL(14,3),
ADD COLUMN IF NOT EXISTS "receiptNo" TEXT,
ADD COLUMN IF NOT EXISTS "requisitionId" TEXT,
ADD COLUMN IF NOT EXISTS "requisitionLineId" TEXT,
ADD COLUMN IF NOT EXISTS "supplierName" TEXT,
ADD COLUMN IF NOT EXISTS "supplierRef" TEXT,
ADD COLUMN IF NOT EXISTS "toWarehouseId" TEXT,
ADD COLUMN IF NOT EXISTS "totalCost" DECIMAL(16,2),
ADD COLUMN IF NOT EXISTS "tripId" TEXT,
ADD COLUMN IF NOT EXISTS "unitCost" DECIMAL(16,4),
ADD COLUMN IF NOT EXISTS "vehicleId" TEXT,
ADD COLUMN IF NOT EXISTS "vendorId" TEXT,
ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- AlterTable
ALTER TABLE "FinSupplierBill" ADD COLUMN IF NOT EXISTS "stockReceiptNo" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "StoreWarehouse" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'MAIN',
    "location" TEXT,
    "keeperId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreWarehouse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StockBalance" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "bin" TEXT,
    "quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "reserved" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "avgCost" DECIMAL(16,4) NOT NULL DEFAULT 0,
    "minLevel" DECIMAL(14,3),
    "lastReceivedAt" TIMESTAMP(3),
    "lastIssuedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockBalance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "MaterialRequisition" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'JOB',
    "jobId" TEXT,
    "vehicleId" TEXT,
    "tripId" TEXT,
    "department" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "notes" TEXT,
    "requestedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectedById" TEXT,
    "rejectionReason" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MaterialRequisition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "MaterialRequisitionLine" (
    "id" TEXT NOT NULL,
    "requisitionId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "reservedQty" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "issuedQty" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "returnedQty" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "MaterialRequisitionLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StockCount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "createdById" TEXT,
    "postedById" TEXT,
    "postedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockCount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StockCountLine" (
    "id" TEXT NOT NULL,
    "countId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "systemQty" DECIMAL(14,3) NOT NULL,
    "countedQty" DECIMAL(14,3),
    "unitCost" DECIMAL(16,4) NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "StockCountLine_pkey" PRIMARY KEY ("id")
);


-- CreateIndex
CREATE INDEX IF NOT EXISTS "StoreWarehouse_companyId_isActive_idx" ON "StoreWarehouse"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StoreWarehouse_companyId_code_key" ON "StoreWarehouse"("companyId", "code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockBalance_companyId_itemId_idx" ON "StockBalance"("companyId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StockBalance_warehouseId_itemId_key" ON "StockBalance"("warehouseId", "itemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequisition_companyId_status_idx" ON "MaterialRequisition"("companyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequisition_jobId_idx" ON "MaterialRequisition"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "MaterialRequisition_companyId_number_key" ON "MaterialRequisition"("companyId", "number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequisitionLine_requisitionId_idx" ON "MaterialRequisitionLine"("requisitionId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequisitionLine_itemId_idx" ON "MaterialRequisitionLine"("itemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockCount_companyId_status_idx" ON "StockCount"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StockCount_companyId_number_key" ON "StockCount"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StockCountLine_countId_itemId_key" ON "StockCountLine"("countId", "itemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_companyId_createdAt_idx" ON "StockMovement"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_receiptNo_idx" ON "StockMovement"("receiptNo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_jobId_idx" ON "StockMovement"("jobId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockMovement_requisitionId_idx" ON "StockMovement"("requisitionId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FinSupplierBill_stockReceiptNo_idx" ON "FinSupplierBill"("stockReceiptNo");


-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "StockBalance" ADD CONSTRAINT "StockBalance_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "StoreWarehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "MaterialRequisitionLine" ADD CONSTRAINT "MaterialRequisitionLine_requisitionId_fkey" FOREIGN KEY ("requisitionId") REFERENCES "MaterialRequisition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "StockCountLine" ADD CONSTRAINT "StockCountLine_countId_fkey" FOREIGN KEY ("countId") REFERENCES "StockCount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

