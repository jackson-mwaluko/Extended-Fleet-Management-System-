-- Add driver form: an automatic Driver ID, and the person's email, date of birth and gender.
ALTER TABLE "DriverProfile" ADD COLUMN IF NOT EXISTS "driverCode" TEXT;
ALTER TABLE "DriverProfile" ADD COLUMN IF NOT EXISTS "email" TEXT;
ALTER TABLE "DriverProfile" ADD COLUMN IF NOT EXISTS "dateOfBirth" TIMESTAMP(3);
ALTER TABLE "DriverProfile" ADD COLUMN IF NOT EXISTS "gender" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "DriverProfile_companyId_driverCode_key" ON "DriverProfile"("companyId", "driverCode");
