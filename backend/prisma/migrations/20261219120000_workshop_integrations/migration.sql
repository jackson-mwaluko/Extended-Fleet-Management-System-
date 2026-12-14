-- Workshop & Stores phase 4: cross-department links.
-- Idempotent: safe to run more than once.

-- PPE requisitions through Stores: who receives the PPE.
ALTER TABLE "MaterialRequisition" ADD COLUMN IF NOT EXISTS "recipientEmployeeId" TEXT;
ALTER TABLE "MaterialRequisition" ADD COLUMN IF NOT EXISTS "recipientDriverId" TEXT;

-- Workshop fuel (road tests, engine runs) kept apart from trip fuel.
ALTER TABLE "FuelTransaction" ADD COLUMN IF NOT EXISTS "purpose" TEXT NOT NULL DEFAULT 'TRIP';
ALTER TABLE "FuelTransaction" ADD COLUMN IF NOT EXISTS "workshopJobId" TEXT;
CREATE INDEX IF NOT EXISTS "FuelTransaction_workshopJobId_idx" ON "FuelTransaction"("workshopJobId");
