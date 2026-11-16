-- Truck digital twin, part two.
--
-- "VehicleTwinModel" says which 3D model a truck is drawn with when it is not
-- the default one (the app falls back to the default for any truck without a
-- row). "SafetyChecklistItem"."componentCodes" names the truck parts a
-- checklist question checks, so a failed post-trip answer shows on them;
-- empty means the standard mapping for the question's code.
--
-- One new table and one defaulted column; nothing existing changes meaning.

CREATE TABLE IF NOT EXISTS "VehicleTwinModel" (
  "vehicleId"   TEXT NOT NULL,
  "companyId"   TEXT NOT NULL,
  "modelKey"    TEXT NOT NULL,
  "updatedById" TEXT,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleTwinModel_pkey" PRIMARY KEY ("vehicleId")
);
CREATE INDEX IF NOT EXISTS "VehicleTwinModel_companyId_modelKey_idx" ON "VehicleTwinModel"("companyId", "modelKey");

ALTER TABLE "SafetyChecklistItem"
  ADD COLUMN IF NOT EXISTS "componentCodes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
