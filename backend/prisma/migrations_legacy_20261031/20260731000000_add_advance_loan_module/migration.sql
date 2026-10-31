-- Migration: add_advance_loan_module
-- Adds the multi-tenant Payroll Management module (Module 17).

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'GCEO';
ALTER TYPE "Role" ADD VALUE 'GCFO';
ALTER TYPE "Role" ADD VALUE 'GENERAL_MANAGER';
ALTER TYPE "Role" ADD VALUE 'FINANCE_MANAGER';
ALTER TYPE "Role" ADD VALUE 'HR_MANAGER';
ALTER TYPE "Role" ADD VALUE 'TREASURY';
ALTER TYPE "LoanStatus" ADD VALUE 'DRAFT';
ALTER TYPE "LoanStatus" ADD VALUE 'SUBMITTED';
ALTER TYPE "LoanStatus" ADD VALUE 'PENDING_APPROVAL';
ALTER TYPE "LoanStatus" ADD VALUE 'APPROVED';
ALTER TYPE "LoanStatus" ADD VALUE 'REJECTED';
ALTER TYPE "LoanStatus" ADD VALUE 'RETURNED';
ALTER TYPE "LoanStatus" ADD VALUE 'DISBURSED';
ALTER TYPE "LoanStatus" ADD VALUE 'PARTIALLY_REPAID';

-- CreateEnum
CREATE TYPE "SalaryAdvanceStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINANCE', 'PENDING_FINAL_APPROVAL', 'APPROVED', 'REJECTED', 'RETURNED', 'DISBURSED', 'PARTIALLY_RECOVERED', 'FULLY_RECOVERED', 'CANCELLED', 'WRITTEN_OFF');
CREATE TYPE "AdvanceApprovalStage" AS ENUM ('MANAGER', 'HR', 'FINANCE', 'FINAL');
CREATE TYPE "AdvanceApprovalDecision" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED');
CREATE TYPE "AdvanceRecoveryType" AS ENUM ('ONE_TIME', 'MULTIPLE');
CREATE TYPE "InsufficientNetRule" AS ENUM ('DEDUCT_PARTIAL', 'CARRY_FORWARD', 'RAISE_EXCEPTION', 'REQUIRE_APPROVAL', 'PREVENT_FINALIZATION');
CREATE TYPE "LoanApprovalStage" AS ENUM ('MANAGER', 'HR', 'FINANCE', 'FINAL');
CREATE TYPE "LoanScheduleStatus" AS ENUM ('PENDING', 'PARTIAL', 'PAID', 'WAIVED');
CREATE TYPE "GuarantorType" AS ENUM ('INTERNAL_EMPLOYEE', 'EXTERNAL');

