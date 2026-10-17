-- Per-user revenue display currency (USD / TZS) and the user's own exchange rate.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "displayCurrency" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "usdTzsRate" DECIMAL(14,4);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "usdTzsRateUpdatedAt" TIMESTAMP(3);
