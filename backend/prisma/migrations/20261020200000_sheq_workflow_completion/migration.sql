CREATE TABLE "ControlledDocumentRevision" (
  "id" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "fileKey" TEXT,
  "changeSummary" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "submittedById" TEXT,
  "approvedById" TEXT,
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ControlledDocumentRevision_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ControlledDocumentAcknowledgement" (
  "id" TEXT NOT NULL,
  "revisionId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ControlledDocumentAcknowledgement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ControlledDocumentRevision_documentId_version_key" ON "ControlledDocumentRevision"("documentId", "version");
CREATE INDEX "ControlledDocumentRevision_documentId_status_idx" ON "ControlledDocumentRevision"("documentId", "status");
CREATE UNIQUE INDEX "ControlledDocumentAcknowledgement_revisionId_userId_key" ON "ControlledDocumentAcknowledgement"("revisionId", "userId");
CREATE INDEX "ControlledDocumentAcknowledgement_userId_acknowledgedAt_idx" ON "ControlledDocumentAcknowledgement"("userId", "acknowledgedAt");

ALTER TABLE "ControlledDocumentRevision" ADD CONSTRAINT "ControlledDocumentRevision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ControlledDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ControlledDocumentAcknowledgement" ADD CONSTRAINT "ControlledDocumentAcknowledgement_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "ControlledDocumentRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve existing controlled documents in the revision history.
INSERT INTO "ControlledDocumentRevision" (
  "id", "documentId", "version", "fileKey", "changeSummary", "status", "submittedById", "approvedById", "createdAt"
)
SELECT
  'legacy-' || d."id",
  d."id",
  GREATEST(d."version", 1),
  d."fileKey",
  'Revision history initialized from the existing controlled document record',
  d."status"::text,
  d."createdById",
  CASE WHEN d."status" = 'ACTIVE' THEN d."approverId" ELSE NULL END,
  d."createdAt"
FROM "ControlledDocument" d
ON CONFLICT ("documentId", "version") DO NOTHING;
