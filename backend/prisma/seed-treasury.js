import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const D = (n) => Number(n).toFixed(2);
const hash = (pw) => bcrypt.hashSync(pw, 10);

// Treasury "roles" are expressed as bundles of grant permissions. A user may
// hold several. This mirrors the spec's configurable Treasury roles while using
// the platform's grant-based model (no new role enum values needed).
const ROLE_BUNDLES = {
  GROUP_TREASURER: [
    'treasury.dashboard.view', 'treasury.bankaccount.view', 'treasury.bankaccount.manage', 'treasury.bankbalance.view',
    'treasury.cashposition.view', 'treasury.payment.verify', 'treasury.payment.execute', 'treasury.payment.markpaid',
    'treasury.payment.reverse', 'treasury.beneficiary.view', 'treasury.beneficiary.manage', 'treasury.payroll.receive',
    'treasury.payroll.pay', 'treasury.paymentbatch.create', 'treasury.paymentbatch.approve', 'treasury.bankfile.generate',
    'treasury.report.view', 'treasury.report.export', 'treasury.audit.view', 'treasury.configuration.manage',
    'treasury.payment.supportingdocument.view', 'treasury.payment.supportingdocument.manage',
    'treasury.reconciliation.manage', 'treasury.bankstatement.import', 'treasury.cashflow.view', 'treasury.cashflow.manage',
    'treasury.pettycash.manage', 'treasury.advance.manage',
  ],
  TREASURY_OFFICER: [
    'treasury.dashboard.view', 'treasury.bankaccount.view', 'treasury.bankbalance.view', 'treasury.cashposition.view',
    'treasury.payment.prepare', 'treasury.paymentbatch.create', 'treasury.bankfile.generate', 'treasury.beneficiary.view',
    'treasury.payroll.receive', 'treasury.payment.supportingdocument.view', 'treasury.payment.supportingdocument.manage',
    'treasury.report.view', 'treasury.reconciliation.manage', 'treasury.bankstatement.import', 'treasury.cashflow.view',
    'treasury.pettycash.manage',
  ],
  FINANCE_MANAGER: [
    'treasury.dashboard.view', 'treasury.payment.create', 'treasury.payment.edit', 'treasury.payment.submit',
    'treasury.payment.finance.review', 'treasury.payment.return', 'treasury.payment.reject', 'treasury.beneficiary.view',
    'treasury.payment.supportingdocument.view', 'treasury.report.view', 'treasury.cashflow.view',
  ],
  GENERAL_MANAGER: [
    'treasury.dashboard.view', 'treasury.payment.gm.approve', 'treasury.payment.return', 'treasury.payment.reject',
    'treasury.report.view', 'treasury.payment.supportingdocument.view',
  ],
  FINAL_APPROVER: [
    'treasury.dashboard.view', 'treasury.payment.final.approve', 'treasury.payment.return', 'treasury.payment.reject',
    'treasury.payment.reverse', 'treasury.report.view', 'treasury.payment.supportingdocument.view',
  ],
  PAYMENT_REQUESTER: [
    'treasury.payment.create', 'treasury.payment.edit', 'treasury.payment.submit', 'treasury.beneficiary.view',
    'treasury.payment.supportingdocument.manage',
  ],
  INTERNAL_AUDITOR: ['treasury.dashboard.view', 'treasury.audit.view', 'treasury.report.view', 'treasury.report.export'],
  EXECUTIVE_VIEWER: ['treasury.dashboard.view', 'treasury.report.view', 'treasury.cashflow.view'],
};

async function ensureUser(email, firstName, lastName, role, companyId, jobTitle) {
  return prisma.user.upsert({
    where: { email },
    update: { companyId },
    create: { email, firstName, lastName, role, companyId, jobTitle, passwordHash: hash('Password123!') },
  });
}

async function grant(userId, permission, companyId, grantedById) {
  const existing = await prisma.treasuryAccessGrant.findFirst({ where: { userId, permission, companyId: companyId || null, isActive: true } });
  if (existing) return existing;
  return prisma.treasuryAccessGrant.create({ data: { userId, permission, companyId: companyId || null, grantedById, reason: 'Seed bundle' } });
}

async function grantBundle(user, bundle, companyId, grantedById) {
  for (const p of ROLE_BUNDLES[bundle]) await grant(user.id, p, companyId, grantedById);
  console.log(`  + ${bundle} → ${user.email}${companyId ? ' @company' : ' (group)'}`);
}

