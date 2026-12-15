ALTER TYPE "PayrollApprovalStage" ADD VALUE 'GCFO_FINAL_APPROVAL';
ALTER TYPE "PayrollApprovalStage" ADD VALUE 'GCEO_FINAL_APPROVAL';

ALTER TABLE "PayrollRun" ADD COLUMN "finalApprovalMode" "PayrollApprovalMode";
