-- Compliance insurance/cost-responsibility review stage + Workshop job status
-- history audit trail.

-- ServiceReport: Compliance decision fields.
ALTER TABLE "ServiceReport" ADD COLUMN "complianceDecision" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN "complianceDecidedById" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN "complianceDecidedAt" TIMESTAMP(3);
ALTER TABLE "ServiceReport" ADD COLUMN "insurancePolicyRef" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN "insuranceClaimRef" TEXT;
ALTER TABLE "ServiceReport" ADD COLUMN "complianceNotes" TEXT;

-- WorkshopJob: cost responsibility copied in from the ServiceReport decision.
ALTER TABLE "WorkshopJob" ADD COLUMN "costResponsibility" TEXT;
ALTER TABLE "WorkshopJob" ADD COLUMN "insuranceClaimRef" TEXT;

-- WorkshopJobStatusHistory: mirrors ServiceReportStatusHistory.
CREATE TABLE "WorkshopJobStatusHistory" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "fromStatus" "WorkshopJobStatus",
    "toStatus" "WorkshopJobStatus" NOT NULL,
    "byUserId" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkshopJobStatusHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WorkshopJobStatusHistory_jobId_idx" ON "WorkshopJobStatusHistory"("jobId");

ALTER TABLE "WorkshopJobStatusHistory" ADD CONSTRAINT "WorkshopJobStatusHistory_jobId_fkey"
  FOREIGN KEY ("jobId") REFERENCES "WorkshopJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