async function main() {
  console.log('Seeding Treasury module...');

  const scg = await prisma.company.findFirst({ where: { code: 'SCG' } });
  const scl = await prisma.company.findFirst({ where: { code: 'SCL' } });
  if (!scg) { console.error('Base companies not found — run `npm run seed` first.'); process.exit(1); }

  const superAdmin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' } });
  const grantedById = superAdmin?.id || 'system';

  // 1) Treasury configuration per company (idempotent).
  for (const c of [scg, scl].filter(Boolean)) {
    await prisma.treasuryConfiguration.upsert({
      where: { companyId: c.id },
      update: {},
      create: { companyId: c.id, baseCurrency: 'TZS', finalApprovalMode: 'ANY_ONE', createdById: grantedById },
    });
  }
  console.log('  + treasury configuration');

  // 2) Demo treasury users + grant bundles (the configurable roles).
  const treasurer = await ensureUser('treasurer@ioms.local', 'Tumaini', 'Mushi', 'TREASURY', scg.id, 'Group Treasurer');
  const officer = await ensureUser('treasuryofficer@ioms.local', 'Baraka', 'Sanga', 'TREASURY', scg.id, 'Treasury Officer');
  const financeMgr = await ensureUser('financemgr@ioms.local', 'Neema', 'Lyimo', 'FINANCE_MANAGER', scg.id, 'Finance Manager');
  const gm = await ensureUser('gm@ioms.local', 'Joseph', 'Kimaro', 'GENERAL_MANAGER', scg.id, 'General Manager');
  const gcfo = await ensureUser('gcfo@ioms.local', 'Fatma', 'Haji', 'GCFO', scg.id, 'Group CFO');
  const gceo = await ensureUser('gceo@ioms.local', 'Emanuel', 'Nyerere', 'GCEO', scg.id, 'Group CEO');
  const auditor = await ensureUser('auditor@ioms.local', 'Irene', 'Mlay', 'EMPLOYEE', scg.id, 'Internal Auditor');

  // Group-level grants (companyId null) so they work across all companies.
  await grantBundle(treasurer, 'GROUP_TREASURER', null, grantedById);
  await grantBundle(officer, 'TREASURY_OFFICER', null, grantedById);
  await grantBundle(financeMgr, 'FINANCE_MANAGER', null, grantedById);
  await grantBundle(gm, 'GENERAL_MANAGER', null, grantedById);
  await grantBundle(gcfo, 'FINAL_APPROVER', null, grantedById);
  await grantBundle(gceo, 'FINAL_APPROVER', null, grantedById);
  await grantBundle(auditor, 'INTERNAL_AUDITOR', null, grantedById);

  // 3) Banks + company bank accounts.
  const crdb = await prisma.bank.upsert({ where: { name_country: { name: 'CRDB Bank', country: 'TZ' } }, update: {}, create: { name: 'CRDB Bank', swiftCode: 'CORUTZTZ', bankCode: '003', country: 'TZ' } });
  const nmb = await prisma.bank.upsert({ where: { name_country: { name: 'NMB Bank', country: 'TZ' } }, update: {}, create: { name: 'NMB Bank', swiftCode: 'NMIBTZTZ', bankCode: '011', country: 'TZ' } });
  console.log('  + banks: CRDB, NMB');

  async function ensureAccount(companyId, bankId, accountName, accountNumber, accountType, purpose, balance) {
    const existing = await prisma.bankAccount.findFirst({ where: { companyId, accountNumber } });
    if (existing) return existing;
    return prisma.bankAccount.create({ data: { companyId, bankId, accountName, accountNumber, accountType, purpose, currency: 'TZS', currentBalance: D(balance), availableBalance: D(balance), ledgerBalance: D(balance), createdById: grantedById } });
  }
  const opsAcct = await ensureAccount(scg.id, crdb.id, 'SCG Operations Account', '0150312345600', 'CURRENT', 'Operational payments', 250000000);
  const payrollAcct = await ensureAccount(scg.id, nmb.id, 'SCG Payroll Account', '20110098765', 'PAYROLL', 'Payroll disbursement', 180000000);
  console.log('  + bank accounts (operations, payroll)');

  // 4) Payment categories with required-document rules.
  const cats = [
    { code: 'SUPPLIER', name: 'Supplier Payment', sourceModule: 'PROCUREMENT', requiredDocuments: ['Invoice', 'Purchase Order', 'Goods Received Note'] },
    { code: 'PAYROLL', name: 'Payroll Payment', sourceModule: 'PAYROLL', requiredDocuments: ['Approved Payroll Summary', 'Bank Payment File'] },
    { code: 'SALARY_ADVANCE', name: 'Salary Advance', sourceModule: 'HR', requiredDocuments: ['Approved Advance Request', 'Employee Bank Details'] },
    { code: 'STATUTORY', name: 'Statutory Payment', sourceModule: 'STATUTORY', requiredDocuments: ['Statutory Schedule', 'Control Number'] },
    { code: 'FLEET_FUEL', name: 'Fleet Fuel', sourceModule: 'FLEET', requiredDocuments: ['Approved Fuel Request', 'Supplier Invoice'] },
    { code: 'UTILITY', name: 'Utilities', sourceModule: 'OTHER', requiredDocuments: ['Utility Bill'] },
  ];
  const catByCode = {};
  for (const c of cats) {
    const existing = await prisma.paymentCategory.findFirst({ where: { companyId: null, code: c.code } });
    catByCode[c.code] = existing || await prisma.paymentCategory.create({ data: { companyId: null, ...c } });
  }
  console.log('  + payment categories');

  // 5) Amount-based approval rule (thresholds configurable per company).
  const existingRule = await prisma.treasuryApprovalRule.findFirst({ where: { companyId: scg.id, name: 'High-value dual approval' } });
  if (!existingRule) {
    await prisma.treasuryApprovalRule.create({ data: { companyId: scg.id, name: 'High-value dual approval', priority: 10, minAmount: D(50000000), stages: ['FINANCE_MANAGER', 'GENERAL_MANAGER', 'FINAL_APPROVAL'], finalMode: 'GCFO_THEN_GCEO', createdById: grantedById } });
    await prisma.treasuryApprovalRule.create({ data: { companyId: scg.id, name: 'Low-value fast track', priority: 5, maxAmount: D(5000000), stages: ['FINANCE_MANAGER', 'GENERAL_MANAGER'], finalMode: 'ANY_ONE', createdById: grantedById } });
    console.log('  + approval rules (high-value dual, low-value fast track)');
  }

  // 6) Beneficiaries.
  async function ensureBeneficiary(companyId, name, type, accounts) {
    const existing = await prisma.beneficiary.findFirst({ where: { companyId, name } });
    if (existing) return existing;
    return prisma.beneficiary.create({ data: { companyId, name, type, verificationStatus: 'VERIFIED', verifiedById: grantedById, verifiedAt: new Date(), createdById: grantedById, bankAccounts: { create: accounts } } });
  }
  const supplier = await ensureBeneficiary(scg.id, 'TechSupply Ltd', 'SUPPLIER', [{ companyId: scg.id, bankName: 'CRDB Bank', accountName: 'TechSupply Ltd', accountNumber: '0150999888777', currency: 'TZS', isPrimary: true, verificationStatus: 'VERIFIED' }]);
  const tra = await ensureBeneficiary(scg.id, 'Tanzania Revenue Authority', 'GOVERNMENT_AUTHORITY', [{ companyId: scg.id, bankName: 'NMB Bank', accountName: 'TRA Collection', accountNumber: '20110000001', currency: 'TZS', isPrimary: true, verificationStatus: 'VERIFIED' }]);
  console.log('  + beneficiaries: TechSupply Ltd, TRA');

  // 7) Sample payment requests via the service (real lifecycle).
  const { createRequest } = await import('../src/services/treasury/payment.service.js');
  const actor = { id: financeMgr.id, role: 'FINANCE_MANAGER' };

  async function sampleIfAbsent(inv, build) {
    const existing = await prisma.paymentRequest.findFirst({ where: { companyId: scg.id, invoiceNumber: inv } });
    if (existing) return existing;
    return createRequest(build(), actor);
  }
  await sampleIfAbsent('INV-2026-0007', () => ({
    companyId: scg.id, sourceModule: 'PROCUREMENT', categoryId: catByCode.SUPPLIER.id, beneficiaryId: supplier.id, beneficiaryType: 'SUPPLIER',
    description: 'Payment for 20 laptops — TechSupply Ltd', businessJustification: 'PO-2026-0031 fulfilled and GRN confirmed',
    currency: 'TZS', amountBeforeTax: 42372881.36, taxAmount: 7627118.64, paymentMethod: 'BANK_TRANSFER', bankAccountId: opsAcct.id,
    invoiceNumber: 'INV-2026-0007', purchaseOrderNumber: 'PO-2026-0031', priority: 'HIGH', requesterId: financeMgr.id,
  }));
  await sampleIfAbsent('STAT-PAYE-2026-06', () => ({
    companyId: scg.id, sourceModule: 'STATUTORY', categoryId: catByCode.STATUTORY.id, beneficiaryId: tra.id, beneficiaryType: 'GOVERNMENT_AUTHORITY',
    description: 'PAYE remittance — June 2026', currency: 'TZS', amountBeforeTax: 18500000, taxAmount: 0, paymentMethod: 'BANK_TRANSFER',
    bankAccountId: opsAcct.id, invoiceNumber: 'STAT-PAYE-2026-06', priority: 'URGENT', requesterId: financeMgr.id,
  }));
  console.log('  + sample payment requests (supplier, statutory)');

// 8) Petty cash fund + a few transactions.
const existingFund = await prisma.pettyCashFund.findFirst({ where: { companyId: scg.id, name: 'Head Office Petty Cash' } });
if (!existingFund) {
  const fund = await prisma.pettyCashFund.create({ data: { companyId: scg.id, name: 'Head Office Petty Cash', custodianId: officer.id, currency: 'TZS', floatAmount: D(2000000), currentBalance: D(2000000), lowBalanceThreshold: D(400000), createdById: grantedById } });
  const seedTxns = [
    { type: 'EXPENSE', description: 'Office tea & coffee', category: 'Kitchen', amount: 85000 },
    { type: 'EXPENSE', description: 'Courier — documents to TRA', category: 'Postage', amount: 25000 },
    { type: 'EXPENSE', description: 'Taxi — airport pickup', category: 'Transport', amount: 60000 },
  ];
  let bal = 2000000; // Start with number
  for (const t of seedTxns) { 
    bal = bal - t.amount; // Simple arithmetic
    await prisma.pettyCashTransaction.create({ 
      data: { 
        companyId: scg.id, 
        fundId: fund.id, 
        type: t.type, 
        description: t.description, 
        category: t.category, 
        amount: D(t.amount), 
        balanceAfter: D(bal), // Convert to string for storage
        status: 'RECORDED', 
        recordedById: officer.id 
      } 
    }); 
  }
  await prisma.pettyCashFund.update({ 
    where: { id: fund.id }, 
    data: { currentBalance: D(bal) } 
  });
  console.log('  + petty cash fund + transactions');
}

  // 9) Cash-flow forecast with a couple of manual entries.
  const existingForecast = await prisma.cashFlowForecast.findFirst({ where: { companyId: scg.id, name: '30-day operating outlook' } });
  if (!existingForecast) {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const fc = await prisma.cashFlowForecast.create({ data: { companyId: scg.id, name: '30-day operating outlook', startDate: start, horizonDays: 30, currency: 'TZS', openingBalance: D(250000000), includeScheduledPayments: true, createdById: grantedById } });
    const plus = (days) => { const d = new Date(start); d.setDate(d.getDate() + days); return d; };
    await prisma.cashFlowEntry.createMany({ data: [
      { companyId: scg.id, forecastId: fc.id, entryDate: plus(3), direction: 'INFLOW', category: 'Receivables', description: 'Customer settlement — Project Alpha', amount: D(60000000), certainty: 'EXPECTED', source: 'MANUAL', createdById: grantedById },
      { companyId: scg.id, forecastId: fc.id, entryDate: plus(7), direction: 'OUTFLOW', category: 'Rent', description: 'Head office quarterly rent', amount: D(45000000), certainty: 'CONFIRMED', source: 'MANUAL', createdById: grantedById },
      { companyId: scg.id, forecastId: fc.id, entryDate: plus(15), direction: 'OUTFLOW', category: 'Payroll', description: 'Estimated monthly payroll', amount: D(120000000), certainty: 'CONFIRMED', source: 'MANUAL', createdById: grantedById },
    ] });
    console.log('  + cash-flow forecast + entries');
  }

  // 10) A sample imported bank statement (demonstrates reconciliation UI).
  const existingStmt = await prisma.bankStatement.findFirst({ where: { companyId: scg.id, fileName: 'crdb-june-2026.csv' } });
  if (!existingStmt) {
    const stmt = await prisma.bankStatement.create({ data: {
      companyId: scg.id, bankAccountId: opsAcct.id, statementDate: new Date(), openingBalance: D(250000000), closingBalance: D(249830000),
      currency: 'TZS', source: 'CSV', status: 'RECONCILING', fileName: 'crdb-june-2026.csv', lineCount: 3, importedById: grantedById,
      lines: { create: [
        { companyId: scg.id, valueDate: new Date(), description: 'RTGS — TechSupply Ltd', reference: 'PR-2026-000001', debit: D(0), credit: D(0), amount: D(-50000000), matchStatus: 'UNMATCHED' },
        { companyId: scg.id, valueDate: new Date(), description: 'Bank charges', reference: 'CHG', debit: D(170000), credit: D(0), amount: D(-170000), matchStatus: 'UNMATCHED' },
        { companyId: scg.id, valueDate: new Date(), description: 'Interest credit', reference: 'INT', debit: D(0), credit: D(0), amount: D(0), matchStatus: 'IGNORED' },
      ] },
    } });
    void stmt;
    console.log('  + sample bank statement (for reconciliation)');
  }

  console.log('Treasury seed complete.');
  console.log('Demo logins (all password: Password123!):');
  console.log('  treasurer@ioms.local · treasuryofficer@ioms.local · financemgr@ioms.local · gm@ioms.local · gcfo@ioms.local · gceo@ioms.local · auditor@ioms.local');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
