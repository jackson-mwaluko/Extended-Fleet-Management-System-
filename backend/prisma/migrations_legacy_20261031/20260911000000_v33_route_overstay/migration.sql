-- V33: Trip Time & Route Performance — per-route overstay policy (in days).

ALTER TABLE "Route" ADD COLUMN IF NOT EXISTS "overstayDays" INTEGER;
ALTER TABLE "Route" ADD COLUMN IF NOT EXISTS "warningDays" INTEGER;
