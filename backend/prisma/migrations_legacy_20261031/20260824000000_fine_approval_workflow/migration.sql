-- Driver-fine approval workflow: control number + TM/OM → GM → Treasury ladder.
CREATE TYPE "FineApprovalStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'MANAGER_APPROVED', 'GM_APPROVED', 'SENT_TO_TREASURY', 'PAID', 'REJECTED');

ALTER TABLE "Fine" ADD COLUMN "controlNumber" TEXT;
ALTER TABLE "Fine" ADD COLUMN "approvalStatus" "FineApprovalStatus" NOT NULL DEFAULT 'SUBMITTED';
ALTER TABLE "Fine" ADD COLUMN "rejectionReason" TEXT;
ALTER TABLE "Fine" ADD COLUMN "submittedById" TEXT;
ALTER TABLE "Fine" ADD COLUMN "managerApprovedById" TEXT;
ALTER TABLE "Fine" ADD COLUMN "gmApprovedById" TEXT;

CREATE INDEX "Fine_companyId_approvalStatus_idx" ON "Fine"("companyId", "approvalStatus");
