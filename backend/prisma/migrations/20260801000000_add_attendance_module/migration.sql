-- Migration: add_attendance_module
-- Adds the multi-tenant Payroll Management module (Module 17).

-- CreateEnum
CREATE TYPE "ScheduleType" AS ENUM ('FIXED', 'FLEXIBLE', 'ROTATING', 'WEEKEND');
CREATE TYPE "WorkType" AS ENUM ('OFFICE', 'WORKSHOP', 'DRIVER', 'FIELD');
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'LATE', 'EARLY_DEPARTURE', 'HALF_DAY', 'ON_LEAVE', 'HOLIDAY', 'WEEKEND', 'OFF_DAY', 'FIELD_WORK', 'BUSINESS_TRIP', 'SICK', 'SUSPENDED');
CREATE TYPE "AttendanceSource" AS ENUM ('BIOMETRIC', 'MANUAL', 'MOBILE', 'WEB', 'IMPORT', 'API', 'SUPERVISOR');
CREATE TYPE "PunchType" AS ENUM ('CLOCK_IN', 'CLOCK_OUT', 'BREAK_START', 'BREAK_END');
CREATE TYPE "DeviceType" AS ENUM ('BIOMETRIC', 'FACIAL', 'RFID', 'MOBILE', 'TURNSTILE');
CREATE TYPE "TimesheetStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'LOCKED');
CREATE TYPE "OvertimeStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING_MANAGER', 'PENDING_HR', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TYPE "OvertimeType" AS ENUM ('NORMAL', 'WEEKEND', 'PUBLIC_HOLIDAY', 'NIGHT');
CREATE TYPE "OvertimeMode" AS ENUM ('PRE_APPROVED', 'POST_WORK', 'AUTO_CALCULATED');
CREATE TYPE "CorrectionStatus" AS ENUM ('PENDING_SUPERVISOR', 'PENDING_HR', 'APPROVED', 'REJECTED');
CREATE TYPE "AttendanceApprovalStage" AS ENUM ('SUPERVISOR', 'HR', 'MANAGER');
CREATE TYPE "AttendanceApprovalDecision" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "AttendanceExceptionType" AS ENUM ('MISSING_PUNCH', 'LATE', 'EARLY_DEPARTURE', 'ABSENCE', 'LONG_BREAK', 'UNSCHEDULED', 'OVERTIME_UNAPPROVED');
CREATE TYPE "ImportStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED', 'PARTIAL');

