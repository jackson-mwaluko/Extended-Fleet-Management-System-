-- Enforce the same single-open-trip rule at the database boundary.
-- Prisma schema syntax does not currently express partial unique indexes.
CREATE UNIQUE INDEX IF NOT EXISTS "Trip_one_open_per_vehicle_key"
  ON "Trip" ("vehicleId")
  WHERE "vehicleId" IS NOT NULL
    AND "deletedAt" IS NULL
    AND "status" NOT IN ('COMPLETED'::"TripStatus", 'CLOSED'::"TripStatus", 'CANCELLED'::"TripStatus");
