-- Trip expenses on the road: an emergency flag (goes straight to the emergency
-- approvers, reviewed after) and the planned amount it was compared with when
-- it was submitted (what the trip plan still had for that category).
ALTER TABLE "TripExpense" ADD COLUMN IF NOT EXISTS "isEmergency" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TripExpense" ADD COLUMN IF NOT EXISTS "plannedAmount" DECIMAL(14,2);
