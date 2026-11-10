-- Per-stage time frames for a route.
--
-- A route carried ONE overstay number for the whole journey, which cannot say
-- WHERE a truck lost its days. Operations talk in legs — Dar to the border,
-- the crossing, the run to the offloading site, the offloading itself — so
-- each leg now gets its own allowance and a delay is attributed to the leg
-- that caused it.
--
-- Every leg maps onto a timestamp the Trip already records, so measuring them
-- needs no new data entry from drivers or coordinators.
--
-- Route.overstayDays is deliberately left in place. It remains the backstop
-- for the whole journey and for routes nobody has broken into stages yet.

CREATE TYPE "TripStageKind" AS ENUM (
  'LOADING',
  'TO_BORDER',
  'BORDER',
  'TO_OFFLOADING',
  'OFFLOADING',
  'RETURN'
);

CREATE TABLE "RouteStageTarget" (
  "id"          TEXT NOT NULL,
  "companyId"   TEXT NOT NULL,
  "routeId"     TEXT NOT NULL,
  "stage"       "TripStageKind" NOT NULL,
  "targetDays"  DECIMAL(6,2) NOT NULL,
  "warnDays"    DECIMAL(6,2),
  "notes"       TEXT,
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL,

  CONSTRAINT "RouteStageTarget_pkey" PRIMARY KEY ("id")
);

-- One target per leg per route; configuring a leg twice is always a mistake.
CREATE UNIQUE INDEX "RouteStageTarget_routeId_stage_key"
    ON "RouteStageTarget"("routeId", "stage");

CREATE INDEX "RouteStageTarget_companyId_routeId_idx"
    ON "RouteStageTarget"("companyId", "routeId");

-- Deleting a route takes its stage configuration with it; a target has no
-- meaning without the route it describes.
ALTER TABLE "RouteStageTarget"
  ADD CONSTRAINT "RouteStageTarget_routeId_fkey"
  FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE CASCADE ON UPDATE CASCADE;
