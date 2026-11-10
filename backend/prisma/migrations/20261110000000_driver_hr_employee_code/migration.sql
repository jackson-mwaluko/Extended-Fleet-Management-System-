-- DriverProfile.hrEmployeeCode was added to schema.prisma alongside the
-- driver_status_hr_ownership migration, but that migration only altered
-- DriverStatusHistory. The column was therefore never created, while the
-- generated Prisma client selects it on every DriverProfile read — which made
-- the compliance dashboard, driver register and post-trip screens fail with
-- "column DriverProfile.hrEmployeeCode does not exist".

-- AlterTable
ALTER TABLE "DriverProfile" ADD COLUMN IF NOT EXISTS "hrEmployeeCode" TEXT;
