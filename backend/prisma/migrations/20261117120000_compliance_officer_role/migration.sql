-- Adds the Compliance Officer role: works the compliance registers day to day
-- (documents, renewals, expiry follow-up). Verifying documents and insurance
-- decisions stay with the Compliance Manager.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'COMPLIANCE_OFFICER';
