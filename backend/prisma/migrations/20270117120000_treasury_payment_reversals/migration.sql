ALTER TABLE "PaymentBatchItem"
    ADD COLUMN "reversedAt" TIMESTAMP(3),
    ADD COLUMN "reversalReason" TEXT;

UPDATE "PaymentBatchItem" AS line
SET "status" = 'REVERSED', "reversedAt" = reversal."reversalDate", "reversalReason" = reversal."reason"
FROM "PaymentReversal" AS reversal
WHERE line."sourceType" = 'PAYMENT_REQUEST'
  AND line."companyId" = reversal."companyId"
  AND line."sourceId" = reversal."requestId"
  AND line."executionId" = reversal."executionId"
  AND line."status" = 'PAID'
  AND reversal."status" = 'RECORDED'
  AND reversal."reversalDate" IS NOT NULL;

UPDATE "PaymentBatchItem" AS line
SET "status" = 'REVERSED', "reversedAt" = payment."reversedAt", "reversalReason" = payment."reversalReason"
FROM "FinSupplierPayment" AS payment
WHERE line."sourceType" = 'SUPPLIER_BILL'
  AND line."companyId" = payment."companyId"
  AND line."sourceId" = payment."billId"
  AND line."executionId" = payment."id"
  AND line."status" = 'PAID'
  AND payment."reversedAt" IS NOT NULL;
