-- Migration: add_leave_module
-- Adds the multi-tenant Leave Management module (Module 16).

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'LEAVE';

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINAL_APPROVAL', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED', 'RECALLED', 'COMPLETED');
CREATE TYPE "AccrualFrequency" AS ENUM ('NONE', 'MONTHLY', 'ANNUAL');
CREATE TYPE "LeaveDayPeriod" AS ENUM ('FULL_DAY', 'FIRST_HALF', 'SECOND_HALF');
CREATE TYPE "LeaveApprovalStage" AS ENUM ('MANAGER', 'HR', 'FINAL_APPROVAL');
CREATE TYPE "LeaveApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'SKIPPED', 'DELEGATED', 'ESCALATED');
CREATE TYPE "LeaveAccrualSource" AS ENUM ('OPENING', 'SCHEDULED', 'MANUAL', 'CARRY_FORWARD');
CREATE TYPE "LeaveAdjustmentType" AS ENUM ('CREDIT', 'DEBIT');
CREATE TYPE "HolidayType" AS ENUM ('PUBLIC', 'COMPANY', 'REGIONAL');

-- CreateTable
CREATE TABLE "LeaveType" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "colorHex" TEXT,
    "isPaid" BOOLEAN NOT NULL DEFAULT true,
    "companyId" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "LeaveType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeavePolicy" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "companyId" TEXT,
    "leaveTypeId" TEXT NOT NULL,
    "entitledDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "accrualFrequency" "AccrualFrequency" NOT NULL DEFAULT 'ANNUAL',
    "accrualAmount" DECIMAL(6, 2),
    "carryForwardLimit" DECIMAL(6, 2),
    "carryForwardExpiryMonths" INTEGER,
    "minNoticeDays" INTEGER,
    "maxConsecutiveDays" INTEGER,
    "minRequestDays" DECIMAL(4, 2),
    "allowHalfDay" BOOLEAN NOT NULL DEFAULT true,
    "requiresDocument" BOOLEAN NOT NULL DEFAULT false,
    "documentRequiredAfterDays" INTEGER,
    "probationRestricted" BOOLEAN NOT NULL DEFAULT false,
    "genderEligibility" "Gender",
    "isPaid" BOOLEAN NOT NULL DEFAULT true,
    "includeWeekends" BOOLEAN NOT NULL DEFAULT false,
    "includePublicHolidays" BOOLEAN NOT NULL DEFAULT false,
    "allowNegativeBalance" BOOLEAN NOT NULL DEFAULT false,
    "maxNegativeBalance" DECIMAL(6, 2),
    "encashable" BOOLEAN NOT NULL DEFAULT false,
    "requiresManagerApproval" BOOLEAN NOT NULL DEFAULT true,
    "requiresHrApproval" BOOLEAN NOT NULL DEFAULT false,
    "requiresFinalApproval" BOOLEAN NOT NULL DEFAULT false,
    "finalApproverId" TEXT,
    "approvalSlaHours" INTEGER,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "LeavePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeavePolicyAssignment" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "companyId" TEXT,
    "departmentId" TEXT,
    "jobGradeId" TEXT,
    "employmentTypeId" TEXT,
    "employeeId" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "effectiveFrom" TIMESTAMP(3),
    "effectiveTo" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "LeavePolicyAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveEntitlement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "policyId" TEXT,
    "year" INTEGER NOT NULL,
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "entitledDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "openingBalance" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "LeaveEntitlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveBalance" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "openingBalance" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "accrued" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "adjustments" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "carriedForward" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "approvedDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "takenDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "expiredDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "encashedDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "available" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LeaveBalance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveAccrual" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "amount" DECIMAL(6, 2) NOT NULL,
    "source" "LeaveAccrualSource" NOT NULL DEFAULT 'SCHEDULED',
    "periodLabel" TEXT,
    "note" TEXT,
    "accruedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaveAccrual_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" TEXT NOT NULL,
    "number" TEXT,
    "companyId" TEXT,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "policyId" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "startPeriod" "LeaveDayPeriod" NOT NULL DEFAULT 'FULL_DAY',
    "endPeriod" "LeaveDayPeriod" NOT NULL DEFAULT 'FULL_DAY',
    "totalDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "reason" TEXT,
    "handoverNotes" TEXT,
    "actingEmployeeId" TEXT,
    "supportingDocName" TEXT,
    "supportingDocUrl" TEXT,
    "supportingDocKey" TEXT,
    "status" "LeaveStatus" NOT NULL DEFAULT 'DRAFT',
    "currentStage" "LeaveApprovalStage",
    "submittedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequestDay" (
    "id" TEXT NOT NULL,
    "leaveRequestId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "period" "LeaveDayPeriod" NOT NULL DEFAULT 'FULL_DAY',
    "dayValue" DECIMAL(3, 2) NOT NULL DEFAULT 1,
    "isWorkingDay" BOOLEAN NOT NULL DEFAULT true,
    "isHoliday" BOOLEAN NOT NULL DEFAULT false,
    "holidayName" TEXT,
    "counted" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "LeaveRequestDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveApproval" (
    "id" TEXT NOT NULL,
    "leaveRequestId" TEXT NOT NULL,
    "stage" "LeaveApprovalStage" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" "LeaveApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "approverId" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "dueAt" TIMESTAMP(3),
    "delegatedToId" TEXT,
    "delegatedFromId" TEXT,
    "escalatedToId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaveApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveAdjustment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "type" "LeaveAdjustmentType" NOT NULL,
    "days" DECIMAL(6, 2) NOT NULL,
    "reason" TEXT NOT NULL,
    "adjustedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaveAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveCancellation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "leaveRequestId" TEXT NOT NULL,
    "reason" TEXT,
    "refundedDays" DECIMAL(6, 2),
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaveCancellation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRecall" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "leaveRequestId" TEXT NOT NULL,
    "reason" TEXT,
    "recallDate" TIMESTAMP(3) NOT NULL,
    "daysRecalled" DECIMAL(6, 2),
    "refundedDays" DECIMAL(6, 2),
    "recalledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaveRecall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkCalendar" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "workingDays" INTEGER[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "WorkCalendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "workCalendarId" TEXT,
    "name" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "type" "HolidayType" NOT NULL DEFAULT 'PUBLIC',
    "isRecurring" BOOLEAN NOT NULL DEFAULT false,
    "region" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveDelegation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "delegatorId" TEXT NOT NULL,
    "delegateId" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "reason" TEXT,
    "leaveTypeId" TEXT,
    "departmentId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "LeaveDelegation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (unique)
CREATE UNIQUE INDEX "LeaveType_companyId_code_key" ON "LeaveType"("companyId", "code");
CREATE UNIQUE INDEX "LeaveEntitlement_employeeId_leaveTypeId_year_key" ON "LeaveEntitlement"("employeeId", "leaveTypeId", "year");
CREATE UNIQUE INDEX "LeaveBalance_employeeId_leaveTypeId_year_key" ON "LeaveBalance"("employeeId", "leaveTypeId", "year");
CREATE UNIQUE INDEX "LeaveRequest_number_key" ON "LeaveRequest"("number");
CREATE UNIQUE INDEX "LeaveCancellation_leaveRequestId_key" ON "LeaveCancellation"("leaveRequestId");
CREATE UNIQUE INDEX "LeaveRecall_leaveRequestId_key" ON "LeaveRecall"("leaveRequestId");

-- CreateIndex
CREATE INDEX "LeaveType_companyId_idx" ON "LeaveType"("companyId");
CREATE INDEX "LeavePolicy_companyId_idx" ON "LeavePolicy"("companyId");
CREATE INDEX "LeavePolicy_leaveTypeId_idx" ON "LeavePolicy"("leaveTypeId");
CREATE INDEX "LeavePolicyAssignment_policyId_idx" ON "LeavePolicyAssignment"("policyId");
CREATE INDEX "LeavePolicyAssignment_companyId_idx" ON "LeavePolicyAssignment"("companyId");
CREATE INDEX "LeavePolicyAssignment_departmentId_idx" ON "LeavePolicyAssignment"("departmentId");
CREATE INDEX "LeaveEntitlement_companyId_idx" ON "LeaveEntitlement"("companyId");
CREATE INDEX "LeaveBalance_companyId_idx" ON "LeaveBalance"("companyId");
CREATE INDEX "LeaveBalance_leaveTypeId_idx" ON "LeaveBalance"("leaveTypeId");
CREATE INDEX "LeaveAccrual_companyId_idx" ON "LeaveAccrual"("companyId");
CREATE INDEX "LeaveAccrual_employeeId_leaveTypeId_year_idx" ON "LeaveAccrual"("employeeId", "leaveTypeId", "year");
CREATE INDEX "LeaveRequest_companyId_idx" ON "LeaveRequest"("companyId");
CREATE INDEX "LeaveRequest_employeeId_idx" ON "LeaveRequest"("employeeId");
CREATE INDEX "LeaveRequest_leaveTypeId_idx" ON "LeaveRequest"("leaveTypeId");
CREATE INDEX "LeaveRequest_status_idx" ON "LeaveRequest"("status");
CREATE INDEX "LeaveRequest_startDate_idx" ON "LeaveRequest"("startDate");
CREATE INDEX "LeaveRequestDay_leaveRequestId_idx" ON "LeaveRequestDay"("leaveRequestId");
CREATE INDEX "LeaveRequestDay_date_idx" ON "LeaveRequestDay"("date");
CREATE INDEX "LeaveApproval_leaveRequestId_idx" ON "LeaveApproval"("leaveRequestId");
CREATE INDEX "LeaveApproval_approverId_idx" ON "LeaveApproval"("approverId");
CREATE INDEX "LeaveApproval_status_idx" ON "LeaveApproval"("status");
CREATE INDEX "LeaveAdjustment_companyId_idx" ON "LeaveAdjustment"("companyId");
CREATE INDEX "LeaveAdjustment_employeeId_leaveTypeId_year_idx" ON "LeaveAdjustment"("employeeId", "leaveTypeId", "year");
CREATE INDEX "LeaveCancellation_companyId_idx" ON "LeaveCancellation"("companyId");
CREATE INDEX "LeaveRecall_companyId_idx" ON "LeaveRecall"("companyId");
CREATE INDEX "WorkCalendar_companyId_idx" ON "WorkCalendar"("companyId");
CREATE INDEX "Holiday_companyId_idx" ON "Holiday"("companyId");
CREATE INDEX "Holiday_date_idx" ON "Holiday"("date");
CREATE INDEX "LeaveDelegation_companyId_idx" ON "LeaveDelegation"("companyId");
CREATE INDEX "LeaveDelegation_delegateId_idx" ON "LeaveDelegation"("delegateId");
CREATE INDEX "LeaveDelegation_delegatorId_idx" ON "LeaveDelegation"("delegatorId");

-- AddForeignKey
ALTER TABLE "LeaveType" ADD CONSTRAINT "LeaveType_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeavePolicyAssignment" ADD CONSTRAINT "LeavePolicyAssignment_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "LeavePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeavePolicyAssignment" ADD CONSTRAINT "LeavePolicyAssignment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveEntitlement" ADD CONSTRAINT "LeaveEntitlement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveEntitlement" ADD CONSTRAINT "LeaveEntitlement_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveEntitlement" ADD CONSTRAINT "LeaveEntitlement_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveEntitlement" ADD CONSTRAINT "LeaveEntitlement_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "LeavePolicy"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveBalance" ADD CONSTRAINT "LeaveBalance_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveBalance" ADD CONSTRAINT "LeaveBalance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveBalance" ADD CONSTRAINT "LeaveBalance_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveAccrual" ADD CONSTRAINT "LeaveAccrual_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveAccrual" ADD CONSTRAINT "LeaveAccrual_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveAccrual" ADD CONSTRAINT "LeaveAccrual_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "LeavePolicy"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_actingEmployeeId_fkey" FOREIGN KEY ("actingEmployeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveRequestDay" ADD CONSTRAINT "LeaveRequestDay_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "LeaveRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveApproval" ADD CONSTRAINT "LeaveApproval_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "LeaveRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveAdjustment" ADD CONSTRAINT "LeaveAdjustment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveAdjustment" ADD CONSTRAINT "LeaveAdjustment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveAdjustment" ADD CONSTRAINT "LeaveAdjustment_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveCancellation" ADD CONSTRAINT "LeaveCancellation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveCancellation" ADD CONSTRAINT "LeaveCancellation_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "LeaveRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveRecall" ADD CONSTRAINT "LeaveRecall_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveRecall" ADD CONSTRAINT "LeaveRecall_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "LeaveRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkCalendar" ADD CONSTRAINT "WorkCalendar_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_workCalendarId_fkey" FOREIGN KEY ("workCalendarId") REFERENCES "WorkCalendar"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveDelegation" ADD CONSTRAINT "LeaveDelegation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
