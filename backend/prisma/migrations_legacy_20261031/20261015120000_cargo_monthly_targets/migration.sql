-- Monthly company revenue targets for Cargo Analytics.
CREATE TABLE "CargoMonthlyTarget" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "revenueTarget" DECIMAL(14,2) NOT NULL,
    "tonnageTarget" DECIMAL(12,2),
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "notes" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CargoMonthlyTarget_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CargoMonthlyTarget_companyId_month_key" ON "CargoMonthlyTarget"("companyId", "month");
