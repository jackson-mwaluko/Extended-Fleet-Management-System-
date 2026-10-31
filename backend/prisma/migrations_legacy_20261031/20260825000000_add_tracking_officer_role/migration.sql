-- Add the Tracking Officer role used by Trip Closeout tracking verification.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'TRACKING_OFFICER';
