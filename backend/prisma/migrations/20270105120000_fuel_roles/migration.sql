-- The fuel team's roles: Fuel Manager, Fuel Officer and Fuel Assistant.
-- Idempotent: adding a value that exists is skipped.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'FUEL_MANAGER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'FUEL_OFFICER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'FUEL_ASSISTANT';
