-- When the workshop expects a truck to be ready: the ETA on the dashboard and queue.
ALTER TABLE "WorkshopJob" ADD COLUMN "expectedReadyAt" TIMESTAMP(3);