-- CreateTable
CREATE TABLE "EmployeeLoanType" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "interestMethod" "LoanType" NOT NULL DEFAULT 'INTEREST_FREE',
    "defaultInterestRate" DECIMAL(9, 4) NOT NULL DEFAULT 0,
    "maxPrincipal" DECIMAL(15, 2),
    "maxInstallments" INTEGER,
    "processingFeePercent" DECIMAL(9, 4) NOT NULL DEFAULT 0,
    "processingFeeFixed" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "minServiceMonths" INTEGER NOT NULL DEFAULT 0,
    "requiresGuarantor" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EmployeeLoanType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeLoanSchedule" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "period" TEXT NOT NULL,
    "dueDate" TIMESTAMP(3),
    "openingBalance" DECIMAL(15, 2) NOT NULL,
    "principalDue" DECIMAL(15, 2) NOT NULL,
    "interestDue" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "feeDue" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "totalDue" DECIMAL(15, 2) NOT NULL,
    "closingBalance" DECIMAL(15, 2) NOT NULL,
    "paidAmount" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "status" "LoanScheduleStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),
    CONSTRAINT "EmployeeLoanSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoanApproval" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "stage" "LoanApprovalStage" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "decision" "AdvanceApprovalDecision" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LoanApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoanGuarantor" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "type" "GuarantorType" NOT NULL DEFAULT 'INTERNAL_EMPLOYEE',
    "employeeId" TEXT,
    "name" TEXT NOT NULL,
    "nationalId" TEXT,
    "phone" TEXT,
    "relationship" TEXT,
    "guaranteedAmount" DECIMAL(15, 2),
    "consentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LoanGuarantor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoanDocument" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "docType" TEXT,
    "uploadedById" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LoanDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryAdvancePolicy" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "maxPercentBasic" DECIMAL(9, 4),
    "maxPercentNet" DECIMAL(9, 4),
    "maxFixedAmount" DECIMAL(15, 2),
    "minServiceMonths" INTEGER NOT NULL DEFAULT 0,
    "maxAdvancesPerYear" INTEGER NOT NULL DEFAULT 0,
    "waitingPeriodDays" INTEGER NOT NULL DEFAULT 0,
    "allowDuringProbation" BOOLEAN NOT NULL DEFAULT false,
    "allowWithOutstanding" BOOLEAN NOT NULL DEFAULT false,
    "allowDuringNotice" BOOLEAN NOT NULL DEFAULT false,
    "minRemainingNet" DECIMAL(15, 2),
    "allowOneTimeRecovery" BOOLEAN NOT NULL DEFAULT true,
    "allowMultiPeriodRecovery" BOOLEAN NOT NULL DEFAULT true,
    "maxRecoveryPeriods" INTEGER NOT NULL DEFAULT 6,
    "adminFeePercent" DECIMAL(9, 4) NOT NULL DEFAULT 0,
    "adminFeeFixed" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "requireManager" BOOLEAN NOT NULL DEFAULT true,
    "requireHr" BOOLEAN NOT NULL DEFAULT true,
    "requireFinance" BOOLEAN NOT NULL DEFAULT true,
    "gceoThreshold" DECIMAL(15, 2),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SalaryAdvancePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryAdvanceRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "policyId" TEXT,
    "requestedAmount" DECIMAL(15, 2) NOT NULL,
    "approvedAmount" DECIMAL(15, 2),
    "reason" TEXT,
    "recoveryType" "AdvanceRecoveryType" NOT NULL DEFAULT 'MULTIPLE',
    "preferredRecoveryPeriods" INTEGER NOT NULL DEFAULT 1,
    "numberOfInstallments" INTEGER NOT NULL DEFAULT 1,
    "installment" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "adminFee" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "netDisbursed" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "firstRecoveryPeriod" TEXT,
    "lastRecoveryPeriod" TEXT,
    "recovered" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "outstanding" DECIMAL(15, 2) NOT NULL DEFAULT 0,
    "status" "SalaryAdvanceStatus" NOT NULL DEFAULT 'DRAFT',
    "currentSalarySnapshot" DECIMAL(15, 2),
    "estimatedNetSnapshot" DECIMAL(15, 2),
    "maxEligibleSnapshot" DECIMAL(15, 2),
    "existingOutstandingSnapshot" DECIMAL(15, 2),
    "remainingNetSnapshot" DECIMAL(15, 2),
    "requiresGceo" BOOLEAN NOT NULL DEFAULT false,
    "submittedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "disbursedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SalaryAdvanceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryAdvanceApproval" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "stage" "AdvanceApprovalStage" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "decision" "AdvanceApprovalDecision" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalaryAdvanceApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryAdvanceDisbursement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'BANK_TRANSFER',
    "reference" TEXT,
    "amount" DECIMAL(15, 2) NOT NULL,
    "bankAccountId" TEXT,
    "disbursedById" TEXT,
    "disbursedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    CONSTRAINT "SalaryAdvanceDisbursement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryAdvanceRecovery" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "payrollRunId" TEXT,
    "period" TEXT NOT NULL,
    "amount" DECIMAL(15, 2) NOT NULL,
    "balanceAfter" DECIMAL(15, 2) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'PAYROLL',
    "recordedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalaryAdvanceRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryAdvanceDocument" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "docType" TEXT,
    "uploadedById" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalaryAdvanceDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (unique)
CREATE UNIQUE INDEX "EmployeeLoanSchedule_loanId_sequence_key" ON "EmployeeLoanSchedule"("loanId", "sequence");
CREATE UNIQUE INDEX "SalaryAdvanceRequest_reference_key" ON "SalaryAdvanceRequest"("reference");
CREATE UNIQUE INDEX "SalaryAdvanceDisbursement_requestId_key" ON "SalaryAdvanceDisbursement"("requestId");

