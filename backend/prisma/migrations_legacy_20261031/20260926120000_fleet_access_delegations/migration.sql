-- Time-bound loading/offloading duties with branch scope and an immutable audit trail.
CREATE TABLE "FleetAccessDelegation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT,
    "canLoad" BOOLEAN NOT NULL DEFAULT false,
    "canOffload" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3) NOT NULL,
    "grantedById" TEXT NOT NULL,
    "revokedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revocationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "FleetAccessDelegation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FleetAccessDelegationHistory" (
    "id" TEXT NOT NULL,
    "delegationId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "reason" TEXT,
    "snapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FleetAccessDelegationHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FleetAccessDelegation_userId_effectiveFrom_effectiveTo_idx" ON "FleetAccessDelegation"("userId", "effectiveFrom", "effectiveTo");
CREATE INDEX "FleetAccessDelegation_companyId_branchId_effectiveTo_idx" ON "FleetAccessDelegation"("companyId", "branchId", "effectiveTo");
CREATE INDEX "FleetAccessDelegation_revokedAt_idx" ON "FleetAccessDelegation"("revokedAt");
CREATE INDEX "FleetAccessDelegationHistory_delegationId_createdAt_idx" ON "FleetAccessDelegationHistory"("delegationId", "createdAt");
CREATE INDEX "FleetAccessDelegationHistory_actorId_idx" ON "FleetAccessDelegationHistory"("actorId");
ALTER TABLE "FleetAccessDelegationHistory" ADD CONSTRAINT "FleetAccessDelegationHistory_delegationId_fkey" FOREIGN KEY ("delegationId") REFERENCES "FleetAccessDelegation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
