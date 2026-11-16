-- Trip milestones: the loading and offloading dates, and a leg for the wait between loaded and the start of the journey.
--
-- LOADING now ends when the truck is loaded (Trip.loadedAt) instead of at departure,
-- and DEPARTURE measures loaded -> start of journey. Trips recorded before this
-- column existed have no loadedAt; their LOADING leg still ends at departure.
ALTER TYPE "TripStageKind" ADD VALUE IF NOT EXISTS 'DEPARTURE' AFTER 'LOADING';

ALTER TABLE "Trip" ADD COLUMN "loadedAt" TIMESTAMP(3);
ALTER TABLE "Trip" ADD COLUMN "offloadedAt" TIMESTAMP(3);

-- Cargo shipments already record when loading happened; carry it onto the trip.
UPDATE "Trip" t
SET "loadedAt" = lr."loadedAt"
FROM "LoadingRecord" lr
WHERE lr."tripId" = t.id AND lr."loadedAt" IS NOT NULL AND t."loadedAt" IS NULL;

-- Offloading: the trip had only an arrival date, which is the arrival at site, not the end of offloading.
UPDATE "Trip" t
SET "offloadedAt" = COALESCE(o."offloadedDate", o."offloadEnd")
FROM "OffloadingRecord" o
WHERE o."tripId" = t.id AND COALESCE(o."offloadedDate", o."offloadEnd") IS NOT NULL AND t."offloadedAt" IS NULL;
