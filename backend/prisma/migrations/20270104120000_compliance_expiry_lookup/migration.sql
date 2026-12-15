CREATE INDEX CONCURRENTLY "ComplianceDocument_current_expiry_idx"
    ON "ComplianceDocument" ("isCurrent", "expiryDate")
    WHERE "expiryDate" IS NOT NULL;
