-- Document Centre: people kept informed about a signing request (notified, may open it), not signing.
ALTER TABLE "SignDocument" ADD COLUMN IF NOT EXISTS "watcherIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
