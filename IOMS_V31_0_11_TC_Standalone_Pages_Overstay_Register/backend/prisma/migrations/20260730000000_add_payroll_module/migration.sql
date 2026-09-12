-- Migration: add_payroll_module
-- Adds the multi-tenant Payroll Management module (Module 17).

-- CreateEnum
CREATE TYPE "PayrollEmployeeCategory" AS ENUM ('NORMAL_STAFF', 'DRIVER', 'TRANSPORT_COORDINATOR', 'WORKSHOP_STAFF', 'MECHANIC', 'CASUAL_WORKER', 'TEMPORARY_EMPLOYEE', 'CONTRACT_EMPLOYEE', 'INTERN', 'CONSULTANT', 'MANAGEMENT', 'EXECUTIVE');
CREATE TYPE "PayrollFrequency" AS ENUM ('MONTHLY', 'WEEKLY', 'BIWEEKLY', 'DAILY', 'PER_TRIP', 'CUSTOM');
CREATE TYPE "ProrationMethod" AS ENUM ('CALENDAR_DAYS', 'WORKING_DAYS', 'FIXED_30', 'SCHEDULED_DAYS', 'ATTENDANCE_DAYS', 'CUSTOM');
CREATE TYPE "PayrollStatus" AS ENUM ('DRAFT', 'IMPORTING_INPUTS', 'CALCULATING', 'CALCULATED', 'REVIEW_REQUIRED', 'PENDING_HR_REVIEW', 'PENDING_FINANCE_REVIEW', 'PENDING_FINAL_APPROVAL', 'APPROVED', 'LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PARTIALLY_PAID', 'PAID', 'STATUTORY_REMITTANCE_PENDING', 'COMPLETED', 'REVERSED', 'CANCELLED');
CREATE TYPE "PayrollComponentType" AS ENUM ('EARNING', 'DEDUCTION', 'EMPLOYER_CONTRIBUTION');
CREATE TYPE "PayrollCalcBasis" AS ENUM ('FIXED', 'PERCENT_BASIC', 'PERCENT_GROSS', 'FORMULA', 'QTY_RATE', 'ATTENDANCE', 'OVERTIME', 'TRIP', 'ROUTE', 'MILEAGE', 'DAILY', 'NIGHT_OUT');
CREATE TYPE "StatutoryRuleType" AS ENUM ('PAYE', 'NSSF', 'PSSF', 'SDL', 'WCF', 'NHIF', 'HESLB', 'UNION', 'COURT_ORDER', 'WELFARE', 'OTHER');
CREATE TYPE "StatutoryAuthorityType" AS ENUM ('TRA', 'NSSF', 'PSSF', 'WCF', 'NHIF', 'HESLB', 'UNION', 'COURT', 'OTHER');
CREATE TYPE "PayrollApprovalStage" AS ENUM ('HR_REVIEW', 'FINANCE_REVIEW', 'FINAL_APPROVAL');
CREATE TYPE "PayrollApprovalMode" AS ENUM ('ANY_ONE', 'GCFO_ONLY', 'GCEO_ONLY', 'GCFO_THEN_GCEO', 'BOTH_REQUIRED');
CREATE TYPE "PayrollApprovalDecision" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED');
CREATE TYPE "PayrollExceptionSeverity" AS ENUM ('INFORMATION', 'WARNING', 'HIGH_RISK', 'CRITICAL', 'BLOCKING');
CREATE TYPE "PayrollExceptionStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'OVERRIDDEN');
CREATE TYPE "BankVerificationStatus" AS ENUM ('UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED');
CREATE TYPE "PayrollPaymentMethod" AS ENUM ('BANK_TRANSFER', 'MOBILE_MONEY', 'CASH', 'CHEQUE', 'OTHER');
CREATE TYPE "LoanType" AS ENUM ('INTEREST_FREE', 'FLAT_RATE', 'REDUCING_BALANCE');
CREATE TYPE "LoanStatus" AS ENUM ('ACTIVE', 'SETTLED', 'WRITTEN_OFF', 'RESCHEDULED', 'CANCELLED');
CREATE TYPE "AdvanceStatus" AS ENUM ('PENDING', 'APPROVED', 'DISBURSED', 'RECOVERING', 'SETTLED', 'CANCELLED');
CREATE TYPE "RemittanceStatus" AS ENUM ('PENDING', 'FILED', 'PAID', 'RECONCILED');
CREATE TYPE "NameMatchStatus" AS ENUM ('MATCH', 'MINOR_VARIATION', 'MATERIAL_DIFFERENCE', 'VERIFIED_VARIATION');
CREATE TYPE "DriverRateType" AS ENUM ('ROUTE', 'MILEAGE', 'NIGHT_OUT', 'TRIP', 'ALLOWANCE');

