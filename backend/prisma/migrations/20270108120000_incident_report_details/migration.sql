-- The incident report form (categories, consequence, causes, measures, reviewer).
ALTER TABLE "SheqIncidentReport" ADD COLUMN IF NOT EXISTS "details" JSONB;
