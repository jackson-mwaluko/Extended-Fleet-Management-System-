-- Document Centre phase 4: signing for someone (delegation), signers outside the company, who acted on a step.
-- AlterTable
ALTER TABLE "SignStep" ADD COLUMN IF NOT EXISTS "actedById" TEXT,
ADD COLUMN IF NOT EXISTS "externalCodeSentAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "externalEmail" TEXT,
ADD COLUMN IF NOT EXISTS "externalExpiresAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "externalName" TEXT,
ADD COLUMN IF NOT EXISTS "externalOtpExpiresAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "externalOtpHash" TEXT,
ADD COLUMN IF NOT EXISTS "externalOtpTries" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "externalSignatureKey" TEXT,
ADD COLUMN IF NOT EXISTS "externalTokenHash" TEXT,
ALTER COLUMN "signerId" DROP NOT NULL;

-- CreateTable
CREATE TABLE IF NOT EXISTS "SignDelegation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "delegateId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "SignDelegation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SignDelegation_delegateId_startsAt_endsAt_idx" ON "SignDelegation"("delegateId", "startsAt", "endsAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SignDelegation_userId_startsAt_endsAt_idx" ON "SignDelegation"("userId", "startsAt", "endsAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SignStep_externalTokenHash_key" ON "SignStep"("externalTokenHash");

