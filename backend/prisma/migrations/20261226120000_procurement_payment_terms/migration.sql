-- Centralized procurement, phase 3: structured supplier payment terms. Idempotent.
-- The plan (full / part advance, on delivery, 30/60/90-day credit, instalments,
-- custom) on the supplier's quote and on the purchase order.
ALTER TABLE "PurchaseQuote" ADD COLUMN IF NOT EXISTS "paymentPlan" JSONB;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "paymentPlan" JSONB;

-- Advance payment requests are found by their purchase order.
CREATE INDEX IF NOT EXISTS "PaymentRequest_companyId_purchaseOrderNumber_idx" ON "PaymentRequest"("companyId", "purchaseOrderNumber");
-- Bills are found by their purchase order (advances applied, obligations).
CREATE INDEX IF NOT EXISTS "FinSupplierBill_companyId_purchaseOrderRef_idx" ON "FinSupplierBill"("companyId", "purchaseOrderRef");
