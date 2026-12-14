-- Centralized procurement, phase 1 (2026-12-14): each purchase requisition records the
-- requesting department and the record it came from in that department's module, the
-- Procurement officer handling it, and the department's confirmation of receipt.
-- New nullable columns and indexes only; safe to run more than once.

ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "requestingDepartment" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "sourceModule" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "sourceRecordType" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "sourceRecordId" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "sourceLabel" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "sourceLink" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "officerId" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "officerAssignedAt" TIMESTAMP(3);
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "receiptConfirmedAt" TIMESTAMP(3);
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "receiptConfirmedById" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "receiptNote" TEXT;

CREATE INDEX IF NOT EXISTS "PurchaseRequisition_companyId_requestingDepartment_idx" ON "PurchaseRequisition"("companyId", "requestingDepartment");
CREATE INDEX IF NOT EXISTS "PurchaseRequisition_requestedById_idx" ON "PurchaseRequisition"("requestedById");

-- Existing requisitions: the department they evidently came from.
UPDATE "PurchaseRequisition" SET "requestingDepartment" = CASE
  WHEN "category" = 'ICT' THEN 'ICT'
  WHEN "jobId" IS NOT NULL THEN 'WORKSHOP'
  WHEN "source" IN ('STORES_SHORTAGE', 'REORDER') THEN 'STORES'
  ELSE 'OTHER' END
WHERE "requestingDepartment" IS NULL;
