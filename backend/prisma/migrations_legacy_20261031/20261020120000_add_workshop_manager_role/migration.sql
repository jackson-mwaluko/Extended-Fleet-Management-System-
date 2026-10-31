-- Adds WORKSHOP_MANAGER to the Role enum (own migration: ADD VALUE cannot share a transaction).
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'WORKSHOP_MANAGER';
