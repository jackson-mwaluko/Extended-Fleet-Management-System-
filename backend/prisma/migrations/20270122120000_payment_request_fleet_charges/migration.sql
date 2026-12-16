ALTER TABLE "PaymentRequest" ADD COLUMN "fleetAssets" JSONB;
ALTER TABLE "PaymentRequestLine" ADD COLUMN "charges" JSONB;
