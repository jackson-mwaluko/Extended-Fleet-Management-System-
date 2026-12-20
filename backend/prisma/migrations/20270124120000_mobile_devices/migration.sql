-- Mobile app installs: which phones have the app, what they are, who uses them, when and where.
-- CreateTable
CREATE TABLE "MobileDevice" (
    "id" TEXT NOT NULL,
    "installId" TEXT NOT NULL,
    "platform" TEXT,
    "osVersion" TEXT,
    "manufacturer" TEXT,
    "model" TEXT,
    "appVersion" TEXT,
    "appBuild" TEXT,
    "pushEnabled" BOOLEAN NOT NULL DEFAULT false,
    "userId" TEXT,
    "lastIp" TEXT,
    "lastLatitude" DOUBLE PRECISION,
    "lastLongitude" DOUBLE PRECISION,
    "lastLocationAccuracy" DOUBLE PRECISION,
    "lastLocationAt" TIMESTAMP(3),
    "locationStatus" TEXT,
    "opens" INTEGER NOT NULL DEFAULT 0,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastOpenedAt" TIMESTAMP(3),

    CONSTRAINT "MobileDevice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MobileDevice_installId_key" ON "MobileDevice"("installId");

-- CreateIndex
CREATE INDEX "MobileDevice_userId_idx" ON "MobileDevice"("userId");

-- CreateIndex
CREATE INDEX "MobileDevice_lastSeenAt_idx" ON "MobileDevice"("lastSeenAt");

-- AddForeignKey
ALTER TABLE "MobileDevice" ADD CONSTRAINT "MobileDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

