-- Document Centre phase 3: correspondence register, circulation, its record, retention rules; archive fields on signed documents.
-- AlterTable
ALTER TABLE "SignDocument" ADD COLUMN IF NOT EXISTS "disposalReason" TEXT,
ADD COLUMN IF NOT EXISTS "disposedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "disposedById" TEXT,
ADD COLUMN IF NOT EXISTS "legalHold" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE IF NOT EXISTS "Correspondence" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'LETTER',
    "partyName" TEXT,
    "partyAddress" TEXT,
    "partyReference" TEXT,
    "letterDate" TIMESTAMP(3),
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "channel" TEXT,
    "summary" TEXT,
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "departmentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "replyNeeded" BOOLEAN NOT NULL DEFAULT false,
    "dueDate" TIMESTAMP(3),
    "ownerId" TEXT,
    "files" JSONB,
    "signDocumentId" TEXT,
    "inReplyToId" TEXT,
    "legalHold" BOOLEAN NOT NULL DEFAULT false,
    "closedAt" TIMESTAMP(3),
    "disposedAt" TIMESTAMP(3),
    "disposedById" TEXT,
    "disposalReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Correspondence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CorrespondenceRoute" (
    "id" TEXT NOT NULL,
    "correspondenceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "instructions" TEXT,
    "dueDate" TIMESTAMP(3),
    "sentById" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "note" TEXT,

    CONSTRAINT "CorrespondenceRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CorrespondenceEvent" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "prevHash" TEXT,
    "hash" TEXT NOT NULL,

    CONSTRAINT "CorrespondenceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RetentionRule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "kind" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT '*',
    "years" INTEGER NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RetentionRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Correspondence_number_key" ON "Correspondence"("number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Correspondence_companyId_direction_status_idx" ON "Correspondence"("companyId", "direction", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Correspondence_ownerId_status_idx" ON "Correspondence"("ownerId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CorrespondenceRoute_userId_completedAt_idx" ON "CorrespondenceRoute"("userId", "completedAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CorrespondenceRoute_correspondenceId_userId_purpose_key" ON "CorrespondenceRoute"("correspondenceId", "userId", "purpose");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CorrespondenceEvent_documentId_at_idx" ON "CorrespondenceEvent"("documentId", "at");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "RetentionRule_companyId_kind_category_key" ON "RetentionRule"("companyId", "kind", "category");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "CorrespondenceRoute" ADD CONSTRAINT "CorrespondenceRoute_correspondenceId_fkey" FOREIGN KEY ("correspondenceId") REFERENCES "Correspondence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "CorrespondenceEvent" ADD CONSTRAINT "CorrespondenceEvent_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Correspondence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

