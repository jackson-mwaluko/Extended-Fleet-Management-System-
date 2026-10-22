-- Scheduled training session: lets SHEQ invite trainees/trainers with a date
-- and remind them the day before.
ALTER TABLE "SheqTrainingRequirement"
  ADD COLUMN IF NOT EXISTS "sessionAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "sessionLocation" TEXT;

CREATE INDEX IF NOT EXISTS "SheqTrainingRequirement_sessionAt_idx" ON "SheqTrainingRequirement"("sessionAt");
