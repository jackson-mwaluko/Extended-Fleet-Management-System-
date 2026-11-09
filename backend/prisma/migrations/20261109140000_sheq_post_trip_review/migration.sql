ALTER TABLE "PostTripInspection"
  ADD COLUMN "reviewedById" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewNotes" TEXT;

-- The old workflow already released clean submitted checks to Fleet and sent
-- failed checks to Workshop. Preserve that history rather than re-queueing all
-- old submissions for a second review after deployment.
UPDATE "PostTripInspection" AS inspection
SET "status" = CASE
      WHEN EXISTS (
        SELECT 1
        FROM "PostTripInspectionItem" AS item
        JOIN "WorkshopJob" AS job ON job."id" = item."workshopJobId"
        WHERE item."inspectionId" = inspection."id"
          AND item."maintenanceRequired" = TRUE
          AND job."status" <> 'RELEASED'
      ) THEN 'REPAIR_REQUIRED'
      ELSE 'CLEARED'
    END,
    "reviewedAt" = COALESCE(inspection."submittedAt", inspection."updatedAt"),
    "reviewNotes" = 'Legacy submission retained from before SHEQ post-trip review workflow.'
WHERE inspection."status" = 'SUBMITTED';
