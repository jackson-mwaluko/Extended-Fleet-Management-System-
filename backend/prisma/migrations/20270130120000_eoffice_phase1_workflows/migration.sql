-- AlterTable
ALTER TABLE "Correspondence" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "archivedById" TEXT,
ADD COLUMN     "classification" TEXT NOT NULL DEFAULT 'INTERNAL',
ADD COLUMN     "dispatchMethod" TEXT,
ADD COLUMN     "dispatchReference" TEXT,
ADD COLUMN     "dispatchedAt" TIMESTAMP(3),
ADD COLUMN     "dispatchedById" TEXT,
ADD COLUMN     "escalatedAt" TIMESTAMP(3),
ADD COLUMN     "instructions" TEXT,
ADD COLUMN     "priority" TEXT NOT NULL DEFAULT 'NORMAL',
ADD COLUMN     "responseStartedAt" TIMESTAMP(3),
ADD COLUMN     "stage" TEXT NOT NULL DEFAULT 'REGISTERED';

-- CreateTable
CREATE TABLE "OfficeNotice" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'MEMO',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" JSONB NOT NULL,
    "requiresAck" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "authorId" TEXT NOT NULL,
    "approverId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "publishAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "files" JSONB,
    "signDocumentId" TEXT,
    "lastReminderAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeNoticeRecipient" (
    "id" TEXT NOT NULL,
    "noticeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "reminders" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "OfficeNoticeRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeMeeting" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "seriesId" TEXT,
    "title" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "chairId" TEXT,
    "secretaryId" TEXT,
    "start" TIMESTAMP(3) NOT NULL,
    "end" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "onlineLink" TEXT,
    "agenda" JSONB NOT NULL,
    "files" JSONB,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "cancelReason" TEXT,
    "guests" JSONB,
    "minutes" JSONB,
    "minutesStatus" TEXT NOT NULL DEFAULT 'NONE',
    "minutesSubmittedAt" TIMESTAMP(3),
    "minutesApprovedAt" TIMESTAMP(3),
    "minutesApprovedById" TEXT,
    "minutesComposedId" TEXT,
    "reminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeMeeting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeMeetingParticipant" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "response" TEXT NOT NULL DEFAULT 'PENDING',
    "attendance" TEXT,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "OfficeMeetingParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeServiceCategory" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "department" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "responseHours" INTEGER NOT NULL DEFAULT 8,
    "resolutionHours" INTEGER NOT NULL DEFAULT 72,
    "approvalRequired" BOOLEAN NOT NULL DEFAULT false,
    "handlerRoles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "routeTo" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeServiceCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeServiceRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "assigneeId" TEXT,
    "approverId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "attachments" JSONB,
    "responseDueAt" TIMESTAMP(3) NOT NULL,
    "resolutionDueAt" TIMESTAMP(3) NOT NULL,
    "firstResponseAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "resolution" TEXT,
    "responseBreachedAt" TIMESTAMP(3),
    "escalatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeServiceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeServiceComment" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'COMMENT',
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfficeServiceComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OfficeNotice_number_key" ON "OfficeNotice"("number");

-- CreateIndex
CREATE INDEX "OfficeNotice_companyId_status_publishedAt_idx" ON "OfficeNotice"("companyId", "status", "publishedAt");

-- CreateIndex
CREATE INDEX "OfficeNotice_authorId_status_idx" ON "OfficeNotice"("authorId", "status");

-- CreateIndex
CREATE INDEX "OfficeNotice_approverId_status_idx" ON "OfficeNotice"("approverId", "status");

-- CreateIndex
CREATE INDEX "OfficeNoticeRecipient_userId_acknowledgedAt_idx" ON "OfficeNoticeRecipient"("userId", "acknowledgedAt");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeNoticeRecipient_noticeId_userId_key" ON "OfficeNoticeRecipient"("noticeId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeMeeting_number_key" ON "OfficeMeeting"("number");

-- CreateIndex
CREATE INDEX "OfficeMeeting_companyId_start_idx" ON "OfficeMeeting"("companyId", "start");

-- CreateIndex
CREATE INDEX "OfficeMeeting_organizerId_start_idx" ON "OfficeMeeting"("organizerId", "start");

-- CreateIndex
CREATE INDEX "OfficeMeeting_seriesId_idx" ON "OfficeMeeting"("seriesId");

-- CreateIndex
CREATE INDEX "OfficeMeetingParticipant_userId_idx" ON "OfficeMeetingParticipant"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeMeetingParticipant_meetingId_userId_key" ON "OfficeMeetingParticipant"("meetingId", "userId");

-- CreateIndex
CREATE INDEX "OfficeServiceCategory_department_active_idx" ON "OfficeServiceCategory"("department", "active");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeServiceCategory_companyId_code_key" ON "OfficeServiceCategory"("companyId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeServiceRequest_number_key" ON "OfficeServiceRequest"("number");

-- CreateIndex
CREATE INDEX "OfficeServiceRequest_companyId_department_status_idx" ON "OfficeServiceRequest"("companyId", "department", "status");

-- CreateIndex
CREATE INDEX "OfficeServiceRequest_requesterId_status_idx" ON "OfficeServiceRequest"("requesterId", "status");

-- CreateIndex
CREATE INDEX "OfficeServiceRequest_assigneeId_status_idx" ON "OfficeServiceRequest"("assigneeId", "status");

-- CreateIndex
CREATE INDEX "OfficeServiceComment_requestId_createdAt_idx" ON "OfficeServiceComment"("requestId", "createdAt");

-- CreateIndex
CREATE INDEX "Correspondence_companyId_stage_idx" ON "Correspondence"("companyId", "stage");

-- AddForeignKey
ALTER TABLE "OfficeNoticeRecipient" ADD CONSTRAINT "OfficeNoticeRecipient_noticeId_fkey" FOREIGN KEY ("noticeId") REFERENCES "OfficeNotice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfficeMeetingParticipant" ADD CONSTRAINT "OfficeMeetingParticipant_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "OfficeMeeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfficeServiceComment" ADD CONSTRAINT "OfficeServiceComment_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "OfficeServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Existing items: classification from the confidential flag; an outgoing letter
-- registered before was registered as sent; the stage from where each item stands.
UPDATE "Correspondence" SET "classification" = 'CONFIDENTIAL' WHERE "confidential" = true;
UPDATE "Correspondence" SET "dispatchedAt" = "registeredAt" WHERE "direction" = 'OUTGOING' AND "dispatchedAt" IS NULL;
UPDATE "Correspondence" SET "stage" = CASE
  WHEN "status" = 'CLOSED' THEN 'CLOSED'
  WHEN "direction" = 'OUTGOING' THEN 'DISPATCHED'
  WHEN EXISTS (SELECT 1 FROM "Correspondence" r WHERE r."inReplyToId" = "Correspondence"."id") THEN 'DISPATCHED'
  WHEN "status" IN ('ACTIONED', 'IN_PROGRESS') AND "replyNeeded" THEN 'AWAITING_RESPONSE'
  WHEN "status" = 'ACTIONED' THEN 'ACTIONED'
  WHEN "status" = 'IN_PROGRESS' THEN 'UNDER_REVIEW'
  WHEN "ownerId" IS NOT NULL THEN 'ASSIGNED'
  ELSE 'REGISTERED' END;
