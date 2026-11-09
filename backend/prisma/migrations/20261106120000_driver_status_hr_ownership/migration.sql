-- CreateEnum
CREATE TYPE "DriverStatusSource" AS ENUM ('FLEET', 'HR');

-- AlterTable
ALTER TABLE "DriverStatusHistory" ADD COLUMN     "hrEventId" TEXT,
ADD COLUMN     "hrLocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "source" "DriverStatusSource" NOT NULL DEFAULT 'FLEET';

-- CreateIndex
CREATE INDEX "DriverStatusHistory_driverId_resolvedAt_hrLocked_idx" ON "DriverStatusHistory"("driverId", "resolvedAt", "hrLocked");

-- CreateIndex
CREATE UNIQUE INDEX "DriverStatusHistory_companyId_hrEventId_key" ON "DriverStatusHistory"("companyId", "hrEventId");

