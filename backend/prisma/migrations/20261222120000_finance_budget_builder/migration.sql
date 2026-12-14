-- Finance Budget Builder: a budget version keeps the drivers its lines were
-- calculated from (routes, volumes, rates, fuel price, methods, exclusions),
-- with when and by whom. New nullable columns only. Safe to run twice.

-- AlterTable
ALTER TABLE "FinBudget" ADD COLUMN IF NOT EXISTS "builderInputs" JSONB;
ALTER TABLE "FinBudget" ADD COLUMN IF NOT EXISTS "builtAt" TIMESTAMP(3);
ALTER TABLE "FinBudget" ADD COLUMN IF NOT EXISTS "builtById" TEXT;
