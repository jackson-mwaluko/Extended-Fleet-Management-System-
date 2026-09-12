-- V31.0.7 — capture actual offloaded tonnage and expose load variance in Fleet/TC reporting.
ALTER TABLE "Trip"
  ADD COLUMN IF NOT EXISTS "offloadedTonnes" DECIMAL(12,2),
  ADD COLUMN IF NOT EXISTS "offloadedTonnesEnteredAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "offloadedTonnesEnteredById" TEXT,
  ADD COLUMN IF NOT EXISTS "offloadedTonnesEnteredByRole" TEXT;

ALTER TABLE "TripDailyUpdate"
  ADD COLUMN IF NOT EXISTS "offloadedTonnes" DECIMAL(12,2);

ALTER TABLE "OffloadingRecord"
  ADD COLUMN IF NOT EXISTS "offloadedTonnes" DECIMAL(12,2);
