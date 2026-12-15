CREATE TABLE "FinCustomerQuote" (
    "id" TEXT PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "clientId" TEXT,
    "customerName" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "validUntil" TIMESTAMP(3) NOT NULL,
    "lines" JSONB NOT NULL,
    "subtotal" DECIMAL(16,2) NOT NULL,
    "taxRate" DECIMAL(7,4) NOT NULL,
    "taxAmount" DECIMAL(16,2) NOT NULL,
    "total" DECIMAL(16,2) NOT NULL,
    "notes" TEXT,
    "invoiceId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "FinCustomerQuote_companyId_number_key" ON "FinCustomerQuote"("companyId", "number");
CREATE UNIQUE INDEX "FinCustomerQuote_invoiceId_key" ON "FinCustomerQuote"("invoiceId");
CREATE INDEX "FinCustomerQuote_companyId_createdAt_idx" ON "FinCustomerQuote"("companyId", "createdAt");

CREATE TABLE "FinGlRegister" (
    "id" TEXT PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "sourceFrom" TIMESTAMP(3) NOT NULL,
    "sourceTo" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "FinGlRegister_companyId_number_key" ON "FinGlRegister"("companyId", "number");
CREATE INDEX "FinGlRegister_companyId_createdAt_idx" ON "FinGlRegister"("companyId", "createdAt");

CREATE TABLE "FinGlDocument" (
    "id" TEXT PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "postedOn" TIMESTAMP(3) NOT NULL,
    "memo" TEXT NOT NULL,
    "registerId" TEXT NOT NULL REFERENCES "FinGlRegister"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FinGlDocument_companyId_sourceKey_currency_key" ON "FinGlDocument"("companyId", "sourceKey", "currency");
CREATE INDEX "FinGlDocument_companyId_postedOn_idx" ON "FinGlDocument"("companyId", "postedOn");
CREATE INDEX "FinGlDocument_registerId_idx" ON "FinGlDocument"("registerId");

CREATE TABLE "FinGlLine" (
    "id" SERIAL PRIMARY KEY,
    "documentId" TEXT NOT NULL REFERENCES "FinGlDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "accountKey" TEXT NOT NULL,
    "code" TEXT,
    "account" TEXT NOT NULL,
    "debit" DECIMAL(16,2) NOT NULL,
    "credit" DECIMAL(16,2) NOT NULL,
    CONSTRAINT "FinGlLine_one_side_check" CHECK (("debit" > 0 AND "credit" = 0) OR ("credit" > 0 AND "debit" = 0))
);
CREATE INDEX "FinGlLine_documentId_idx" ON "FinGlLine"("documentId");
CREATE INDEX "FinGlLine_accountKey_idx" ON "FinGlLine"("accountKey");