-- CreateTable
CREATE TABLE "WorkSchedule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "name" TEXT NOT NULL,
    "type" "ScheduleType" NOT NULL DEFAULT 'FIXED',
    "workType" "WorkType" NOT NULL DEFAULT 'OFFICE',
    "dailyHours" DECIMAL(5, 2) NOT NULL DEFAULT 8,
    "weeklyHours" DECIMAL(6, 2) NOT NULL DEFAULT 40,
    "breakMinutes" INTEGER NOT NULL DEFAULT 60,
    "graceInMinutes" INTEGER NOT NULL DEFAULT 10,
    "graceOutMinutes" INTEGER NOT NULL DEFAULT 10,
    "workCalendarId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkDay" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "isWorking" BOOLEAN NOT NULL DEFAULT true,
    "startTime" TEXT,
    "endTime" TEXT,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "shiftId" TEXT,
    CONSTRAINT "WorkDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "crossesMidnight" BOOLEAN NOT NULL DEFAULT false,
    "isNight" BOOLEAN NOT NULL DEFAULT false,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "graceInMinutes" INTEGER NOT NULL DEFAULT 10,
    "graceOutMinutes" INTEGER NOT NULL DEFAULT 10,
    "nightStart" TEXT DEFAULT '22:00',
    "nightEnd" TEXT DEFAULT '06:00',
    "color" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftAssignment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "scheduleId" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "rotationIndex" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShiftAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceLocation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "gpsLat" DECIMAL(10, 7),
    "gpsLng" DECIMAL(10, 7),
    "radiusMeters" INTEGER NOT NULL DEFAULT 200,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttendanceLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceDevice" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "DeviceType" NOT NULL DEFAULT 'BIOMETRIC',
    "locationId" TEXT,
    "serialNumber" TEXT,
    "ipAddress" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttendanceDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendancePolicy" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "name" TEXT NOT NULL,
    "workType" "WorkType",
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "graceInMinutes" INTEGER NOT NULL DEFAULT 10,
    "graceOutMinutes" INTEGER NOT NULL DEFAULT 10,
    "minHoursHalfDay" DECIMAL(5, 2) NOT NULL DEFAULT 4,
    "minHoursFullDay" DECIMAL(5, 2) NOT NULL DEFAULT 8,
    "overtimeThresholdDailyHours" DECIMAL(5, 2) NOT NULL DEFAULT 8,
    "roundingMinutes" INTEGER NOT NULL DEFAULT 0,
    "lateDeductionPerMinute" DECIMAL(10, 4) NOT NULL DEFAULT 0,
    "weekendOvertimeMultiplier" DECIMAL(5, 2) NOT NULL DEFAULT 2,
    "holidayOvertimeMultiplier" DECIMAL(5, 2) NOT NULL DEFAULT 2,
    "normalOvertimeMultiplier" DECIMAL(5, 2) NOT NULL DEFAULT 1.5,
    "nightShiftMultiplier" DECIMAL(5, 2) NOT NULL DEFAULT 1.25,
    "nightStart" TEXT NOT NULL DEFAULT '22:00',
    "nightEnd" TEXT NOT NULL DEFAULT '06:00',
    "gpsRequired" BOOLEAN NOT NULL DEFAULT false,
    "autoCalcOvertime" BOOLEAN NOT NULL DEFAULT true,
    "requireCorrectionSupervisor" BOOLEAN NOT NULL DEFAULT true,
    "requireCorrectionHr" BOOLEAN NOT NULL DEFAULT true,
    "requireOvertimeManager" BOOLEAN NOT NULL DEFAULT true,
    "requireOvertimeHr" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AttendancePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRecord" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "workDate" TIMESTAMP(3) NOT NULL,
    "shiftId" TEXT,
    "scheduleId" TEXT,
    "source" "AttendanceSource" NOT NULL DEFAULT 'MANUAL',
    "deviceId" TEXT,
    "locationId" TEXT,
    "status" "AttendanceStatus" NOT NULL DEFAULT 'PRESENT',
    "clockIn" TIMESTAMP(3),
    "clockOut" TIMESTAMP(3),
    "breakStart" TIMESTAMP(3),
    "breakEnd" TIMESTAMP(3),
    "scheduledHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "workedHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "breakHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    "earlyDepartureMinutes" INTEGER NOT NULL DEFAULT 0,
    "overtimeHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "weekendOvertimeHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "holidayOvertimeHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "nightHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "absenceHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "gpsLat" DECIMAL(10, 7),
    "gpsLng" DECIMAL(10, 7),
    "remarks" TEXT,
    "leaveRequestId" TEXT,
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "payableRegularHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "payableOvertimeHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "unpaidAbsenceHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "lateDeductionMinutes" INTEGER NOT NULL DEFAULT 0,
    "approvedOvertimeAmount" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "payrollPeriodId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendancePunch" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "recordId" TEXT,
    "workDate" TIMESTAMP(3) NOT NULL,
    "type" "PunchType" NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "source" "AttendanceSource" NOT NULL DEFAULT 'BIOMETRIC',
    "deviceId" TEXT,
    "locationId" TEXT,
    "gpsLat" DECIMAL(10, 7),
    "gpsLng" DECIMAL(10, 7),
    "importId" TEXT,
    "raw" "Json",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttendancePunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceImport" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "source" "AttendanceSource" NOT NULL DEFAULT 'IMPORT',
    "format" TEXT NOT NULL DEFAULT 'CSV',
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "importedCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "status" "ImportStatus" NOT NULL DEFAULT 'PENDING',
    "errors" "Json",
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttendanceImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceCorrectionRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "requestedById" TEXT,
    "originalClockIn" TIMESTAMP(3),
    "originalClockOut" TIMESTAMP(3),
    "originalStatus" "AttendanceStatus",
    "requestedClockIn" TIMESTAMP(3),
    "requestedClockOut" TIMESTAMP(3),
    "requestedStatus" "AttendanceStatus",
    "reason" TEXT NOT NULL,
    "status" "CorrectionStatus" NOT NULL DEFAULT 'PENDING_SUPERVISOR',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AttendanceCorrectionRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceCorrectionApproval" (
    "id" TEXT NOT NULL,
    "correctionId" TEXT NOT NULL,
    "stage" "AttendanceApprovalStage" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "decision" "AttendanceApprovalDecision" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttendanceCorrectionApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Timesheet" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "payrollPeriodId" TEXT,
    "status" "TimesheetStatus" NOT NULL DEFAULT 'DRAFT',
    "totalRegularHours" DECIMAL(8, 2) NOT NULL DEFAULT 0,
    "totalOvertimeHours" DECIMAL(8, 2) NOT NULL DEFAULT 0,
    "totalAbsenceHours" DECIMAL(8, 2) NOT NULL DEFAULT 0,
    "submittedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Timesheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimesheetEntry" (
    "id" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "workDate" TIMESTAMP(3) NOT NULL,
    "attendanceRecordId" TEXT,
    "regularHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "overtimeHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "absenceHours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "status" "AttendanceStatus" NOT NULL DEFAULT 'PRESENT',
    "remarks" TEXT,
    CONSTRAINT "TimesheetEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OvertimeRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "workDate" TIMESTAMP(3) NOT NULL,
    "type" "OvertimeType" NOT NULL DEFAULT 'NORMAL',
    "mode" "OvertimeMode" NOT NULL DEFAULT 'POST_WORK',
    "plannedStart" TIMESTAMP(3),
    "plannedEnd" TIMESTAMP(3),
    "hours" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "multiplier" DECIMAL(5, 2) NOT NULL DEFAULT 1.5,
    "hourlyRate" DECIMAL(15, 2),
    "amount" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "reason" TEXT,
    "status" "OvertimeStatus" NOT NULL DEFAULT 'DRAFT',
    "attendanceRecordId" TEXT,
    "payrollPeriodId" TEXT,
    "includedInPayroll" BOOLEAN NOT NULL DEFAULT false,
    "submittedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OvertimeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OvertimeApproval" (
    "id" TEXT NOT NULL,
    "overtimeId" TEXT NOT NULL,
    "stage" "AttendanceApprovalStage" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "decision" "AttendanceApprovalDecision" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OvertimeApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceException" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "workDate" TIMESTAMP(3) NOT NULL,
    "recordId" TEXT,
    "type" "AttendanceExceptionType" NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'WARNING',
    "message" TEXT NOT NULL,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttendanceException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (unique)
CREATE UNIQUE INDEX "WorkDay_scheduleId_weekday_key" ON "WorkDay"("scheduleId", "weekday");
CREATE UNIQUE INDEX "AttendanceRecord_companyId_employeeId_workDate_key" ON "AttendanceRecord"("companyId", "employeeId", "workDate");
CREATE UNIQUE INDEX "Timesheet_companyId_employeeId_periodStart_key" ON "Timesheet"("companyId", "employeeId", "periodStart");
CREATE UNIQUE INDEX "TimesheetEntry_timesheetId_workDate_key" ON "TimesheetEntry"("timesheetId", "workDate");
CREATE UNIQUE INDEX "OvertimeRequest_reference_key" ON "OvertimeRequest"("reference");

-- CreateIndex
CREATE INDEX "WorkSchedule_companyId_isActive_idx" ON "WorkSchedule"("companyId", "isActive");
CREATE INDEX "Shift_companyId_isActive_idx" ON "Shift"("companyId", "isActive");
CREATE INDEX "ShiftAssignment_companyId_employeeId_isActive_idx" ON "ShiftAssignment"("companyId", "employeeId", "isActive");
CREATE INDEX "ShiftAssignment_shiftId_idx" ON "ShiftAssignment"("shiftId");
CREATE INDEX "AttendanceLocation_companyId_isActive_idx" ON "AttendanceLocation"("companyId", "isActive");
CREATE INDEX "AttendanceDevice_companyId_isActive_idx" ON "AttendanceDevice"("companyId", "isActive");
CREATE INDEX "AttendancePolicy_companyId_isActive_idx" ON "AttendancePolicy"("companyId", "isActive");
CREATE INDEX "AttendanceRecord_companyId_workDate_idx" ON "AttendanceRecord"("companyId", "workDate");
CREATE INDEX "AttendanceRecord_companyId_status_idx" ON "AttendanceRecord"("companyId", "status");
CREATE INDEX "AttendanceRecord_payrollPeriodId_idx" ON "AttendanceRecord"("payrollPeriodId");
CREATE INDEX "AttendancePunch_companyId_employeeId_workDate_idx" ON "AttendancePunch"("companyId", "employeeId", "workDate");
CREATE INDEX "AttendancePunch_recordId_idx" ON "AttendancePunch"("recordId");
CREATE INDEX "AttendanceImport_companyId_idx" ON "AttendanceImport"("companyId");
CREATE INDEX "AttendanceCorrectionRequest_companyId_status_idx" ON "AttendanceCorrectionRequest"("companyId", "status");
CREATE INDEX "AttendanceCorrectionRequest_recordId_idx" ON "AttendanceCorrectionRequest"("recordId");
CREATE INDEX "AttendanceCorrectionApproval_correctionId_idx" ON "AttendanceCorrectionApproval"("correctionId");
CREATE INDEX "Timesheet_companyId_status_idx" ON "Timesheet"("companyId", "status");
CREATE INDEX "OvertimeRequest_companyId_employeeId_status_idx" ON "OvertimeRequest"("companyId", "employeeId", "status");
CREATE INDEX "OvertimeRequest_companyId_workDate_idx" ON "OvertimeRequest"("companyId", "workDate");
CREATE INDEX "OvertimeApproval_overtimeId_idx" ON "OvertimeApproval"("overtimeId");
CREATE INDEX "AttendanceException_companyId_workDate_idx" ON "AttendanceException"("companyId", "workDate");
CREATE INDEX "AttendanceException_companyId_resolved_idx" ON "AttendanceException"("companyId", "resolved");

-- AddForeignKey
ALTER TABLE "WorkDay" ADD CONSTRAINT "WorkDay_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "WorkSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkDay" ADD CONSTRAINT "WorkDay_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "WorkSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AttendanceDevice" ADD CONSTRAINT "AttendanceDevice_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "AttendanceLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "AttendanceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "AttendanceLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "AttendanceRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AttendanceCorrectionRequest" ADD CONSTRAINT "AttendanceCorrectionRequest_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "AttendanceRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceCorrectionRequest" ADD CONSTRAINT "AttendanceCorrectionRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceCorrectionApproval" ADD CONSTRAINT "AttendanceCorrectionApproval_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "AttendanceCorrectionRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Timesheet" ADD CONSTRAINT "Timesheet_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TimesheetEntry" ADD CONSTRAINT "TimesheetEntry_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "Timesheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TimesheetEntry" ADD CONSTRAINT "TimesheetEntry_attendanceRecordId_fkey" FOREIGN KEY ("attendanceRecordId") REFERENCES "AttendanceRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_attendanceRecordId_fkey" FOREIGN KEY ("attendanceRecordId") REFERENCES "AttendanceRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OvertimeApproval" ADD CONSTRAINT "OvertimeApproval_overtimeId_fkey" FOREIGN KEY ("overtimeId") REFERENCES "OvertimeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