-- CreateIndex
CREATE INDEX "EmployeeLoanType_companyId_isActive_idx" ON "EmployeeLoanType"("companyId", "isActive");
CREATE INDEX "EmployeeLoanSchedule_loanId_period_idx" ON "EmployeeLoanSchedule"("loanId", "period");
CREATE INDEX "LoanApproval_loanId_stage_idx" ON "LoanApproval"("loanId", "stage");
CREATE INDEX "LoanGuarantor_loanId_idx" ON "LoanGuarantor"("loanId");
CREATE INDEX "LoanDocument_loanId_idx" ON "LoanDocument"("loanId");
CREATE INDEX "SalaryAdvancePolicy_companyId_isActive_idx" ON "SalaryAdvancePolicy"("companyId", "isActive");
CREATE INDEX "SalaryAdvanceRequest_companyId_employeeId_status_idx" ON "SalaryAdvanceRequest"("companyId", "employeeId", "status");
CREATE INDEX "SalaryAdvanceRequest_companyId_status_idx" ON "SalaryAdvanceRequest"("companyId", "status");
CREATE INDEX "SalaryAdvanceApproval_requestId_stage_idx" ON "SalaryAdvanceApproval"("requestId", "stage");
CREATE INDEX "SalaryAdvanceDisbursement_companyId_idx" ON "SalaryAdvanceDisbursement"("companyId");
CREATE INDEX "SalaryAdvanceRecovery_requestId_period_idx" ON "SalaryAdvanceRecovery"("requestId", "period");
CREATE INDEX "SalaryAdvanceDocument_requestId_idx" ON "SalaryAdvanceDocument"("requestId");

-- AddForeignKey
ALTER TABLE "EmployeeLoanSchedule" ADD CONSTRAINT "EmployeeLoanSchedule_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "EmployeeLoan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoanApproval" ADD CONSTRAINT "LoanApproval_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "EmployeeLoan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoanGuarantor" ADD CONSTRAINT "LoanGuarantor_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "EmployeeLoan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoanGuarantor" ADD CONSTRAINT "LoanGuarantor_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoanDocument" ADD CONSTRAINT "LoanDocument_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "EmployeeLoan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalaryAdvanceRequest" ADD CONSTRAINT "SalaryAdvanceRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalaryAdvanceApproval" ADD CONSTRAINT "SalaryAdvanceApproval_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "SalaryAdvanceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalaryAdvanceDisbursement" ADD CONSTRAINT "SalaryAdvanceDisbursement_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "SalaryAdvanceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalaryAdvanceRecovery" ADD CONSTRAINT "SalaryAdvanceRecovery_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "SalaryAdvanceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalaryAdvanceDocument" ADD CONSTRAINT "SalaryAdvanceDocument_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "SalaryAdvanceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable: extend EmployeeLoan with rich loan-product fields
ALTER TABLE "EmployeeLoan"
  ADD COLUMN "loanTypeId" TEXT,
  ADD COLUMN "processingFee" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN "numberOfInstallments" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "totalInterest" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN "totalPayable" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN "reason" TEXT,
  ADD COLUMN "submittedAt" TIMESTAMP(3),
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "disbursedById" TEXT,
  ADD COLUMN "settledAt" TIMESTAMP(3),
  ADD COLUMN "writtenOffAt" TIMESTAMP(3),
  ADD COLUMN "rescheduledFromId" TEXT;
ALTER TABLE "EmployeeLoan" ALTER COLUMN "status" SET DEFAULT 'DRAFT';
ALTER TABLE "EmployeeLoan" ADD CONSTRAINT "EmployeeLoan_loanTypeId_fkey" FOREIGN KEY ("loanTypeId") REFERENCES "EmployeeLoanType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: extend LoanRepayment (serves as EmployeeLoanRepayment ledger)
ALTER TABLE "LoanRepayment"
  ADD COLUMN "scheduleId" TEXT,
  ADD COLUMN "principalPortion" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN "interestPortion" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN "feePortion" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN "method" TEXT,
  ADD COLUMN "recordedById" TEXT,
  ADD COLUMN "notes" TEXT;

-- AlterTable: insufficient-net handling rule on PayrollConfiguration
ALTER TABLE "PayrollConfiguration"
  ADD COLUMN "insufficientNetRule" "InsufficientNetRule" NOT NULL DEFAULT 'DEDUCT_PARTIAL';
