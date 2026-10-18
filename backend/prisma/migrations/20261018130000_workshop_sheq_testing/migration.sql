-- Workshop completion hands the truck to SHEQ for testing; SHEQ releases it or sends the same job card back.
ALTER TABLE "WorkshopJob" ADD COLUMN IF NOT EXISTS "sentToSheqAt" TIMESTAMP(3);
ALTER TABLE "WorkshopJob" ADD COLUMN IF NOT EXISTS "reworkCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "WorkshopJob" ADD COLUMN IF NOT EXISTS "sheqReturnReason" TEXT;
ALTER TABLE "WorkshopJob" ADD COLUMN IF NOT EXISTS "sheqReturnedAt" TIMESTAMP(3);
ALTER TABLE "WorkshopJob" ADD COLUMN IF NOT EXISTS "sheqReturnedById" TEXT;
