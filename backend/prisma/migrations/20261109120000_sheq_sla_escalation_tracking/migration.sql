ALTER TABLE "ServiceReport"
  ADD COLUMN "slaAckEscalatedAt" TIMESTAMP(3),
  ADD COLUMN "slaResolveEscalatedAt" TIMESTAMP(3),
  ADD COLUMN "slaAckRemindedAt" TIMESTAMP(3),
  ADD COLUMN "slaResolveRemindedAt" TIMESTAMP(3);

CREATE INDEX "ServiceReport_status_slaAckBy_slaAckRemindedAt_slaAckEscalatedAt_idx"
  ON "ServiceReport"("status", "slaAckBy", "slaAckRemindedAt", "slaAckEscalatedAt");

CREATE INDEX "ServiceReport_status_slaResolveBy_slaResolveRemindedAt_slaResolveEscalatedAt_idx"
  ON "ServiceReport"("status", "slaResolveBy", "slaResolveRemindedAt", "slaResolveEscalatedAt");
