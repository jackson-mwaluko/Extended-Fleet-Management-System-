-- V32: Fine evidence attachments + Asset source module (ICT / Workshop / SHEQ)

-- 1) Optional evidence attachments on a fine (JSON array of {key,url,name,mimeType})
ALTER TABLE "Fine" ADD COLUMN IF NOT EXISTS "attachments" JSONB;

-- 2) Asset provenance so drivers only see Workshop/SHEQ-provisioned assets.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AssetSourceModule') THEN
    CREATE TYPE "AssetSourceModule" AS ENUM ('ICT', 'WORKSHOP', 'SHEQ');
  END IF;
END$$;

ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "sourceModule" "AssetSourceModule" NOT NULL DEFAULT 'ICT';

CREATE INDEX IF NOT EXISTS "Asset_sourceModule_idx" ON "Asset" ("sourceModule");
