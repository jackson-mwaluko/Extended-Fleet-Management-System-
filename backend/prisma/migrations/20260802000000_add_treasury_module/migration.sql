-- Migration: add_treasury_module
-- Adds the multi-tenant Treasury Management module (Module 20).
-- Access is grant-based (TreasuryAccessGrant), mirroring Payroll.

-- Extend the notification enum
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'TREASURY';

-- CreateEnum
CREATE TYPE "PaymentSourceModule" AS ENUM ('TREASURY', 'PAYROLL', 'PROCUREMENT', 'HR', 'FLEET', 'ICT', 'ASSETS', 'EXPENSE', 'STATUTORY', 'INTERCOMPANY', 'OTHER');
CREATE TYPE "PaymentMethodType" AS ENUM ('BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'CASH', 'INTERNAL_TRANSFER', 'INTERNATIONAL_TRANSFER', 'DIRECT_DEBIT', 'STANDING_ORDER', 'OTHER');
CREATE TYPE "PaymentPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT', 'CRITICAL');
CREATE TYPE "PaymentRequestStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING_FINANCE_MANAGER', 'RETURNED_BY_FINANCE', 'PENDING_GENERAL_MANAGER', 'RETURNED_BY_GM', 'PENDING_FINAL_APPROVAL', 'RETURNED_BY_FINAL_APPROVER', 'APPROVED', 'SENT_TO_TREASURY', 'IN_TREASURY_REVIEW', 'PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION', 'READY_FOR_PAYMENT', 'PROCESSING_PAYMENT', 'PARTIALLY_PAID', 'PAID', 'PAYMENT_FAILED', 'REJECTED', 'RETURNED', 'CANCELLED', 'REVERSAL_REQUESTED', 'REVERSED', 'CLOSED');
CREATE TYPE "PaymentApprovalStage" AS ENUM ('FINANCE_MANAGER', 'GENERAL_MANAGER', 'FINAL_APPROVAL', 'TREASURY_VERIFICATION');
CREATE TYPE "PaymentApprovalMode" AS ENUM ('ANY_ONE', 'BOTH_REQUIRED', 'GCFO_ONLY', 'GCEO_ONLY', 'GCFO_THEN_GCEO');
CREATE TYPE "PaymentApprovalDecision" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'ON_HOLD');
CREATE TYPE "BeneficiaryType" AS ENUM ('SUPPLIER', 'EMPLOYEE', 'GOVERNMENT_AUTHORITY', 'BANK', 'INSURANCE_COMPANY', 'INTERCOMPANY', 'CUSTOMER_REFUND', 'CONTRACTOR', 'CONSULTANT', 'OTHER');
CREATE TYPE "BeneficiaryVerificationStatus" AS ENUM ('UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED');
CREATE TYPE "BankAccountType" AS ENUM ('CURRENT', 'SAVINGS', 'PAYROLL', 'PETTY_CASH', 'COLLECTION', 'LOAN', 'FIXED_DEPOSIT', 'FOREIGN_CURRENCY', 'MOBILE_MONEY');
CREATE TYPE "SupportingDocStatus" AS ENUM ('MISSING', 'UPLOADED', 'UNDER_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED', 'NOT_REQUIRED');
CREATE TYPE "TreasuryReversalStatus" AS ENUM ('REQUESTED', 'UNDER_APPROVAL', 'APPROVED', 'RECORDED', 'REJECTED', 'CANCELLED');

