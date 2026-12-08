-- CreateTable
CREATE TABLE "FinInvoice" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "clientId" TEXT,
    "customerName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "issueDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "paymentTermsDays" INTEGER NOT NULL DEFAULT 30,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "subtotal" DECIMAL(16,2) NOT NULL,
    "taxAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL,
    "amountPaid" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "cancelReason" TEXT,
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "issuedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinInvoiceLine" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "tripId" TEXT,
    "vehicleId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(12,2) NOT NULL DEFAULT 1,
    "unitPrice" DECIMAL(16,2) NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,

    CONSTRAINT "FinInvoiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinReceipt" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'BANK',
    "reference" TEXT,
    "accountId" TEXT,
    "notes" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversalReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinSupplierBill" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "vendorId" TEXT,
    "supplierName" TEXT NOT NULL,
    "supplierInvoiceNo" TEXT,
    "purchaseOrderRef" TEXT,
    "goodsReceived" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "vehicleId" TEXT,
    "tripId" TEXT,
    "workshopJobId" TEXT,
    "costCentreId" TEXT,
    "isInventory" BOOLEAN NOT NULL DEFAULT false,
    "billDate" TIMESTAMP(3) NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "amount" DECIMAL(16,2) NOT NULL,
    "amountPaid" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "documentKey" TEXT,
    "rejectionReason" TEXT,
    "createdById" TEXT,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinSupplierBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinSupplierPayment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "paidAt" TIMESTAMP(3) NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'BANK',
    "reference" TEXT,
    "accountId" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversalReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinSupplierPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinExpense" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "subcategory" TEXT,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "expenseDate" TIMESTAMP(3) NOT NULL,
    "vehicleId" TEXT,
    "tripId" TEXT,
    "costCentreId" TEXT,
    "department" TEXT,
    "payee" TEXT,
    "documentKey" TEXT,
    "accountId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "rejectionReason" TEXT,
    "reversalReason" TEXT,
    "createdById" TEXT,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinExpense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinAccount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'BANK',
    "bankName" TEXT,
    "accountNumber" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "openingBalance" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "openingDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinCashTransaction" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TZS',
    "txnDate" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "sourceType" TEXT NOT NULL DEFAULT 'MANUAL',
    "sourceId" TEXT,
    "transferGroup" TEXT,
    "reconciled" BOOLEAN NOT NULL DEFAULT false,
    "reconciledAt" TIMESTAMP(3),
    "reconciledById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinCashTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinPeriod" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinInvoice_companyId_status_idx" ON "FinInvoice"("companyId", "status");

-- CreateIndex
CREATE INDEX "FinInvoice_companyId_dueDate_idx" ON "FinInvoice"("companyId", "dueDate");

-- CreateIndex
CREATE INDEX "FinInvoice_clientId_idx" ON "FinInvoice"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "FinInvoice_companyId_number_key" ON "FinInvoice"("companyId", "number");

-- CreateIndex
CREATE INDEX "FinInvoiceLine_invoiceId_idx" ON "FinInvoiceLine"("invoiceId");

-- CreateIndex
CREATE INDEX "FinInvoiceLine_tripId_idx" ON "FinInvoiceLine"("tripId");

-- CreateIndex
CREATE INDEX "FinReceipt_invoiceId_idx" ON "FinReceipt"("invoiceId");

-- CreateIndex
CREATE INDEX "FinReceipt_companyId_receivedAt_idx" ON "FinReceipt"("companyId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinReceipt_companyId_number_key" ON "FinReceipt"("companyId", "number");

-- CreateIndex
CREATE INDEX "FinSupplierBill_companyId_status_idx" ON "FinSupplierBill"("companyId", "status");

-- CreateIndex
CREATE INDEX "FinSupplierBill_companyId_dueDate_idx" ON "FinSupplierBill"("companyId", "dueDate");

-- CreateIndex
CREATE INDEX "FinSupplierBill_vendorId_idx" ON "FinSupplierBill"("vendorId");

-- CreateIndex
CREATE INDEX "FinSupplierBill_workshopJobId_idx" ON "FinSupplierBill"("workshopJobId");

-- CreateIndex
CREATE UNIQUE INDEX "FinSupplierBill_companyId_number_key" ON "FinSupplierBill"("companyId", "number");

-- CreateIndex
CREATE INDEX "FinSupplierPayment_billId_idx" ON "FinSupplierPayment"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "FinSupplierPayment_companyId_number_key" ON "FinSupplierPayment"("companyId", "number");

-- CreateIndex
CREATE INDEX "FinExpense_companyId_status_idx" ON "FinExpense"("companyId", "status");

-- CreateIndex
CREATE INDEX "FinExpense_companyId_expenseDate_idx" ON "FinExpense"("companyId", "expenseDate");

-- CreateIndex
CREATE INDEX "FinExpense_vehicleId_idx" ON "FinExpense"("vehicleId");

-- CreateIndex
CREATE INDEX "FinExpense_tripId_idx" ON "FinExpense"("tripId");

-- CreateIndex
CREATE UNIQUE INDEX "FinExpense_companyId_number_key" ON "FinExpense"("companyId", "number");

-- CreateIndex
CREATE INDEX "FinAccount_companyId_isActive_idx" ON "FinAccount"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "FinCashTransaction_companyId_txnDate_idx" ON "FinCashTransaction"("companyId", "txnDate");

-- CreateIndex
CREATE INDEX "FinCashTransaction_accountId_txnDate_idx" ON "FinCashTransaction"("accountId", "txnDate");

-- CreateIndex
CREATE INDEX "FinCashTransaction_sourceType_sourceId_idx" ON "FinCashTransaction"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "FinPeriod_companyId_period_key" ON "FinPeriod"("companyId", "period");

-- AddForeignKey
ALTER TABLE "FinInvoiceLine" ADD CONSTRAINT "FinInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "FinInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinReceipt" ADD CONSTRAINT "FinReceipt_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "FinInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinSupplierPayment" ADD CONSTRAINT "FinSupplierPayment_billId_fkey" FOREIGN KEY ("billId") REFERENCES "FinSupplierBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinCashTransaction" ADD CONSTRAINT "FinCashTransaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

