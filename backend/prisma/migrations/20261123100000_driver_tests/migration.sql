CREATE TABLE IF NOT EXISTS "DriverTest" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "driverId" TEXT NOT NULL,
  "examinerId" TEXT,
  "examinerName" TEXT,
  "testDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "location" TEXT,
  "vehicleReg" TEXT,
  "driverSnapshot" JSONB,
  "modules" JSONB NOT NULL,
  "overallScore" DECIMAL(5,1) NOT NULL,
  "result" TEXT NOT NULL,
  "grade" TEXT NOT NULL,
  "recommendations" JSONB,
  "nextTestDue" TIMESTAMP(3),
  "remarks" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DriverTest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DriverTest_companyId_number_key" ON "DriverTest"("companyId", "number");
CREATE INDEX IF NOT EXISTS "DriverTest_companyId_testDate_idx" ON "DriverTest"("companyId", "testDate");
CREATE INDEX IF NOT EXISTS "DriverTest_driverId_testDate_idx" ON "DriverTest"("driverId", "testDate");
