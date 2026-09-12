-- One actual departure tonnage value. No expected/actual duplicate fields.
ALTER TABLE "Trip"
  ADD COLUMN IF NOT EXISTS "loadedTonnes" DECIMAL(12,2),
  ADD COLUMN IF NOT EXISTS "loadedTonnesEnteredAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "loadedTonnesEnteredById" TEXT,
  ADD COLUMN IF NOT EXISTS "loadedTonnesEnteredByRole" TEXT;

ALTER TABLE "TripDailyUpdate"
  ADD COLUMN IF NOT EXISTS "loadedTonnes" DECIMAL(12,2);
