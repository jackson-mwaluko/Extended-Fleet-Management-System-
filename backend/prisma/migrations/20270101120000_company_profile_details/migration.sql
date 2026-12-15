ALTER TABLE "Company"
    ADD COLUMN "legalEntityType" TEXT,
    ADD COLUMN "registrationNumber" TEXT,
    ADD COLUMN "businessType" TEXT,
    ADD COLUMN "currency" TEXT,
    ADD COLUMN "description" TEXT;

ALTER TABLE "CompanyArchive"
    ADD COLUMN "legalEntityType" TEXT,
    ADD COLUMN "registrationNumber" TEXT,
    ADD COLUMN "businessType" TEXT,
    ADD COLUMN "currency" TEXT,
    ADD COLUMN "description" TEXT;
