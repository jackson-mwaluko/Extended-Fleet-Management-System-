-- Centralized procurement, phase 4: quality inspection on goods received,
-- returns to the supplier, and the three-way match on supplier bills. Idempotent.

-- Each delivered line: what came, what was rejected and why, and its return.
-- GoodsReceiptLine.quantity stays the ACCEPTED quantity (what went into stock and is billable).
ALTER TABLE "GoodsReceiptLine" ADD COLUMN IF NOT EXISTS "deliveredQty" DECIMAL(14,3);
ALTER TABLE "GoodsReceiptLine" ADD COLUMN IF NOT EXISTS "rejectedQty" DECIMAL(14,3) NOT NULL DEFAULT 0;
ALTER TABLE "GoodsReceiptLine" ADD COLUMN IF NOT EXISTS "rejectReason" TEXT;
ALTER TABLE "GoodsReceiptLine" ADD COLUMN IF NOT EXISTS "returnStatus" TEXT; -- TO_RETURN | RETURNED
ALTER TABLE "GoodsReceiptLine" ADD COLUMN IF NOT EXISTS "returnedAt" TIMESTAMP(3);
ALTER TABLE "GoodsReceiptLine" ADD COLUMN IF NOT EXISTS "returnRef" TEXT;

-- The inspection of the whole delivery.
ALTER TABLE "GoodsReceipt" ADD COLUMN IF NOT EXISTS "inspectionStatus" TEXT; -- ACCEPTED | PARTIAL | REJECTED
ALTER TABLE "GoodsReceipt" ADD COLUMN IF NOT EXISTS "inspectedById" TEXT;
ALTER TABLE "GoodsReceipt" ADD COLUMN IF NOT EXISTS "inspectionNotes" TEXT;

-- Supplier bills: the three-way match (order, goods received, bill) checked on verification.
ALTER TABLE "FinSupplierBill" ADD COLUMN IF NOT EXISTS "matchStatus" TEXT; -- MATCHED | VARIANCE | NOT_APPLICABLE
ALTER TABLE "FinSupplierBill" ADD COLUMN IF NOT EXISTS "matchResult" JSONB;
ALTER TABLE "FinSupplierBill" ADD COLUMN IF NOT EXISTS "matchOverrideReason" TEXT;
ALTER TABLE "FinSupplierBill" ADD COLUMN IF NOT EXISTS "matchCheckedAt" TIMESTAMP(3);
