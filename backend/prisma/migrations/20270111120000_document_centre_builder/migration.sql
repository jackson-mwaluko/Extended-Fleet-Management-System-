-- Document Centre phase 2: letterheads, document templates (with versions) and documents written in the builder.
-- CreateTable
CREATE TABLE IF NOT EXISTS "Letterhead" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'GENERATED',
    "style" TEXT NOT NULL DEFAULT 'CLASSIC',
    "primaryColour" TEXT,
    "accentColour" TEXT,
    "showLogo" BOOLEAN NOT NULL DEFAULT true,
    "showAddress" BOOLEAN NOT NULL DEFAULT true,
    "footerText" TEXT,
    "backgroundKey" TEXT,
    "backgroundName" TEXT,
    "topMargin" INTEGER NOT NULL DEFAULT 40,
    "bottomMargin" INTEGER NOT NULL DEFAULT 30,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Letterhead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "DocTemplate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'LETTER',
    "description" TEXT,
    "letterheadId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "blocks" JSONB NOT NULL,
    "fields" JSONB NOT NULL,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "DocTemplateVersion" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "blocks" JSONB NOT NULL,
    "fields" JSONB NOT NULL,
    "letterheadId" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocTemplateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ComposedDocument" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'LETTER',
    "templateId" TEXT,
    "templateVersion" INTEGER,
    "letterheadId" TEXT,
    "blocks" JSONB NOT NULL,
    "fields" JSONB NOT NULL,
    "values" JSONB NOT NULL,
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "signDocumentId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComposedDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Letterhead_companyId_isActive_idx" ON "Letterhead"("companyId", "isActive");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DocTemplate_companyId_status_idx" ON "DocTemplate"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "DocTemplateVersion_templateId_version_key" ON "DocTemplateVersion"("templateId", "version");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ComposedDocument_reference_key" ON "ComposedDocument"("reference");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ComposedDocument_companyId_createdById_idx" ON "ComposedDocument"("companyId", "createdById");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "DocTemplateVersion" ADD CONSTRAINT "DocTemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "DocTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

