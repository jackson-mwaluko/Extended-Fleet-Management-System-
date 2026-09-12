-- Fleet V14
-- 1) Cross-registry uniqueness for truck/trailer registration + chassis.
-- 2) Restore permanent TC ownership for databases that ran V13 temporary field swapping.

DO $$ BEGIN
  CREATE TYPE "FleetAssetIdentityType" AS ENUM ('VEHICLE', 'TRAILER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "FleetAssetIdentifierKind" AS ENUM ('REGISTRATION', 'CHASSIS');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "FleetAssetIdentity" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "assetType" "FleetAssetIdentityType" NOT NULL,
  "assetId" TEXT NOT NULL,
  "identifierKind" "FleetAssetIdentifierKind" NOT NULL,
  "identifierKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FleetAssetIdentity_pkey" PRIMARY KEY ("id")
);

-- Stop with a clear migration error if existing data already violates V14's
-- normalized cross-registry uniqueness rule. Resolve the listed duplicates,
-- then rerun prisma migrate deploy.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT "companyId", regexp_replace(upper(trim("registrationNumber")), '[^A-Z0-9]', '', 'g') AS k
      FROM "Vehicle" WHERE "deletedAt" IS NULL
      UNION ALL
      SELECT "companyId", regexp_replace(upper(trim("registrationNumber")), '[^A-Z0-9]', '', 'g') AS k
      FROM "Trailer" WHERE "deletedAt" IS NULL
    ) x
    WHERE k <> ''
    GROUP BY "companyId", k
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Fleet V14 migration blocked: duplicate normalized truck/trailer registration numbers exist. Resolve them before deploying V14.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT "companyId", regexp_replace(upper(trim("chassisNumber")), '[^A-Z0-9]', '', 'g') AS k
      FROM "Vehicle" WHERE "deletedAt" IS NULL AND "chassisNumber" IS NOT NULL AND trim("chassisNumber") <> ''
      UNION ALL
      SELECT "companyId", regexp_replace(upper(trim("chassisNumber")), '[^A-Z0-9]', '', 'g') AS k
      FROM "Trailer" WHERE "deletedAt" IS NULL AND "chassisNumber" IS NOT NULL AND trim("chassisNumber") <> ''
    ) x
    WHERE k <> ''
    GROUP BY "companyId", k
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Fleet V14 migration blocked: duplicate normalized chassis numbers exist across trucks/trailers. Resolve them before deploying V14.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "FleetAssetIdentity_companyId_identifierKind_identifierKey_key"
  ON "FleetAssetIdentity"("companyId", "identifierKind", "identifierKey");
CREATE UNIQUE INDEX IF NOT EXISTS "FleetAssetIdentity_assetType_assetId_identifierKind_key"
  ON "FleetAssetIdentity"("assetType", "assetId", "identifierKind");
CREATE INDEX IF NOT EXISTS "FleetAssetIdentity_companyId_assetType_idx"
  ON "FleetAssetIdentity"("companyId", "assetType");
CREATE INDEX IF NOT EXISTS "FleetAssetIdentity_assetId_idx"
  ON "FleetAssetIdentity"("assetId");

-- Backfill current non-deleted Fleet assets with one registration identity row
-- and an optional chassis identity row.
INSERT INTO "FleetAssetIdentity" (
  "id", "companyId", "assetType", "assetId", "identifierKind", "identifierKey", "createdAt", "updatedAt"
)
SELECT
  'fid_' || md5('VEHICLE:REGISTRATION:' || v."id"),
  v."companyId",
  'VEHICLE'::"FleetAssetIdentityType",
  v."id",
  'REGISTRATION'::"FleetAssetIdentifierKind",
  regexp_replace(upper(trim(v."registrationNumber")), '[^A-Z0-9]', '', 'g'),
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Vehicle" v
WHERE v."deletedAt" IS NULL
ON CONFLICT ("assetType", "assetId", "identifierKind") DO UPDATE SET
  "companyId" = EXCLUDED."companyId",
  "identifierKey" = EXCLUDED."identifierKey",
  "updatedAt" = CURRENT_TIMESTAMP;

