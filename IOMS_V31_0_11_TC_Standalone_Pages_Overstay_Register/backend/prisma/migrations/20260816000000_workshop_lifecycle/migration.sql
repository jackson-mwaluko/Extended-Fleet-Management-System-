-- Workshop Phase 2: controlled job-card lifecycle (§24/§38). Additive columns.
ALTER TABLE "WorkshopJob" ADD COLUMN "safetyCritical" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "WorkshopJob" ADD COLUMN "testPassed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "WorkshopJob" ADD COLUMN "completedById" TEXT;
