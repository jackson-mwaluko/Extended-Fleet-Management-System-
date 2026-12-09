-- Payroll engine (HR module phase 3): residency and secondary-employment PAYE,
-- HESLB rate override, health insurance, deduction assignments, run scope,
-- deduction sources, rounding and a cap on voluntary deductions. Then the
-- Tanzania mainland statutory templates (companyId NULL), each inserted only
-- when no global rule of that kind exists yet.

-- AlterTable
ALTER TABLE "PayrollConfiguration" ADD COLUMN     "wcfExempt" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "maxDeductionPercent" DECIMAL(5,2),
ADD COLUMN     "roundingMode" TEXT NOT NULL DEFAULT 'ROUND_2';

-- AlterTable
ALTER TABLE "PayrollStatutoryRule" ADD COLUMN     "variant" TEXT;

-- AlterTable
ALTER TABLE "EmployeePayrollProfile" ADD COLUMN     "heslbRate" DECIMAL(9,4),
ADD COLUMN     "taxResidency" TEXT NOT NULL DEFAULT 'RESIDENT',
ADD COLUMN     "employmentType" TEXT NOT NULL DEFAULT 'PRIMARY',
ADD COLUMN     "healthInsuranceApplicable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "healthInsuranceScheme" TEXT;

-- AlterTable
ALTER TABLE "PayrollRun" ADD COLUMN     "departmentId" TEXT,
ADD COLUMN     "employeeIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "PayrollDeduction" ADD COLUMN     "sourceType" TEXT,
ADD COLUMN     "sourceId" TEXT;

-- CreateTable
CREATE TABLE "EmployeeDeductionAssignment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "componentId" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'FIXED',
    "amount" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "percentage" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "frequency" TEXT NOT NULL DEFAULT 'RECURRING',
    "totalAmount" DECIMAL(15,2),
    "recovered" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "startPeriod" TEXT NOT NULL,
    "endPeriod" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "reason" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeDeductionAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeeDeductionAssignment_companyId_employeeId_isActive_idx" ON "EmployeeDeductionAssignment"("companyId", "employeeId", "isActive");

-- AddForeignKey
ALTER TABLE "EmployeeDeductionAssignment" ADD CONSTRAINT "EmployeeDeductionAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Statutory templates: Tanzania mainland ───────────────────────────────────
-- Resident PAYE, monthly, primary employment.
INSERT INTO "PayrollTaxRule" ("id", "companyId", "jurisdiction", "name", "effectiveFrom", "isActive", "sourceReference", "createdAt", "updatedAt")
SELECT 'tz-paye-resident-2022', NULL, 'TZ-MAINLAND', 'PAYE resident (monthly)', TIMESTAMP '2022-07-01 00:00:00', true, 'Income Tax Act Cap 332, First Schedule, as amended by the Finance Act 2022', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "PayrollTaxRule" WHERE "companyId" IS NULL AND "jurisdiction" = 'TZ-MAINLAND');

INSERT INTO "PayrollTaxBand" ("id", "taxRuleId", "sequence", "lowerBound", "upperBound", "rate", "baseTax")
SELECT v.id, 'tz-paye-resident-2022', v.seq, v.lo, v.hi, v.rate, v.base
FROM (VALUES
  ('tz-paye-resident-2022-b0', 0, 0::DECIMAL, 270000::DECIMAL, 0::DECIMAL, 0::DECIMAL),
  ('tz-paye-resident-2022-b1', 1, 270000, 520000, 8, 0),
  ('tz-paye-resident-2022-b2', 2, 520000, 760000, 20, 20000),
  ('tz-paye-resident-2022-b3', 3, 760000, 1000000, 25, 68000),
  ('tz-paye-resident-2022-b4', 4, 1000000, NULL, 30, 128000)
) AS v(id, seq, lo, hi, rate, base)
WHERE EXISTS (SELECT 1 FROM "PayrollTaxRule" WHERE "id" = 'tz-paye-resident-2022')
  AND NOT EXISTS (SELECT 1 FROM "PayrollTaxBand" WHERE "taxRuleId" = 'tz-paye-resident-2022');

-- Statutory rules. variant separates the PAYE flat rates and health schemes.
INSERT INTO "PayrollStatutoryRule" ("id", "companyId", "jurisdiction", "country", "type", "variant", "ruleName", "calculationBasis", "employeeRate", "employerRate", "threshold", "isEmployerCost", "effectiveFrom", "isActive", "sourceReference", "createdAt", "updatedAt")
SELECT v.id, NULL, 'TZ-MAINLAND', 'TZ', v.type::"StatutoryRuleType", v.variant, v.name, v.basis, v.ee, v.er, v.threshold, v.employer_cost, v.eff, true, v.source, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES
  ('tz-paye-nonresident-2022', 'PAYE', 'NON_RESIDENT', 'PAYE non-resident employee (flat)', 'TAXABLE', 15::DECIMAL, 0::DECIMAL, NULL::DECIMAL, false, TIMESTAMP '2022-07-01', 'Income Tax Act Cap 332: non-resident employment income 15%'),
  ('tz-paye-secondary-2022', 'PAYE', 'SECONDARY', 'PAYE secondary employment (flat)', 'TAXABLE', 30, 0, NULL, false, TIMESTAMP '2022-07-01', 'Income Tax Act Cap 332: secondary employment at the top marginal rate'),
  ('tz-nssf-2018', 'NSSF', NULL, 'NSSF 10% employee / 10% employer', 'GROSS', 10, 10, NULL, false, TIMESTAMP '2018-08-01', 'NSSF Act Cap 50 / SSRA contribution rates'),
  ('tz-sdl-2023', 'SDL', NULL, 'Skills Development Levy 3.5%', 'GROSS', 0, 3.5, 10, true, TIMESTAMP '2023-07-01', 'VETA Act Cap 82, Finance Act 2023: 3.5% for employers with 10 or more employees'),
  ('tz-wcf-2022', 'WCF', NULL, 'Workers Compensation Fund 0.5%', 'GROSS', 0, 0.5, NULL, true, TIMESTAMP '2022-07-01', 'Workers Compensation Act Cap 263: private-sector rate'),
  ('tz-heslb-2016', 'HESLB', NULL, 'HESLB loan repayment 15% of basic', 'BASIC', 15, 0, NULL, false, TIMESTAMP '2016-07-01', 'HESLB Act Cap 178 as amended 2016'),
  ('tz-nhif-std', 'NHIF', 'NHIF', 'NHIF 3% employee / 3% employer', 'BASIC', 3, 3, NULL, false, TIMESTAMP '2016-07-01', 'NHIF Act Cap 395; applies only to employees enrolled through payroll')
) AS v(id, type, variant, name, basis, ee, er, threshold, employer_cost, eff, source)
WHERE NOT EXISTS (
  SELECT 1 FROM "PayrollStatutoryRule" r
  WHERE r."companyId" IS NULL AND r."type" = v.type::"StatutoryRuleType" AND r."variant" IS NOT DISTINCT FROM v.variant
);
