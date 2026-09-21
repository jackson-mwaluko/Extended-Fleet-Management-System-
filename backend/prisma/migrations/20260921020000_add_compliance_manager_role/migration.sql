-- Adds COMPLIANCE_MANAGER to the Role enum. Kept in its own migration/
-- transaction: Postgres does not allow a newly added enum value to be used
-- (e.g. in a column default or a query) within the same transaction that
-- added it.
ALTER TYPE "Role" ADD VALUE 'COMPLIANCE_MANAGER';
