-- Incident reports SHEQ issues for a case (PDF / Word), and who they were shared with.
CREATE TABLE IF NOT EXISTS "SheqIncidentReport" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "nextSteps" TEXT,
    "additionalInfo" TEXT,
    "answers" JSONB,
    "photoIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sharedWithIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "generatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SheqIncidentReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SheqIncidentReport_number_key" ON "SheqIncidentReport"("number");
CREATE INDEX IF NOT EXISTS "SheqIncidentReport_reportId_idx" ON "SheqIncidentReport"("reportId");
CREATE INDEX IF NOT EXISTS "SheqIncidentReport_companyId_createdAt_idx" ON "SheqIncidentReport"("companyId", "createdAt");
