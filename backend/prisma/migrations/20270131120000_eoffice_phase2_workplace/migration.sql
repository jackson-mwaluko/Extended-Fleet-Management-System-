-- AlterTable
ALTER TABLE "ComposedDocument" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "images" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "lastSnapshotAt" TIMESTAMP(3),
ADD COLUMN     "margin" TEXT NOT NULL DEFAULT 'NORMAL',
ADD COLUMN     "previousId" TEXT,
ADD COLUMN     "reviewRound" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "submittedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SignDelegation" ADD COLUMN     "closedNoticeAt" TIMESTAMP(3),
ADD COLUMN     "excludeConfidential" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "leaveRequestId" TEXT,
ADD COLUMN     "limits" TEXT,
ADD COLUMN     "scopes" TEXT[] DEFAULT ARRAY['SIGNING']::TEXT[];

-- CreateTable
CREATE TABLE "ComposedReview" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "actedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComposedReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComposedComment" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "blockIndex" INTEGER,
    "quote" TEXT,
    "body" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComposedComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComposedSnapshot" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "blocks" JSONB NOT NULL,
    "fields" JSONB NOT NULL,
    "values" JSONB NOT NULL,
    "reason" TEXT NOT NULL DEFAULT 'AUTO',
    "savedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComposedSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeResource" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "location" TEXT,
    "capacity" INTEGER,
    "facilities" JSONB NOT NULL DEFAULT '[]',
    "description" TEXT,
    "adminId" TEXT,
    "needsApproval" BOOLEAN NOT NULL DEFAULT false,
    "openFrom" TEXT NOT NULL DEFAULT '07:00',
    "openTo" TEXT NOT NULL DEFAULT '19:00',
    "openDays" JSONB NOT NULL DEFAULT '[1,2,3,4,5]',
    "maxHours" INTEGER NOT NULL DEFAULT 8,
    "vehicleId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeResource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeResourceBlackout" (
    "id" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfficeResourceBlackout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeReservation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "notes" TEXT,
    "attendees" INTEGER,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "seriesId" TEXT,
    "meetingId" TEXT,
    "decidedById" TEXT,
    "decidedForId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "reminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeDocument" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "departmentIds" JSONB NOT NULL DEFAULT '[]',
    "tags" JSONB NOT NULL DEFAULT '[]',
    "relatedIds" JSONB NOT NULL DEFAULT '[]',
    "ownerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "publishedVersion" INTEGER,
    "ackVersion" INTEGER,
    "requiresAck" BOOLEAN NOT NULL DEFAULT false,
    "effectiveDate" TIMESTAMP(3),
    "reviewDate" TIMESTAMP(3),
    "expiryDate" TIMESTAMP(3),
    "reviewNoticeAt" TIMESTAMP(3),
    "expiryNoticeAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeVersion" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "files" JSONB NOT NULL DEFAULT '[]',
    "changeNote" TEXT,
    "significant" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "approverId" TEXT,
    "decidedById" TEXT,
    "decidedForId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeAcknowledgement" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remindedAt" TIMESTAMP(3),

    CONSTRAINT "KnowledgeAcknowledgement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeVisitor" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "organization" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "idNumber" TEXT,
    "hostId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "appointmentId" TEXT,
    "expectedAt" TIMESTAMP(3) NOT NULL,
    "arrivedAt" TIMESTAMP(3),
    "checkedInAt" TIMESTAMP(3),
    "checkedOutAt" TIMESTAMP(3),
    "passNumber" TEXT,
    "status" TEXT NOT NULL DEFAULT 'EXPECTED',
    "notes" TEXT,
    "registeredById" TEXT NOT NULL,
    "checkedInById" TEXT,
    "checkedOutById" TEXT,
    "anonymizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeVisitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeVisitorSetting" (
    "companyId" TEXT NOT NULL,
    "retentionDays" INTEGER NOT NULL DEFAULT 90,
    "receptionIds" JSONB NOT NULL DEFAULT '[]',
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeVisitorSetting_pkey" PRIMARY KEY ("companyId")
);

-- CreateIndex
CREATE INDEX "ComposedReview_reviewerId_status_idx" ON "ComposedReview"("reviewerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ComposedReview_documentId_round_reviewerId_key" ON "ComposedReview"("documentId", "round", "reviewerId");

-- CreateIndex
CREATE INDEX "ComposedComment_documentId_createdAt_idx" ON "ComposedComment"("documentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ComposedSnapshot_documentId_number_key" ON "ComposedSnapshot"("documentId", "number");

-- CreateIndex
CREATE INDEX "OfficeResource_companyId_kind_active_idx" ON "OfficeResource"("companyId", "kind", "active");

-- CreateIndex
CREATE INDEX "OfficeResourceBlackout_resourceId_startsAt_idx" ON "OfficeResourceBlackout"("resourceId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeReservation_number_key" ON "OfficeReservation"("number");

-- CreateIndex
CREATE INDEX "OfficeReservation_resourceId_startsAt_idx" ON "OfficeReservation"("resourceId", "startsAt");

-- CreateIndex
CREATE INDEX "OfficeReservation_userId_startsAt_idx" ON "OfficeReservation"("userId", "startsAt");

-- CreateIndex
CREATE INDEX "OfficeReservation_companyId_status_startsAt_idx" ON "OfficeReservation"("companyId", "status", "startsAt");

-- CreateIndex
CREATE INDEX "OfficeReservation_seriesId_idx" ON "OfficeReservation"("seriesId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeDocument_number_key" ON "KnowledgeDocument"("number");

-- CreateIndex
CREATE INDEX "KnowledgeDocument_companyId_category_status_idx" ON "KnowledgeDocument"("companyId", "category", "status");

-- CreateIndex
CREATE INDEX "KnowledgeVersion_approverId_status_idx" ON "KnowledgeVersion"("approverId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeVersion_documentId_version_key" ON "KnowledgeVersion"("documentId", "version");

-- CreateIndex
CREATE INDEX "KnowledgeAcknowledgement_userId_idx" ON "KnowledgeAcknowledgement"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeAcknowledgement_documentId_version_userId_key" ON "KnowledgeAcknowledgement"("documentId", "version", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeVisitor_number_key" ON "OfficeVisitor"("number");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeVisitor_appointmentId_key" ON "OfficeVisitor"("appointmentId");

-- CreateIndex
CREATE INDEX "OfficeVisitor_companyId_expectedAt_idx" ON "OfficeVisitor"("companyId", "expectedAt");

-- CreateIndex
CREATE INDEX "OfficeVisitor_hostId_expectedAt_idx" ON "OfficeVisitor"("hostId", "expectedAt");

-- CreateIndex
CREATE INDEX "OfficeVisitor_status_expectedAt_idx" ON "OfficeVisitor"("status", "expectedAt");

-- CreateIndex
CREATE INDEX "ComposedDocument_previousId_idx" ON "ComposedDocument"("previousId");

-- AddForeignKey
ALTER TABLE "ComposedReview" ADD CONSTRAINT "ComposedReview_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ComposedDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComposedComment" ADD CONSTRAINT "ComposedComment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ComposedDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComposedSnapshot" ADD CONSTRAINT "ComposedSnapshot_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ComposedDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfficeResourceBlackout" ADD CONSTRAINT "OfficeResourceBlackout_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "OfficeResource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfficeReservation" ADD CONSTRAINT "OfficeReservation_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "OfficeResource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeVersion" ADD CONSTRAINT "KnowledgeVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeAcknowledgement" ADD CONSTRAINT "KnowledgeAcknowledgement_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

