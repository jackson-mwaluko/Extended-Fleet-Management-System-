-- History table for deleted companies (restore support).
CREATE TABLE "CompanyArchive" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shortName" TEXT,
    "code" TEXT,
    "logoUrl" TEXT,
    "logoKey" TEXT,
    "brandPrimary" TEXT,
    "brandSecondary" TEXT,
    "brandAccent" TEXT,
    "addressLine1" TEXT,
    "addressLine2" TEXT,
    "street" TEXT,
    "city" TEXT,
    "country" TEXT,
    "poBox" TEXT,
    "telephone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "facebookUrl" TEXT,
    "instagramUrl" TEXT,
    "linkedinUrl" TEXT,
    "userCount" INTEGER NOT NULL DEFAULT 0,
    "assetCount" INTEGER NOT NULL DEFAULT 0,
    "preservedUserIds" JSONB NOT NULL DEFAULT '[]',
    "preservedAssetIds" JSONB NOT NULL DEFAULT '[]',
    "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedById" TEXT,
    "restoredAt" TIMESTAMP(3),
    "restoredById" TEXT,

    CONSTRAINT "CompanyArchive_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CompanyArchive_companyId_key" ON "CompanyArchive"("companyId");
CREATE INDEX "CompanyArchive_deletedAt_idx" ON "CompanyArchive"("deletedAt");
CREATE INDEX "CompanyArchive_restoredAt_idx" ON "CompanyArchive"("restoredAt");

ALTER TABLE "CompanyArchive" ADD CONSTRAINT "CompanyArchive_deletedById_fkey"
  FOREIGN KEY ("deletedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "CompanyArchive" ADD CONSTRAINT "CompanyArchive_restoredById_fkey"
  FOREIGN KEY ("restoredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
