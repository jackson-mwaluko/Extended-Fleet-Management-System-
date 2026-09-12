-- SHEQ ↔ Fleet/Workshop linking (§29–30).
ALTER TABLE "ServiceReport" ADD COLUMN "relatedIncidentType" TEXT;

CREATE TYPE "WorkshopLinkStatus" AS ENUM ('PENDING','LINKED','CLOSED');

CREATE TABLE "WorkshopLink" (
  "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "reportId" TEXT NOT NULL, "vehicleId" TEXT,
  "status" "WorkshopLinkStatus" NOT NULL DEFAULT 'PENDING', "jobCardRef" TEXT, "linkedById" TEXT, "linkedAt" TIMESTAMP(3),
  "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkshopLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkshopLink_reportId_key" ON "WorkshopLink"("reportId");
CREATE INDEX "WorkshopLink_companyId_status_idx" ON "WorkshopLink"("companyId","status");