INSERT INTO "FleetAssetIdentity" (
  "id", "companyId", "assetType", "assetId", "identifierKind", "identifierKey", "createdAt", "updatedAt"
)
SELECT
  'fid_' || md5('VEHICLE:CHASSIS:' || v."id"),
  v."companyId",
  'VEHICLE'::"FleetAssetIdentityType",
  v."id",
  'CHASSIS'::"FleetAssetIdentifierKind",
  regexp_replace(upper(trim(v."chassisNumber")), '[^A-Z0-9]', '', 'g'),
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Vehicle" v
WHERE v."deletedAt" IS NULL AND v."chassisNumber" IS NOT NULL AND trim(v."chassisNumber") <> ''
ON CONFLICT ("assetType", "assetId", "identifierKind") DO UPDATE SET
  "companyId" = EXCLUDED."companyId",
  "identifierKey" = EXCLUDED."identifierKey",
  "updatedAt" = CURRENT_TIMESTAMP;

INSERT INTO "FleetAssetIdentity" (
  "id", "companyId", "assetType", "assetId", "identifierKind", "identifierKey", "createdAt", "updatedAt"
)
SELECT
  'fid_' || md5('TRAILER:REGISTRATION:' || t."id"),
  t."companyId",
  'TRAILER'::"FleetAssetIdentityType",
  t."id",
  'REGISTRATION'::"FleetAssetIdentifierKind",
  regexp_replace(upper(trim(t."registrationNumber")), '[^A-Z0-9]', '', 'g'),
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Trailer" t
WHERE t."deletedAt" IS NULL
ON CONFLICT ("assetType", "assetId", "identifierKind") DO UPDATE SET
  "companyId" = EXCLUDED."companyId",
  "identifierKey" = EXCLUDED."identifierKey",
  "updatedAt" = CURRENT_TIMESTAMP;

INSERT INTO "FleetAssetIdentity" (
  "id", "companyId", "assetType", "assetId", "identifierKind", "identifierKey", "createdAt", "updatedAt"
)
SELECT
  'fid_' || md5('TRAILER:CHASSIS:' || t."id"),
  t."companyId",
  'TRAILER'::"FleetAssetIdentityType",
  t."id",
  'CHASSIS'::"FleetAssetIdentifierKind",
  regexp_replace(upper(trim(t."chassisNumber")), '[^A-Z0-9]', '', 'g'),
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Trailer" t
WHERE t."deletedAt" IS NULL AND t."chassisNumber" IS NOT NULL AND trim(t."chassisNumber") <> ''
ON CONFLICT ("assetType", "assetId", "identifierKind") DO UPDATE SET
  "companyId" = EXCLUDED."companyId",
  "identifierKey" = EXCLUDED."identifierKey",
  "updatedAt" = CURRENT_TIMESTAMP;

-- V13 temporarily changed Vehicle/Driver permanent coordinator fields when a
-- handover was accepted. V14 keeps permanent ownership unchanged and represents
-- temporary cover only through FleetHandoverVehicle. Repair any active V13 rows.
UPDATE "Vehicle" v
SET "assignedCoordinatorId" = hv."originalCoordinatorId",
    "updatedAt" = CURRENT_TIMESTAMP
FROM "FleetHandoverVehicle" hv
JOIN "FleetHandoverInvite" hi ON hi."id" = hv."inviteId"
JOIN "FleetCoordinatorHandover" h ON h."id" = hi."handoverId"
WHERE hv."vehicleId" = v."id"
  AND hv."status" = 'TEMPORARILY_ASSIGNED'
  AND hi."status" = 'ACCEPTED'
  AND h."status" IN ('INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE');

UPDATE "DriverProfile" d
SET "assignedCoordinatorId" = v."assignedCoordinatorId",
    "updatedAt" = CURRENT_TIMESTAMP
FROM "Vehicle" v
WHERE v."assignedDriverId" = d."id"
  AND v."deletedAt" IS NULL;
