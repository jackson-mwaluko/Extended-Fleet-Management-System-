-- Fleet V8: registration number is the primary business identifier.
-- Remove legacy fleet codes and truck category, and record the named owner.
ALTER TABLE "Vehicle" ADD COLUMN "ownerName" TEXT;
ALTER TABLE "Trailer" ADD COLUMN "ownerName" TEXT;

DROP INDEX IF EXISTS "Vehicle_companyId_fleetNumber_key";
DROP INDEX IF EXISTS "Trailer_companyId_fleetNumber_key";

ALTER TABLE "Vehicle" DROP COLUMN "fleetNumber", DROP COLUMN "category";
ALTER TABLE "Trailer" DROP COLUMN "fleetNumber";

-- The existing company + registration unique indexes remain in place.
