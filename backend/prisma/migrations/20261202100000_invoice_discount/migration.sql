-- Invoice discounts: a % or an amount off the subtotal, shared across the lines.
ALTER TABLE "FinInvoice" ADD COLUMN IF NOT EXISTS "discountType" TEXT;
ALTER TABLE "FinInvoice" ADD COLUMN IF NOT EXISTS "discountValue" DECIMAL(16,4);
ALTER TABLE "FinInvoice" ADD COLUMN IF NOT EXISTS "discountAmount" DECIMAL(16,2) NOT NULL DEFAULT 0;
ALTER TABLE "FinInvoice" ADD COLUMN IF NOT EXISTS "discountReason" TEXT;
ALTER TABLE "FinInvoiceLine" ADD COLUMN IF NOT EXISTS "grossAmount" DECIMAL(16,2);
ALTER TABLE "FinInvoiceLine" ADD COLUMN IF NOT EXISTS "discount" DECIMAL(16,2) NOT NULL DEFAULT 0;
