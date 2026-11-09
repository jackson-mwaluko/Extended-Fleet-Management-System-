ALTER TABLE "SheqTrainingRequirement"
  ADD COLUMN "dueAt" TIMESTAMP(3);

CREATE INDEX "SheqTrainingRequirement_companyId_required_dueAt_idx"
  ON "SheqTrainingRequirement"("companyId", "required", "dueAt");
