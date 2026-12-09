-- Phase 4: payroll integrations with fleet (fuel loss, fines, driver days,
-- trip allowances) and Finance (journal, statutory payables, net pay).

-- Deductions raised from a driver fine
ALTER TABLE "EmployeeDeductionAssignment" ADD COLUMN IF NOT EXISTS "sourceType" TEXT;
ALTER TABLE "EmployeeDeductionAssignment" ADD COLUMN IF NOT EXISTS "sourceId" TEXT;
CREATE INDEX IF NOT EXISTS "EmployeeDeductionAssignment_sourceType_sourceId_idx" ON "EmployeeDeductionAssignment"("sourceType", "sourceId");

-- Statutory liabilities become payables Finance pays
ALTER TABLE "PayrollLiability" ADD COLUMN IF NOT EXISTS "periodCode" TEXT;
ALTER TABLE "PayrollLiability" ADD COLUMN IF NOT EXISTS "payee" TEXT;
ALTER TABLE "PayrollLiability" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'TZS';
ALTER TABLE "PayrollLiability" ADD COLUMN IF NOT EXISTS "dueDate" TIMESTAMP(3);
ALTER TABLE "PayrollLiability" ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3);
ALTER TABLE "PayrollLiability" ADD COLUMN IF NOT EXISTS "accountId" TEXT;
ALTER TABLE "PayrollLiability" ADD COLUMN IF NOT EXISTS "paymentReference" TEXT;
ALTER TABLE "PayrollLiability" ADD COLUMN IF NOT EXISTS "paidById" TEXT;
ALTER TABLE "PayrollLiability" ADD COLUMN IF NOT EXISTS "cashTransactionId" TEXT;
CREATE INDEX IF NOT EXISTS "PayrollLiability_companyId_status_dueDate_idx" ON "PayrollLiability"("companyId", "status", "dueDate");

-- Net pay batches paid from a Finance account
ALTER TABLE "PayrollPaymentBatch" ADD COLUMN IF NOT EXISTS "accountId" TEXT;
ALTER TABLE "PayrollPaymentBatch" ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3);
ALTER TABLE "PayrollPaymentBatch" ADD COLUMN IF NOT EXISTS "paidById" TEXT;
ALTER TABLE "PayrollPaymentBatch" ADD COLUMN IF NOT EXISTS "paymentReference" TEXT;
ALTER TABLE "PayrollPaymentBatch" ADD COLUMN IF NOT EXISTS "cashTransactionId" TEXT;

-- Reversal stamp (the Finance journal posts the reversal on this date)
ALTER TABLE "PayrollRun" ADD COLUMN IF NOT EXISTS "reversedAt" TIMESTAMP(3);
ALTER TABLE "PayrollRun" ADD COLUMN IF NOT EXISTS "reversedById" TEXT;

-- Journal currency and posting date
ALTER TABLE "PayrollJournal" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'TZS';
ALTER TABLE "PayrollJournal" ADD COLUMN IF NOT EXISTS "postingDate" TIMESTAMP(3);

-- Driver payroll cost by truck
CREATE TABLE IF NOT EXISTS "PayrollCostAllocation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "driverId" TEXT,
    "vehicleId" TEXT,
    "periodCode" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "periodDays" INTEGER NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "postingDate" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollCostAllocation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PayrollCostAllocation_companyId_postingDate_idx" ON "PayrollCostAllocation"("companyId", "postingDate");
CREATE INDEX IF NOT EXISTS "PayrollCostAllocation_payrollRunId_idx" ON "PayrollCostAllocation"("payrollRunId");
CREATE INDEX IF NOT EXISTS "PayrollCostAllocation_vehicleId_postingDate_idx" ON "PayrollCostAllocation"("vehicleId", "postingDate");
