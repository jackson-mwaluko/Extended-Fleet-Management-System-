-- Soft-delete support for companies (archive + restore).
ALTER TABLE "Company" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Company" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "Company" ADD COLUMN "deletedById" TEXT;

CREATE INDEX "Company_deletedAt_idx" ON "Company"("deletedAt");
CREATE INDEX "Company_isActive_idx" ON "Company"("isActive");

ALTER TABLE "Company" ADD CONSTRAINT "Company_deletedById_fkey"
  FOREIGN KEY ("deletedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
