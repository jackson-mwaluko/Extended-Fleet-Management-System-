-- Document Centre phase 1: signatures, company stamps and their permissions, signing requests, steps, placements and the audit trail.
-- CreateTable
CREATE TABLE IF NOT EXISTS "UserSignature" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "imageKey" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "replacedAt" TIMESTAMP(3),

    CONSTRAINT "UserSignature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CompanyStamp" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "departmentId" TEXT,
    "description" TEXT,
    "imageKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyStamp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StampPermission" (
    "id" TEXT NOT NULL,
    "stampId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "StampPermission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SignDocument" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'OTHER',
    "description" TEXT,
    "instructions" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "deadline" TIMESTAMP(3),
    "mode" TEXT NOT NULL DEFAULT 'SEQUENTIAL',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "requesterId" TEXT NOT NULL,
    "originalKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "originalHash" TEXT NOT NULL,
    "workingKey" TEXT NOT NULL,
    "pageSizes" JSONB NOT NULL,
    "attachments" JSONB,
    "finalKey" TEXT,
    "finalHash" TEXT,
    "verifyCode" TEXT,
    "sourceModule" TEXT,
    "sourceId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "lastReminderAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SignStep" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "signerId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "stampId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "signatureId" TEXT,
    "usedStampId" TEXT,
    "designation" TEXT,
    "comment" TEXT,
    "actedAt" TIMESTAMP(3),

    CONSTRAINT "SignStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SignPlacement" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "width" DOUBLE PRECISION NOT NULL,
    "height" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "SignPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SignEvent" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "prevHash" TEXT,
    "hash" TEXT NOT NULL,

    CONSTRAINT "SignEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "UserSignature_userId_isActive_idx" ON "UserSignature"("userId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "UserSignature_userId_version_key" ON "UserSignature"("userId", "version");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CompanyStamp_companyId_isActive_idx" ON "CompanyStamp"("companyId", "isActive");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StampPermission_stampId_revokedAt_idx" ON "StampPermission"("stampId", "revokedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StampPermission_companyId_subjectType_subjectId_idx" ON "StampPermission"("companyId", "subjectType", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SignDocument_number_key" ON "SignDocument"("number");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SignDocument_verifyCode_key" ON "SignDocument"("verifyCode");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SignDocument_companyId_status_idx" ON "SignDocument"("companyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SignDocument_requesterId_status_idx" ON "SignDocument"("requesterId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SignStep_documentId_order_idx" ON "SignStep"("documentId", "order");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SignStep_signerId_status_idx" ON "SignStep"("signerId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SignPlacement_documentId_idx" ON "SignPlacement"("documentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SignEvent_documentId_at_idx" ON "SignEvent"("documentId", "at");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "StampPermission" ADD CONSTRAINT "StampPermission_stampId_fkey" FOREIGN KEY ("stampId") REFERENCES "CompanyStamp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "SignStep" ADD CONSTRAINT "SignStep_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "SignDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "SignPlacement" ADD CONSTRAINT "SignPlacement_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "SignDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "SignEvent" ADD CONSTRAINT "SignEvent_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "SignDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