-- TreasuryAccessGrant
CREATE TABLE "TreasuryAccessGrant" (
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
    CONSTRAINT "TreasuryAccessGrant_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TreasuryAccessGrant_userId_isActive_idx" ON "TreasuryAccessGrant"("userId", "isActive");
CREATE INDEX "TreasuryAccessGrant_companyId_idx" ON "TreasuryAccessGrant"("companyId");
CREATE INDEX "TreasuryAccessGrant_permission_idx" ON "TreasuryAccessGrant"("permission");

-- TreasuryConfiguration
CREATE TABLE "TreasuryConfiguration" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "baseCurrency" TEXT NOT NULL DEFAULT 'TZS',
    "finalApprovalMode" "PaymentApprovalMode" NOT NULL DEFAULT 'ANY_ONE',
    "requireGeneralManager" BOOLEAN NOT NULL DEFAULT true,
    "requireFinanceManager" BOOLEAN NOT NULL DEFAULT true,
    "enforceSeparationOfDuties" BOOLEAN NOT NULL DEFAULT true,
    "requireVerification" BOOLEAN NOT NULL DEFAULT true,
    "lowBalanceThreshold" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "payrollSkipApprovalChain" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TreasuryConfiguration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TreasuryConfiguration_companyId_key" ON "TreasuryConfiguration"("companyId");

-- TreasuryApprovalRule
CREATE TABLE "TreasuryApprovalRule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "minAmount" DECIMAL(18,2),
    "maxAmount" DECIMAL(18,2),
    "categoryId" TEXT,
    "sourceModule" "PaymentSourceModule",
    "departmentId" TEXT,
    "stages" JSONB NOT NULL,
    "finalMode" "PaymentApprovalMode" NOT NULL DEFAULT 'ANY_ONE',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TreasuryApprovalRule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TreasuryApprovalRule_companyId_isActive_idx" ON "TreasuryApprovalRule"("companyId", "isActive");

-- Bank + BankBranch
CREATE TABLE "Bank" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "swiftCode" TEXT,
    "bankCode" TEXT,
    "country" TEXT NOT NULL DEFAULT 'TZ',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Bank_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Bank_name_country_key" ON "Bank"("name", "country");

CREATE TABLE "BankBranch" (
    "id" TEXT NOT NULL,
    "bankId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "branchCode" TEXT,
    "swiftCode" TEXT,
    "address" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "BankBranch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BankBranch_bankId_idx" ON "BankBranch"("bankId");

-- BankAccount + BankAccountBalance
CREATE TABLE "BankAccount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT,
    "bankId" TEXT NOT NULL,
    "bankBranchId" TEXT,
    "accountName" TEXT NOT NULL,
    "accountNumber" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "accountType" "BankAccountType" NOT NULL DEFAULT 'CURRENT',
    "purpose" TEXT,
    "openingDate" TIMESTAMP(3),
    "closingDate" TIMESTAMP(3),
    "currentBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "availableBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "ledgerBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "minimumBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "overdraftLimit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "signatories" JSONB,
    "confidentialityLevel" TEXT NOT NULL DEFAULT 'STANDARD',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BankAccount_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BankAccount_companyId_isActive_idx" ON "BankAccount"("companyId", "isActive");
CREATE INDEX "BankAccount_bankId_idx" ON "BankAccount"("bankId");

CREATE TABLE "BankAccountBalance" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "asOfDate" DATE NOT NULL,
    "currentBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "availableBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BankAccountBalance_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BankAccountBalance_bankAccountId_asOfDate_idx" ON "BankAccountBalance"("bankAccountId", "asOfDate");

-- Beneficiary + BeneficiaryBankAccount
CREATE TABLE "Beneficiary" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "type" "BeneficiaryType" NOT NULL DEFAULT 'SUPPLIER',
    "name" TEXT NOT NULL,
    "legalName" TEXT,
    "tradingName" TEXT,
    "tin" TEXT,
    "registrationNumber" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "taxStatus" TEXT,
    "withholdingTaxStatus" TEXT,
    "verificationStatus" "BeneficiaryVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "riskRating" TEXT NOT NULL DEFAULT 'LOW',
    "blacklisted" BOOLEAN NOT NULL DEFAULT false,
    "employeeId" TEXT,
    "linkedCompanyId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Beneficiary_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Beneficiary_companyId_type_isActive_idx" ON "Beneficiary"("companyId", "type", "isActive");
CREATE INDEX "Beneficiary_companyId_name_idx" ON "Beneficiary"("companyId", "name");

CREATE TABLE "BeneficiaryBankAccount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "beneficiaryId" TEXT NOT NULL,
    "bankName" TEXT,
    "bankCode" TEXT,
    "branchName" TEXT,
    "branchCode" TEXT,
    "swiftCode" TEXT,
    "accountName" TEXT NOT NULL,
    "accountNumber" TEXT,
    "mobileNumber" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "verificationStatus" "BankVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "lastChangedById" TEXT,
    "lastChangedAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BeneficiaryBankAccount_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BeneficiaryBankAccount_beneficiaryId_isActive_idx" ON "BeneficiaryBankAccount"("beneficiaryId", "isActive");

-- PaymentCategory
CREATE TABLE "PaymentCategory" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sourceModule" "PaymentSourceModule" NOT NULL DEFAULT 'OTHER',
    "requiredDocuments" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentCategory_companyId_code_key" ON "PaymentCategory"("companyId", "code");

-- PaymentRequest
CREATE TABLE "PaymentRequest" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT,
    "siteId" TEXT,
    "departmentId" TEXT,
    "costCentreId" TEXT,
    "projectId" TEXT,
    "sourceModule" "PaymentSourceModule" NOT NULL DEFAULT 'TREASURY',
    "sourceRecordType" TEXT,
    "sourceRecordId" TEXT,
    "idempotencyKey" TEXT,
    "requesterId" TEXT,
    "categoryId" TEXT,
    "beneficiaryId" TEXT,
    "beneficiaryType" "BeneficiaryType",
    "beneficiaryBankAccountId" TEXT,
    "description" TEXT NOT NULL,
    "businessJustification" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "baseCurrency" TEXT NOT NULL DEFAULT 'TZS',
    "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "exchangeRateDate" TIMESTAMP(3),
    "exchangeRateSource" TEXT,
    "amountBeforeTax" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paidAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "outstandingAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paymentMethod" "PaymentMethodType" NOT NULL DEFAULT 'BANK_TRANSFER',
    "bankAccountId" TEXT,
    "mobileMoneyNumber" TEXT,
    "dueDate" TIMESTAMP(3),
    "priority" "PaymentPriority" NOT NULL DEFAULT 'NORMAL',
    "budgetReference" TEXT,
    "invoiceNumber" TEXT,
    "invoiceDate" TIMESTAMP(3),
    "purchaseOrderNumber" TEXT,
    "contractReference" TEXT,
    "payrollReference" TEXT,
    "status" "PaymentRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "currentStage" "PaymentApprovalStage",
    "assignedTreasuryOfficerId" TEXT,
    "documentStatus" "SupportingDocStatus" NOT NULL DEFAULT 'MISSING',
    "riskFlags" JSONB,
    "paymentReference" TEXT,
    "paymentDate" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaymentRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentRequest_number_key" ON "PaymentRequest"("number");
CREATE UNIQUE INDEX "PaymentRequest_idempotencyKey_key" ON "PaymentRequest"("idempotencyKey");
CREATE INDEX "PaymentRequest_companyId_status_idx" ON "PaymentRequest"("companyId", "status");
CREATE INDEX "PaymentRequest_companyId_sourceModule_idx" ON "PaymentRequest"("companyId", "sourceModule");
CREATE INDEX "PaymentRequest_beneficiaryId_idx" ON "PaymentRequest"("beneficiaryId");
CREATE INDEX "PaymentRequest_dueDate_idx" ON "PaymentRequest"("dueDate");

-- PaymentRequestItem
CREATE TABLE "PaymentRequestItem" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "unitPrice" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "costCentreId" TEXT,
    "projectId" TEXT,
    CONSTRAINT "PaymentRequestItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentRequestItem_requestId_idx" ON "PaymentRequestItem"("requestId");

-- PaymentApproval
CREATE TABLE "PaymentApproval" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "stage" "PaymentApprovalStage" NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "mode" "PaymentApprovalMode" NOT NULL DEFAULT 'ANY_ONE',
    "decision" "PaymentApprovalDecision" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedByRole" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "delegatedFromId" TEXT,
    "ipAddress" TEXT,
    "device" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentApproval_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentApproval_requestId_stage_idx" ON "PaymentApproval"("requestId", "stage");

-- PaymentStatusHistory
CREATE TABLE "PaymentStatusHistory" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "previousStatus" "PaymentRequestStatus",
    "newStatus" "PaymentRequestStatus" NOT NULL,
    "action" TEXT NOT NULL,
    "userId" TEXT,
    "userRole" TEXT,
    "comment" TEXT,
    "ipAddress" TEXT,
    "device" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentStatusHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentStatusHistory_requestId_idx" ON "PaymentStatusHistory"("requestId");

-- PaymentComment
CREATE TABLE "PaymentComment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "userId" TEXT,
    "userRole" TEXT,
    "body" TEXT NOT NULL,
    "isInternal" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentComment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentComment_requestId_idx" ON "PaymentComment"("requestId");

-- PaymentSupportingDocument
CREATE TABLE "PaymentSupportingDocument" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileUrl" TEXT,
    "fileKey" TEXT,
    "status" "SupportingDocStatus" NOT NULL DEFAULT 'UPLOADED',
    "required" BOOLEAN NOT NULL DEFAULT false,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentSupportingDocument_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentSupportingDocument_requestId_status_idx" ON "PaymentSupportingDocument"("requestId", "status");

-- PaymentExecution
CREATE TABLE "PaymentExecution" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "paymentDate" TIMESTAMP(3) NOT NULL,
    "paidAmount" DECIMAL(18,2) NOT NULL,
    "method" "PaymentMethodType" NOT NULL,
    "bankReference" TEXT,
    "transactionReference" TEXT,
    "mobileMoneyReference" TEXT,
    "chequeNumber" TEXT,
    "bankCharges" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'SUCCESS',
    "receiptUrl" TEXT,
    "receiptKey" TEXT,
    "paidById" TEXT,
    "verifiedById" TEXT,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentExecution_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentExecution_requestId_idx" ON "PaymentExecution"("requestId");
CREATE INDEX "PaymentExecution_companyId_paymentDate_idx" ON "PaymentExecution"("companyId", "paymentDate");

-- PaymentReversal
CREATE TABLE "PaymentReversal" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "executionId" TEXT,
    "requestedById" TEXT,
    "reason" TEXT NOT NULL,
    "reasonCode" TEXT,
    "amountToReverse" DECIMAL(18,2) NOT NULL,
    "fullReversal" BOOLEAN NOT NULL DEFAULT true,
    "status" "TreasuryReversalStatus" NOT NULL DEFAULT 'REQUESTED',
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "bankReference" TEXT,
    "reversalDate" TIMESTAMP(3),
    "recordedById" TEXT,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaymentReversal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentReversal_number_key" ON "PaymentReversal"("number");
CREATE INDEX "PaymentReversal_companyId_status_idx" ON "PaymentReversal"("companyId", "status");
CREATE INDEX "PaymentReversal_requestId_idx" ON "PaymentReversal"("requestId");

-- PayrollPaymentRequest (bridge)
CREATE TABLE "PayrollPaymentRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "paymentRequestId" TEXT,
    "payrollPeriod" TEXT,
    "payrollReference" TEXT,
    "employeeCount" INTEGER NOT NULL DEFAULT 0,
    "totalGross" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalDeductions" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalNet" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalEmployerContrib" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "approvalReference" TEXT,
    "treasuryStatus" "PaymentRequestStatus" NOT NULL DEFAULT 'SENT_TO_TREASURY',
    "paymentDate" TIMESTAMP(3),
    "paidAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "outstandingAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollPaymentRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PayrollPaymentRequest_payrollRunId_key" ON "PayrollPaymentRequest"("payrollRunId");
CREATE UNIQUE INDEX "PayrollPaymentRequest_paymentRequestId_key" ON "PayrollPaymentRequest"("paymentRequestId");
CREATE INDEX "PayrollPaymentRequest_companyId_treasuryStatus_idx" ON "PayrollPaymentRequest"("companyId", "treasuryStatus");

-- Foreign keys
ALTER TABLE "BankBranch" ADD CONSTRAINT "BankBranch_bankId_fkey" FOREIGN KEY ("bankId") REFERENCES "Bank"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_bankId_fkey" FOREIGN KEY ("bankId") REFERENCES "Bank"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BankAccountBalance" ADD CONSTRAINT "BankAccountBalance_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BeneficiaryBankAccount" ADD CONSTRAINT "BeneficiaryBankAccount_beneficiaryId_fkey" FOREIGN KEY ("beneficiaryId") REFERENCES "Beneficiary"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "PaymentCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_beneficiaryId_fkey" FOREIGN KEY ("beneficiaryId") REFERENCES "Beneficiary"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PaymentRequestItem" ADD CONSTRAINT "PaymentRequestItem_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentApproval" ADD CONSTRAINT "PaymentApproval_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentStatusHistory" ADD CONSTRAINT "PaymentStatusHistory_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentComment" ADD CONSTRAINT "PaymentComment_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentSupportingDocument" ADD CONSTRAINT "PaymentSupportingDocument_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentExecution" ADD CONSTRAINT "PaymentExecution_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentReversal" ADD CONSTRAINT "PaymentReversal_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
