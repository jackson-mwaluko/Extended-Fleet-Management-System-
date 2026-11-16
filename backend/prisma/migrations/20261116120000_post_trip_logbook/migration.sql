-- The post-trip checklist feeds the vehicle logbook.
-- SHEQ can ask for readings (odometer, fuel, oil) as well as 1-5 ratings;
-- each submitted checklist writes the trip's logbook entries.

-- A logbook entry for a trip's distance (odometer at start and end).
ALTER TYPE "LogbookEntryType" ADD VALUE IF NOT EXISTS 'TRIP';

-- What a checklist question asks for: a 1-5 rating, or a number.
ALTER TABLE "SafetyChecklistItem" ADD COLUMN "answerType" TEXT NOT NULL DEFAULT 'RATING';

-- An answer is a rating or a number; a reading has no rating.
ALTER TABLE "PostTripInspectionItem" ALTER COLUMN "rating" DROP NOT NULL;
ALTER TABLE "PostTripInspectionItem" ADD COLUMN "answerType" TEXT NOT NULL DEFAULT 'RATING';
ALTER TABLE "PostTripInspectionItem" ADD COLUMN "value" DECIMAL(14,2);

-- Where a logbook entry came from, and the checklist that wrote it.
ALTER TABLE "VehicleLogbookEntry" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "VehicleLogbookEntry" ADD COLUMN "postTripInspectionId" TEXT;
CREATE INDEX "VehicleLogbookEntry_postTripInspectionId_idx" ON "VehicleLogbookEntry"("postTripInspectionId");
