-- One driver, one profile.
--
-- On 10 Nov 2026 an OPS import's progress stream dropped, the operator
-- uploaded the same sheet again, and the first run was still writing. Each run
-- matches against a snapshot of the drivers taken when it started, so the
-- second run could not see the first run's rows and created a second profile
-- for every driver: 566 people became 1,089 records.
--
-- The application now refuses a concurrent import (importLock.service.js) and
-- re-checks the live table before creating (driverDuplicate.service.js). This
-- index is the layer underneath both, which no code path can bypass.
--
-- Postgres lets NULLs repeat in a unique index, so the 131 drivers with no
-- licence on file are unaffected, and a retired half of a merge releases its
-- licence to NULL on the way out (see scripts/dedupe-driver-profiles.mjs).
--
-- ORDER MATTERS: run scripts/dedupe-driver-profiles.mjs --commit BEFORE this
-- migration. If live duplicates remain, the CREATE UNIQUE INDEX below fails
-- and the migration stops — which is the correct outcome, not a bug.

-- Retired profiles do not own an identifier any more; the live keeper does.
UPDATE "DriverProfile"
   SET "licenceNumber" = NULL
 WHERE "deletedAt" IS NOT NULL
   AND "licenceNumber" IS NOT NULL;

-- An empty string is not a licence number, and unlike NULL it would collide.
UPDATE "DriverProfile"
   SET "licenceNumber" = NULL
 WHERE "licenceNumber" IS NOT NULL
   AND btrim("licenceNumber") = '';

CREATE UNIQUE INDEX "DriverProfile_companyId_licenceNumber_key"
    ON "DriverProfile"("companyId", "licenceNumber");
