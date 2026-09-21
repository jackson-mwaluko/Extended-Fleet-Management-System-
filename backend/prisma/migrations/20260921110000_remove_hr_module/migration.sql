-- Remove HR & People module tables (leave, attendance, advances, loans).
-- Core Employee records are kept for Fleet driver/coordinator linkage.

-- Loans & advances (children first)
DROP TABLE IF EXISTS "SalaryAdvanceRecovery" CASCADE;
DROP TABLE IF EXISTS "SalaryAdvanceDocument" CASCADE;
DROP TABLE IF EXISTS "SalaryAdvanceDisbursement" CASCADE;
DROP TABLE IF EXISTS "SalaryAdvanceApproval" CASCADE;
DROP TABLE IF EXISTS "SalaryAdvanceRequest" CASCADE;
DROP TABLE IF EXISTS "SalaryAdvancePolicy" CASCADE;
DROP TABLE IF EXISTS "EmployeeLoanSchedule" CASCADE;
DROP TABLE IF EXISTS "EmployeeLoan" CASCADE;
DROP TABLE IF EXISTS "EmployeeLoanType" CASCADE;

-- Attendance
DROP TABLE IF EXISTS "AttendanceException" CASCADE;
DROP TABLE IF EXISTS "AttendanceCorrectionApproval" CASCADE;
DROP TABLE IF EXISTS "AttendanceCorrectionRequest" CASCADE;
DROP TABLE IF EXISTS "AttendanceImport" CASCADE;
DROP TABLE IF EXISTS "AttendancePunch" CASCADE;
DROP TABLE IF EXISTS "AttendanceRecord" CASCADE;
DROP TABLE IF EXISTS "AttendancePolicy" CASCADE;
DROP TABLE IF EXISTS "AttendanceDevice" CASCADE;
DROP TABLE IF EXISTS "AttendanceLocation" CASCADE;
DROP TABLE IF EXISTS "ShiftAssignment" CASCADE;
DROP TABLE IF EXISTS "Shift" CASCADE;

-- Leave
DROP TABLE IF EXISTS "LeaveDelegation" CASCADE;
DROP TABLE IF EXISTS "LeaveRecall" CASCADE;
DROP TABLE IF EXISTS "LeaveCancellation" CASCADE;
DROP TABLE IF EXISTS "LeaveAdjustment" CASCADE;
DROP TABLE IF EXISTS "LeaveApproval" CASCADE;
DROP TABLE IF EXISTS "LeaveRequestDay" CASCADE;
DROP TABLE IF EXISTS "LeaveRequest" CASCADE;
DROP TABLE IF EXISTS "LeaveAccrual" CASCADE;
DROP TABLE IF EXISTS "LeaveBalance" CASCADE;
DROP TABLE IF EXISTS "LeaveEntitlement" CASCADE;
DROP TABLE IF EXISTS "LeavePolicyAssignment" CASCADE;
DROP TABLE IF EXISTS "LeavePolicy" CASCADE;
DROP TABLE IF EXISTS "LeaveType" CASCADE;
DROP TABLE IF EXISTS "Holiday" CASCADE;
DROP TABLE IF EXISTS "WorkCalendar" CASCADE;
