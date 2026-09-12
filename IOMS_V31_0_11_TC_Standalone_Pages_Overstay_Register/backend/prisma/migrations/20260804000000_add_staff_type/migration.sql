-- Add a lightweight staff classification (staff vs driver, etc.) at the employee level.
CREATE TYPE "StaffType" AS ENUM ('STAFF', 'DRIVER', 'CONTRACTOR', 'INTERN', 'CASUAL');
ALTER TABLE "Employee" ADD COLUMN "staffType" "StaffType" NOT NULL DEFAULT 'STAFF';
