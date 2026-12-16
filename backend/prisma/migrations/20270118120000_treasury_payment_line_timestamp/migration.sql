ALTER TABLE "PaymentBatchItem" ADD COLUMN "updatedAt" TIMESTAMP(3);
UPDATE "PaymentBatchItem" SET "updatedAt" = "createdAt" WHERE "updatedAt" IS NULL;
ALTER TABLE "PaymentBatchItem"
    ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN "updatedAt" SET NOT NULL;
