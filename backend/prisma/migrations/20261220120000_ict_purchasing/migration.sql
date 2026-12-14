-- ICT purchasing (ICT ↔ Finance phase 1): an asset remembers the purchase order and
-- goods-receipt line it was bought on. Idempotent.
ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "purchaseOrderId" TEXT;
ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "goodsReceiptLineId" TEXT;
CREATE INDEX IF NOT EXISTS "Asset_purchaseOrderId_idx" ON "Asset"("purchaseOrderId");
