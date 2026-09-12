-- Reserve driver pool: standby drivers assignable to trucks on short notice.
ALTER TYPE "DriverCategory" ADD VALUE IF NOT EXISTS 'RESERVE';
