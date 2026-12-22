-- CreateTable
CREATE TABLE "OfficeTask" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "dueDate" TIMESTAMP(3),
    "assigneeId" TEXT NOT NULL,
    "assignedById" TEXT NOT NULL,
    "batchId" TEXT,
    "sourceModule" TEXT,
    "sourceId" TEXT,
    "attachments" JSONB,
    "completedAt" TIMESTAMP(3),
    "completedNote" TEXT,
    "dueReminderAt" TIMESTAMP(3),
    "overdueNotifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeTaskComment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'COMMENT',
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfficeTaskComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeAvailability" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "allowExternal" BOOLEAN NOT NULL DEFAULT true,
    "publicCode" TEXT NOT NULL,
    "slotMinutes" INTEGER NOT NULL DEFAULT 30,
    "bufferMinutes" INTEGER NOT NULL DEFAULT 0,
    "minNoticeHours" INTEGER NOT NULL DEFAULT 2,
    "maxDaysAhead" INTEGER NOT NULL DEFAULT 30,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Dar_es_Salaam',
    "weekly" JSONB NOT NULL,
    "blocked" JSONB,
    "location" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeAvailability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeAppointment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "external" BOOLEAN NOT NULL DEFAULT false,
    "requesterId" TEXT,
    "visitorName" TEXT,
    "visitorOrg" TEXT,
    "visitorEmail" TEXT,
    "visitorPhone" TEXT,
    "subject" TEXT NOT NULL,
    "purpose" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'IN_PERSON',
    "location" TEXT,
    "meetingLink" TEXT,
    "start" TIMESTAMP(3) NOT NULL,
    "end" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "proposedStart" TIMESTAMP(3),
    "proposedEnd" TIMESTAMP(3),
    "responseNote" TEXT,
    "respondedAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "manageTokenHash" TEXT,
    "reminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeAppointment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OfficeTask_number_key" ON "OfficeTask"("number");

-- CreateIndex
CREATE INDEX "OfficeTask_companyId_status_idx" ON "OfficeTask"("companyId", "status");

-- CreateIndex
CREATE INDEX "OfficeTask_assigneeId_status_idx" ON "OfficeTask"("assigneeId", "status");

-- CreateIndex
CREATE INDEX "OfficeTask_assignedById_status_idx" ON "OfficeTask"("assignedById", "status");

-- CreateIndex
CREATE INDEX "OfficeTask_batchId_idx" ON "OfficeTask"("batchId");

-- CreateIndex
CREATE INDEX "OfficeTask_dueDate_idx" ON "OfficeTask"("dueDate");

-- CreateIndex
CREATE INDEX "OfficeTaskComment_taskId_createdAt_idx" ON "OfficeTaskComment"("taskId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeAvailability_userId_key" ON "OfficeAvailability"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeAvailability_publicCode_key" ON "OfficeAvailability"("publicCode");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeAppointment_number_key" ON "OfficeAppointment"("number");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeAppointment_manageTokenHash_key" ON "OfficeAppointment"("manageTokenHash");

-- CreateIndex
CREATE INDEX "OfficeAppointment_hostId_start_idx" ON "OfficeAppointment"("hostId", "start");

-- CreateIndex
CREATE INDEX "OfficeAppointment_requesterId_start_idx" ON "OfficeAppointment"("requesterId", "start");

-- CreateIndex
CREATE INDEX "OfficeAppointment_companyId_start_idx" ON "OfficeAppointment"("companyId", "start");

-- CreateIndex
CREATE INDEX "OfficeAppointment_status_start_idx" ON "OfficeAppointment"("status", "start");

-- AddForeignKey
ALTER TABLE "OfficeTaskComment" ADD CONSTRAINT "OfficeTaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "OfficeTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

