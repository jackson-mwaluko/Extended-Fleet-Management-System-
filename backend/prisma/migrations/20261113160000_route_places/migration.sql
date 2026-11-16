-- Routes are built from places: each route links its origin and destination Location.
-- Existing routes are linked afterwards by: node scripts/link-routes-to-places.mjs (dry run first).
ALTER TABLE "Route" ADD COLUMN "originLocationId" TEXT;
ALTER TABLE "Route" ADD COLUMN "destinationLocationId" TEXT;

ALTER TABLE "Route" ADD CONSTRAINT "Route_originLocationId_fkey" FOREIGN KEY ("originLocationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Route" ADD CONSTRAINT "Route_destinationLocationId_fkey" FOREIGN KEY ("destinationLocationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Route_originLocationId_destinationLocationId_idx" ON "Route"("originLocationId", "destinationLocationId");