-- CreateTable
CREATE TABLE "PayrollAccessGrant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT,
    "permission" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "reason" TEXT,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollAccessGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollConfiguration" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "baseCurrency" TEXT NOT NULL DEFAULT 'TZS',
    "jurisdiction" TEXT NOT NULL DEFAULT 'TZ-MAINLAND',
    "prorationMethod" "ProrationMethod" NOT NULL DEFAULT 'CALENDAR_DAYS',
    "fixedMonthDays" INTEGER NOT NULL DEFAULT 30,
    "approvalMode" "PayrollApprovalMode" NOT NULL DEFAULT 'ANY_ONE',
    "requireHrReview" BOOLEAN NOT NULL DEFAULT true,
    "requireFinanceReview" BOOLEAN NOT NULL DEFAULT true,
    "enforceSeparationOfDuties" BOOLEAN NOT NULL DEFAULT true,
    "sdlEmployeeThreshold" INTEGER NOT NULL DEFAULT 10,
    "sdlExempt" BOOLEAN NOT NULL DEFAULT false,
    "bankFileFormat" TEXT NOT NULL DEFAULT 'GENERIC_CSV',
    "payslipFooterNote" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollConfiguration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollStatutoryAuthority" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "type" "StatutoryAuthorityType" NOT NULL,
    "name" TEXT NOT NULL,
    "employerRegNumber" TEXT,
    "companyAccountNo" TEXT,
    "submissionFrequency" TEXT DEFAULT 'MONTHLY',
    "remittanceDeadlineDay" INTEGER,
    "contactDetails" TEXT,
    "portalReference" TEXT,
    "filingStatus" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollStatutoryAuthority_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollStatutoryRule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "jurisdiction" TEXT NOT NULL DEFAULT 'TZ-MAINLAND',
    "country" TEXT NOT NULL DEFAULT 'TZ',
    "region" TEXT,
    "type" "StatutoryRuleType" NOT NULL,
    "authorityId" TEXT,
    "ruleName" TEXT NOT NULL,
    "employeeCategory" "PayrollEmployeeCategory",
    "employerCategory" TEXT,
    "calculationBasis" TEXT NOT NULL DEFAULT 'GROSS',
    "employeeRate" DECIMAL(9, 4) NOT NULL DEFAULT 0,
    "employerRate" DECIMAL(9, 4) NOT NULL DEFAULT 0,
    "fixedEmployee" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "fixedEmployer" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "minAmount" DECIMAL(15, 2),
    "maxAmount" DECIMAL(15, 2),
    "threshold" DECIMAL(15, 2),
    "isEmployerCost" BOOLEAN NOT NULL DEFAULT false,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "filingDeadline" TEXT,
    "paymentDeadline" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sourceReference" TEXT,
    "createdById" TEXT,
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollStatutoryRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollTaxRule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "jurisdiction" TEXT NOT NULL DEFAULT 'TZ-MAINLAND',
    "name" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sourceReference" TEXT,
    "createdById" TEXT,
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollTaxRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollTaxBand" (
    "id" TEXT NOT NULL,
    "taxRuleId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "lowerBound" DECIMAL(15, 2) NOT NULL,
    "upperBound" DECIMAL(15, 2),
    "rate" DECIMAL(9, 4) NOT NULL,
    "baseTax" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    CONSTRAINT "PayrollTaxBand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollComponent" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" "PayrollComponentType" NOT NULL,
    "employeeCategory" "PayrollEmployeeCategory",
    "calcBasis" "PayrollCalcBasis" NOT NULL DEFAULT 'FIXED',
    "fixedAmount" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "percentage" DECIMAL(9, 4) NOT NULL DEFAULT 0,
    "formula" TEXT,
    "rate" DECIMAL(15, 4) NOT NULL DEFAULT 0,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "isPensionable" BOOLEAN NOT NULL DEFAULT true,
    "nssfApplicable" BOOLEAN NOT NULL DEFAULT true,
    "sdlApplicable" BOOLEAN NOT NULL DEFAULT true,
    "wcfApplicable" BOOLEAN NOT NULL DEFAULT true,
    "payeApplicable" BOOLEAN NOT NULL DEFAULT true,
    "isRecurring" BOOLEAN NOT NULL DEFAULT true,
    "minValue" DECIMAL(15, 2),
    "maxValue" DECIMAL(15, 2),
    "priority" INTEGER NOT NULL DEFAULT 100,
    "roundingRule" TEXT NOT NULL DEFAULT 'ROUND_2',
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "requiresDocument" BOOLEAN NOT NULL DEFAULT false,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeePayrollProfile" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "category" "PayrollEmployeeCategory" NOT NULL DEFAULT 'NORMAL_STAFF',
    "frequency" "PayrollFrequency" NOT NULL DEFAULT 'MONTHLY',
    "payeExempt" BOOLEAN NOT NULL DEFAULT false,
    "nssfArrangement" TEXT NOT NULL DEFAULT '10_10',
    "nssfNumber" TEXT,
    "tin" TEXT,
    "heslbApplicable" BOOLEAN NOT NULL DEFAULT false,
    "heslbBalance" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "costCentreId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EmployeePayrollProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeePayrollCategory" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "category" "PayrollEmployeeCategory" NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "reason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmployeePayrollCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeSalaryStructure" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "basicSalary" DECIMAL(15, 2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "approvedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EmployeeSalaryStructure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeSalaryComponent" (
    "id" TEXT NOT NULL,
    "salaryStructureId" TEXT NOT NULL,
    "componentId" TEXT,
    "name" TEXT NOT NULL,
    "type" "PayrollComponentType" NOT NULL DEFAULT 'EARNING',
    "calcBasis" "PayrollCalcBasis" NOT NULL DEFAULT 'FIXED',
    "amount" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "percentage" DECIMAL(9, 4) NOT NULL DEFAULT 0,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "isPensionable" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "EmployeeSalaryComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeIdentityRecord" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "legalName" TEXT,
    "nidaName" TEXT,
    "passportName" TEXT,
    "payrollName" TEXT,
    "bankAccountName" TEXT,
    "nssfRegisteredName" TEXT,
    "traRegisteredName" TEXT,
    "licenceName" TEXT,
    "driverOperationalName" TEXT,
    "previousName" TEXT,
    "nameChangeReason" TEXT,
    "nidaNumber" TEXT,
    "nssfNumber" TEXT,
    "tin" TEXT,
    "passportNumber" TEXT,
    "driverLicenceNumber" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EmployeeIdentityRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeNameVariation" (
    "id" TEXT NOT NULL,
    "identityRecordId" TEXT NOT NULL,
    "context" TEXT NOT NULL,
    "sourceName" TEXT NOT NULL,
    "comparedName" TEXT NOT NULL,
    "matchScore" DECIMAL(5, 2) NOT NULL,
    "status" "NameMatchStatus" NOT NULL,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reason" TEXT,
    "documentUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmployeeNameVariation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeLoan" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "type" "LoanType" NOT NULL DEFAULT 'INTEREST_FREE',
    "principal" DECIMAL(15, 2) NOT NULL,
    "interestRate" DECIMAL(9, 4) NOT NULL DEFAULT 0,
    "installment" DECIMAL(15, 2) NOT NULL,
    "outstanding" DECIMAL(15, 2) NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "status" "LoanStatus" NOT NULL DEFAULT 'ACTIVE',
    "startPeriod" TEXT,
    "disbursedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EmployeeLoan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoanRepayment" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "payrollRunId" TEXT,
    "period" TEXT NOT NULL,
    "amount" DECIMAL(15, 2) NOT NULL,
    "balanceAfter" DECIMAL(15, 2) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'PAYROLL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LoanRepayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryAdvance" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amount" DECIMAL(15, 2) NOT NULL,
    "installment" DECIMAL(15, 2) NOT NULL,
    "outstanding" DECIMAL(15, 2) NOT NULL,
    "status" "AdvanceStatus" NOT NULL DEFAULT 'APPROVED',
    "recoveryStartPeriod" TEXT,
    "disbursedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SalaryAdvance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriverRate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rateType" "DriverRateType" NOT NULL,
    "name" TEXT NOT NULL,
    "routeCode" TEXT,
    "origin" TEXT,
    "destination" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'PER_TRIP',
    "amount" DECIMAL(15, 2) NOT NULL,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DriverRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriverTripPayrollInput" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "payrollRunId" TEXT,
    "period" TEXT NOT NULL,
    "tripNumber" TEXT NOT NULL,
    "vehicle" TEXT,
    "trailer" TEXT,
    "route" TEXT,
    "origin" TEXT,
    "destination" TEXT,
    "tripStart" TIMESTAMP(3),
    "tripEnd" TIMESTAMP(3),
    "payableDays" INTEGER NOT NULL DEFAULT 0,
    "nights" INTEGER NOT NULL DEFAULT 0,
    "distanceKm" DECIMAL(10, 2) NOT NULL DEFAULT 0,
    "rateType" "DriverRateType" NOT NULL DEFAULT 'TRIP',
    "rate" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "quantity" DECIMAL(10, 2) NOT NULL DEFAULT 1,
    "grossAmount" DECIMAL(15, 2) NOT NULL,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "approvedById" TEXT,
    "sourceRecord" TEXT,
    "costCentreId" TEXT,
    "consumed" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DriverTripPayrollInput_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollAttendanceInput" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "scheduledDays" INTEGER NOT NULL DEFAULT 0,
    "workedDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "absentDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "unpaidLeaveDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollAttendanceInput_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollOvertimeInput" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "hours" DECIMAL(8, 2) NOT NULL DEFAULT 0,
    "hourlyRate" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "multiplier" DECIMAL(5, 2) NOT NULL DEFAULT 1.5,
    "kind" TEXT NOT NULL DEFAULT 'OVERTIME',
    "amount" DECIMAL(15, 2) NOT NULL,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollOvertimeInput_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollPeriod" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "frequency" "PayrollFrequency" NOT NULL DEFAULT 'MONTHLY',
    "periodCode" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "payDate" TIMESTAMP(3),
    "isClosed" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRun" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "category" "PayrollEmployeeCategory",
    "status" "PayrollStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "employeeCount" INTEGER NOT NULL DEFAULT 0,
    "totalGross" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalTaxable" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalPaye" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalNssfEmployee" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalNssfEmployer" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalSdl" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalWcf" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalDeductions" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalNet" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalEmployerCost" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "preparedById" TEXT,
    "calculatedAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "lockedById" TEXT,
    "taxRuleId" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRunEmployee" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "category" "PayrollEmployeeCategory" NOT NULL DEFAULT 'NORMAL_STAFF',
    "version" INTEGER NOT NULL DEFAULT 1,
    "basicSalary" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "grossPay" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "taxableIncome" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "paye" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "nssfEmployee" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "nssfEmployer" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "sdl" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "wcf" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "heslb" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "loanDeduction" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "advanceDeduction" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "otherDeductions" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "totalDeductions" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "netPay" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "employerCost" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "prorationFactor" DECIMAL(9, 6) NOT NULL DEFAULT 1,
    "inputSnapshot" "Json",
    "ruleVersions" "Json",
    "paymentMethod" "PayrollPaymentMethod" NOT NULL DEFAULT 'BANK_TRANSFER',
    "bankAccountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollRunEmployee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollEarning" (
    "id" TEXT NOT NULL,
    "runEmployeeId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(15, 2) NOT NULL,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "isPensionable" BOOLEAN NOT NULL DEFAULT true,
    "source" TEXT NOT NULL DEFAULT 'STRUCTURE',
    CONSTRAINT "PayrollEarning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollDeduction" (
    "id" TEXT NOT NULL,
    "runEmployeeId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(15, 2) NOT NULL,
    "statutory" BOOLEAN NOT NULL DEFAULT false,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "approved" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "PayrollDeduction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollEmployerContribution" (
    "id" TEXT NOT NULL,
    "runEmployeeId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(15, 2) NOT NULL,
    CONSTRAINT "PayrollEmployerContribution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollException" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "employeeId" TEXT,
    "code" TEXT NOT NULL,
    "severity" "PayrollExceptionSeverity" NOT NULL,
    "message" TEXT NOT NULL,
    "status" "PayrollExceptionStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "overrideReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollApproval" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "stage" "PayrollApprovalStage" NOT NULL,
    "decision" "PayrollApprovalDecision" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollLock" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "lockedById" TEXT NOT NULL,
    "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,
    CONSTRAINT "PayrollLock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payslip" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "runEmployeeId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "netPay" DECIMAL(15, 2) NOT NULL,
    "data" "Json" NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Payslip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollPaymentBatch" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "method" "PayrollPaymentMethod" NOT NULL,
    "bankName" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "totalAmount" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "count" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'GENERATED',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollPaymentBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollPaymentInstruction" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "payrollName" TEXT NOT NULL,
    "bankAccountName" TEXT NOT NULL,
    "bankName" TEXT,
    "bankCode" TEXT,
    "branchCode" TEXT,
    "accountNumber" TEXT,
    "mobileNumber" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "amount" DECIMAL(15, 2) NOT NULL,
    "reference" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    CONSTRAINT "PayrollPaymentInstruction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollLiability" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "type" "StatutoryRuleType" NOT NULL,
    "authorityId" TEXT,
    "amount" DECIMAL(18, 2) NOT NULL,
    "status" "RemittanceStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollLiability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRemittance" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "liabilityId" TEXT,
    "type" "StatutoryRuleType" NOT NULL,
    "amount" DECIMAL(18, 2) NOT NULL,
    "filingReference" TEXT,
    "paymentReference" TEXT,
    "submittedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "status" "RemittanceStatus" NOT NULL DEFAULT 'PENDING',
    "receiptUrl" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollRemittance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollJournal" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "totalDebit" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "totalCredit" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollJournal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollJournalLine" (
    "id" TEXT NOT NULL,
    "journalId" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "costCentreId" TEXT,
    "debit" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18, 2) NOT NULL DEFAULT 0,
    CONSTRAINT "PayrollJournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (unique)
CREATE UNIQUE INDEX "PayrollConfiguration_companyId_key" ON "PayrollConfiguration"("companyId");
CREATE UNIQUE INDEX "PayrollComponent_companyId_code_key" ON "PayrollComponent"("companyId", "code");
CREATE UNIQUE INDEX "EmployeePayrollProfile_employeeId_key" ON "EmployeePayrollProfile"("employeeId");
CREATE UNIQUE INDEX "EmployeeIdentityRecord_employeeId_key" ON "EmployeeIdentityRecord"("employeeId");
CREATE UNIQUE INDEX "EmployeeLoan_reference_key" ON "EmployeeLoan"("reference");
CREATE UNIQUE INDEX "SalaryAdvance_reference_key" ON "SalaryAdvance"("reference");
CREATE UNIQUE INDEX "DriverTripPayrollInput_companyId_tripNumber_rateType_key" ON "DriverTripPayrollInput"("companyId", "tripNumber", "rateType");
CREATE UNIQUE INDEX "PayrollAttendanceInput_companyId_employeeId_period_key" ON "PayrollAttendanceInput"("companyId", "employeeId", "period");
CREATE UNIQUE INDEX "PayrollPeriod_companyId_periodCode_frequency_key" ON "PayrollPeriod"("companyId", "periodCode", "frequency");
CREATE UNIQUE INDEX "PayrollRun_reference_key" ON "PayrollRun"("reference");
CREATE UNIQUE INDEX "PayrollRunEmployee_payrollRunId_employeeId_key" ON "PayrollRunEmployee"("payrollRunId", "employeeId");
CREATE UNIQUE INDEX "PayrollLock_payrollRunId_key" ON "PayrollLock"("payrollRunId");
CREATE UNIQUE INDEX "Payslip_runEmployeeId_key" ON "Payslip"("runEmployeeId");
CREATE UNIQUE INDEX "Payslip_number_key" ON "Payslip"("number");
CREATE UNIQUE INDEX "PayrollPaymentBatch_reference_key" ON "PayrollPaymentBatch"("reference");
CREATE UNIQUE INDEX "PayrollJournal_payrollRunId_key" ON "PayrollJournal"("payrollRunId");
CREATE UNIQUE INDEX "PayrollJournal_reference_key" ON "PayrollJournal"("reference");

-- CreateIndex
CREATE INDEX "PayrollAccessGrant_userId_isActive_idx" ON "PayrollAccessGrant"("userId", "isActive");
CREATE INDEX "PayrollAccessGrant_companyId_idx" ON "PayrollAccessGrant"("companyId");
CREATE INDEX "PayrollAccessGrant_permission_idx" ON "PayrollAccessGrant"("permission");
CREATE INDEX "PayrollStatutoryAuthority_companyId_type_idx" ON "PayrollStatutoryAuthority"("companyId", "type");
CREATE INDEX "PayrollStatutoryRule_companyId_type_isActive_idx" ON "PayrollStatutoryRule"("companyId", "type", "isActive");
CREATE INDEX "PayrollStatutoryRule_type_effectiveFrom_idx" ON "PayrollStatutoryRule"("type", "effectiveFrom");
CREATE INDEX "PayrollTaxRule_companyId_isActive_idx" ON "PayrollTaxRule"("companyId", "isActive");
CREATE INDEX "PayrollTaxRule_jurisdiction_effectiveFrom_idx" ON "PayrollTaxRule"("jurisdiction", "effectiveFrom");
CREATE INDEX "PayrollTaxBand_taxRuleId_sequence_idx" ON "PayrollTaxBand"("taxRuleId", "sequence");
CREATE INDEX "PayrollComponent_companyId_type_isActive_idx" ON "PayrollComponent"("companyId", "type", "isActive");
CREATE INDEX "EmployeePayrollProfile_companyId_category_idx" ON "EmployeePayrollProfile"("companyId", "category");
CREATE INDEX "EmployeePayrollCategory_employeeId_effectiveFrom_idx" ON "EmployeePayrollCategory"("employeeId", "effectiveFrom");
CREATE INDEX "EmployeeSalaryStructure_companyId_employeeId_isActive_idx" ON "EmployeeSalaryStructure"("companyId", "employeeId", "isActive");
CREATE INDEX "EmployeeSalaryComponent_salaryStructureId_idx" ON "EmployeeSalaryComponent"("salaryStructureId");
CREATE INDEX "EmployeeNameVariation_identityRecordId_idx" ON "EmployeeNameVariation"("identityRecordId");
CREATE INDEX "EmployeeLoan_companyId_employeeId_status_idx" ON "EmployeeLoan"("companyId", "employeeId", "status");
CREATE INDEX "LoanRepayment_loanId_period_idx" ON "LoanRepayment"("loanId", "period");
CREATE INDEX "SalaryAdvance_companyId_employeeId_status_idx" ON "SalaryAdvance"("companyId", "employeeId", "status");
CREATE INDEX "DriverRate_companyId_rateType_isActive_idx" ON "DriverRate"("companyId", "rateType", "isActive");
CREATE INDEX "DriverTripPayrollInput_companyId_employeeId_period_approved_idx" ON "DriverTripPayrollInput"("companyId", "employeeId", "period", "approved");
CREATE INDEX "PayrollOvertimeInput_companyId_employeeId_period_idx" ON "PayrollOvertimeInput"("companyId", "employeeId", "period");
CREATE INDEX "PayrollPeriod_companyId_idx" ON "PayrollPeriod"("companyId");
CREATE INDEX "PayrollRun_companyId_status_idx" ON "PayrollRun"("companyId", "status");
CREATE INDEX "PayrollRun_periodId_idx" ON "PayrollRun"("periodId");
CREATE INDEX "PayrollRunEmployee_companyId_employeeId_idx" ON "PayrollRunEmployee"("companyId", "employeeId");
CREATE INDEX "PayrollEarning_runEmployeeId_idx" ON "PayrollEarning"("runEmployeeId");
CREATE INDEX "PayrollDeduction_runEmployeeId_idx" ON "PayrollDeduction"("runEmployeeId");
CREATE INDEX "PayrollEmployerContribution_runEmployeeId_idx" ON "PayrollEmployerContribution"("runEmployeeId");
CREATE INDEX "PayrollException_payrollRunId_severity_idx" ON "PayrollException"("payrollRunId", "severity");
CREATE INDEX "PayrollApproval_payrollRunId_stage_idx" ON "PayrollApproval"("payrollRunId", "stage");
CREATE INDEX "Payslip_companyId_employeeId_idx" ON "Payslip"("companyId", "employeeId");
CREATE INDEX "Payslip_payrollRunId_idx" ON "Payslip"("payrollRunId");
CREATE INDEX "PayrollPaymentBatch_companyId_payrollRunId_idx" ON "PayrollPaymentBatch"("companyId", "payrollRunId");
CREATE INDEX "PayrollPaymentInstruction_batchId_idx" ON "PayrollPaymentInstruction"("batchId");
CREATE INDEX "PayrollLiability_companyId_payrollRunId_idx" ON "PayrollLiability"("companyId", "payrollRunId");
CREATE INDEX "PayrollRemittance_companyId_type_status_idx" ON "PayrollRemittance"("companyId", "type", "status");
CREATE INDEX "PayrollJournalLine_journalId_idx" ON "PayrollJournalLine"("journalId");

-- AddForeignKey
ALTER TABLE "PayrollTaxBand" ADD CONSTRAINT "PayrollTaxBand_taxRuleId_fkey" FOREIGN KEY ("taxRuleId") REFERENCES "PayrollTaxRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeePayrollProfile" ADD CONSTRAINT "EmployeePayrollProfile_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeePayrollCategory" ADD CONSTRAINT "EmployeePayrollCategory_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeSalaryStructure" ADD CONSTRAINT "EmployeeSalaryStructure_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeSalaryComponent" ADD CONSTRAINT "EmployeeSalaryComponent_salaryStructureId_fkey" FOREIGN KEY ("salaryStructureId") REFERENCES "EmployeeSalaryStructure"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeIdentityRecord" ADD CONSTRAINT "EmployeeIdentityRecord_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeNameVariation" ADD CONSTRAINT "EmployeeNameVariation_identityRecordId_fkey" FOREIGN KEY ("identityRecordId") REFERENCES "EmployeeIdentityRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeLoan" ADD CONSTRAINT "EmployeeLoan_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoanRepayment" ADD CONSTRAINT "LoanRepayment_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "EmployeeLoan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalaryAdvance" ADD CONSTRAINT "SalaryAdvance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DriverTripPayrollInput" ADD CONSTRAINT "DriverTripPayrollInput_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollRunEmployee" ADD CONSTRAINT "PayrollRunEmployee_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollRunEmployee" ADD CONSTRAINT "PayrollRunEmployee_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollEarning" ADD CONSTRAINT "PayrollEarning_runEmployeeId_fkey" FOREIGN KEY ("runEmployeeId") REFERENCES "PayrollRunEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollDeduction" ADD CONSTRAINT "PayrollDeduction_runEmployeeId_fkey" FOREIGN KEY ("runEmployeeId") REFERENCES "PayrollRunEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollEmployerContribution" ADD CONSTRAINT "PayrollEmployerContribution_runEmployeeId_fkey" FOREIGN KEY ("runEmployeeId") REFERENCES "PayrollRunEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollException" ADD CONSTRAINT "PayrollException_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollApproval" ADD CONSTRAINT "PayrollApproval_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollPaymentInstruction" ADD CONSTRAINT "PayrollPaymentInstruction_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PayrollPaymentBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollJournalLine" ADD CONSTRAINT "PayrollJournalLine_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "PayrollJournal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable: extend EmployeeBankAccount with payroll verification fields
ALTER TABLE "EmployeeBankAccount"
  ADD COLUMN "companyId" TEXT,
  ADD COLUMN "bankCode" TEXT,
  ADD COLUMN "branchCode" TEXT,
  ADD COLUMN "accountType" TEXT,
  ADD COLUMN "paymentMethod" "PayrollPaymentMethod" NOT NULL DEFAULT 'BANK_TRANSFER',
  ADD COLUMN "mobileProvider" TEXT,
  ADD COLUMN "mobileNumber" TEXT,
  ADD COLUMN "mobileRegisteredName" TEXT,
  ADD COLUMN "verificationStatus" "BankVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN "verifiedById" TEXT,
  ADD COLUMN "verifiedAt" TIMESTAMP(3),
  ADD COLUMN "supportingDocUrl" TEXT,
  ADD COLUMN "rejectionReason" TEXT,
  ADD COLUMN "effectiveFrom" TIMESTAMP(3),
  ADD COLUMN "effectiveTo" TIMESTAMP(3),
  ADD COLUMN "changedNearPayroll" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "EmployeeBankAccount_companyId_idx" ON "EmployeeBankAccount"("companyId");
