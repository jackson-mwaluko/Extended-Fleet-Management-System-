-- The procurement team's roles: Procurement Manager, Officer and Trainee (intern).
-- Idempotent: adding a value that exists is skipped.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'PROCUREMENT_MANAGER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'PROCUREMENT_OFFICER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'PROCUREMENT_TRAINEE';
