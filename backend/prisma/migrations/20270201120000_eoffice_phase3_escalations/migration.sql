-- CreateTable
CREATE TABLE "OfficeEscalation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "times" INTEGER NOT NULL DEFAULT 0,
    "lastAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeEscalation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OfficeEscalation_companyId_kind_idx" ON "OfficeEscalation"("companyId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeEscalation_kind_recordId_key" ON "OfficeEscalation"("kind", "recordId");

