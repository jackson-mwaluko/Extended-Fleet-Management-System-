import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const D = (n) => Number(n).toFixed(2);

async function ensureGlobalTaxRule() {
  const existing = await prisma.payrollTaxRule.findFirst({ where: { companyId: null, name: 'TZ PAYE 2024/2025' } });
  if (existing) return existing;
  const rule = await prisma.payrollTaxRule.create({
    data: {
      companyId: null, jurisdiction: 'TZ-MAINLAND', name: 'TZ PAYE 2024/2025', effectiveFrom: new Date('2024-07-01'), isActive: true,
      sourceReference: 'Tanzania Income Tax Act — PAYE bands (mainland)',
      bands: {
        create: [
          { sequence: 0, lowerBound: D(0), upperBound: D(270000), rate: '0.0000', baseTax: D(0) },
          { sequence: 1, lowerBound: D(270000), upperBound: D(520000), rate: '8.0000', baseTax: D(0) },
          { sequence: 2, lowerBound: D(520000), upperBound: D(760000), rate: '20.0000', baseTax: D(20000) },
          { sequence: 3, lowerBound: D(760000), upperBound: D(1000000), rate: '25.0000', baseTax: D(68000) },
          { sequence: 4, lowerBound: D(1000000), upperBound: null, rate: '30.0000', baseTax: D(128000) },
        ],
      },
    },
  });
  console.log('  + global PAYE tax rule + 5 bands');
  return rule;
}

async function ensureGlobalStatutory(type, data) {
  const existing = await prisma.payrollStatutoryRule.findFirst({ where: { companyId: null, type, ruleName: data.ruleName } });
  if (existing) return existing;
  const rule = await prisma.payrollStatutoryRule.create({ data: { companyId: null, jurisdiction: 'TZ-MAINLAND', type, effectiveFrom: new Date('2024-07-01'), isActive: true, ...data } });
  console.log(`  + global ${type} rule`);
  return rule;
}

async function main() {
  console.log('Seeding Tanzania payroll statutory data...');

  await ensureGlobalTaxRule();
  await ensureGlobalStatutory('NSSF', { ruleName: 'NSSF 10/10', calculationBasis: 'PENSIONABLE', employeeRate: '10.0000', employerRate: '10.0000' });
  await ensureGlobalStatutory('SDL', { ruleName: 'SDL 3.5%', calculationBasis: 'GROSS', employerRate: '3.5000', isEmployerCost: true, threshold: D(0) });
  await ensureGlobalStatutory('WCF', { ruleName: 'WCF 0.5%', calculationBasis: 'GROSS', employerRate: '0.5000', isEmployerCost: true });
  await ensureGlobalStatutory('HESLB', { ruleName: 'HESLB 15% of basic', calculationBasis: 'BASIC', employeeRate: '15.0000' });

  // Sample company-level setup (only if a company + admin user exist).
  const company = await prisma.company.findFirst({ select: { id: true, name: true } });
  const admin = await prisma.user.findFirst({ where: { role: { in: ['SUPER_ADMIN', 'ICT_ADMIN'] } }, select: { id: true } });
  if (!company) { console.log('No company found — skipping sample payroll setup.'); return; }
  const companyId = company.id;

  await prisma.payrollConfiguration.upsert({
    where: { companyId },
    update: {},
    create: { companyId, baseCurrency: 'TZS', jurisdiction: 'TZ-MAINLAND', prorationMethod: 'CALENDAR_DAYS', approvalMode: 'ANY_ONE', requireHrReview: true, requireFinanceReview: true, sdlEmployeeThreshold: 10 },
  });

  // Authorities
  const authSeed = [
    { type: 'TRA', name: 'Tanzania Revenue Authority', submissionFrequency: 'MONTHLY', remittanceDeadlineDay: 7 },
    { type: 'NSSF', name: 'National Social Security Fund', submissionFrequency: 'MONTHLY', remittanceDeadlineDay: 30 },
    { type: 'WCF', name: 'Workers Compensation Fund', submissionFrequency: 'MONTHLY', remittanceDeadlineDay: 30 },
    { type: 'HESLB', name: 'Higher Education Students Loans Board', submissionFrequency: 'MONTHLY', remittanceDeadlineDay: 15 },
  ];
  for (const a of authSeed) {
    const exists = await prisma.payrollStatutoryAuthority.findFirst({ where: { companyId, type: a.type } });
    if (!exists) await prisma.payrollStatutoryAuthority.create({ data: { companyId, ...a } });
  }

  // Sample components
  const compSeed = [
    { code: 'HOUSING', name: 'Housing Allowance', type: 'EARNING', calcBasis: 'FIXED', fixedAmount: D(200000), isPensionable: false },
    { code: 'TRANSPORT', name: 'Transport Allowance', type: 'EARNING', calcBasis: 'FIXED', fixedAmount: D(100000), isPensionable: false },
    { code: 'DRIVERALLOW', name: 'Driver Allowance', type: 'EARNING', calcBasis: 'FIXED', fixedAmount: D(80000), employeeCategory: 'DRIVER', isPensionable: false },
  ];
  for (const c of compSeed) {
    const exists = await prisma.payrollComponent.findFirst({ where: { companyId, code: c.code } });
    if (!exists) await prisma.payrollComponent.create({ data: { companyId, ...c } });
  }

  // Sample driver rate
  const drExists = await prisma.driverRate.findFirst({ where: { companyId, name: 'DSM–Mwanza Trip' } });
  if (!drExists) await prisma.driverRate.create({ data: { companyId, rateType: 'ROUTE', name: 'DSM–Mwanza Trip', routeCode: 'DSM-MWZ', origin: 'Dar es Salaam', destination: 'Mwanza', unit: 'PER_TRIP', amount: D(150000) } });

  // Sample payroll profiles + salary structures for up to 3 employees.
  const employees = await prisma.employee.findMany({ where: { companyId }, take: 3, select: { id: true, firstName: true, lastName: true } });
  let i = 0;
  for (const e of employees) {
    i += 1;
    const category = i === 1 ? 'DRIVER' : 'NORMAL_STAFF';
    await prisma.employeePayrollProfile.upsert({
      where: { employeeId: e.id },
      update: {},
      create: { companyId, employeeId: e.id, category, frequency: 'MONTHLY', nssfArrangement: '10_10' },
    });
    const hasStructure = await prisma.employeeSalaryStructure.findFirst({ where: { employeeId: e.id, isActive: true } });
    if (!hasStructure) {
      await prisma.employeeSalaryStructure.create({
        data: {
          companyId, employeeId: e.id, basicSalary: D(category === 'DRIVER' ? 600000 : 900000), effectiveFrom: new Date('2025-01-01'),
          components: { create: [{ name: 'Housing Allowance', type: 'EARNING', calcBasis: 'FIXED', amount: D(150000), isPensionable: false }] },
        },
      });
    }
    // Identity record
    const idExists = await prisma.employeeIdentityRecord.findUnique({ where: { employeeId: e.id } });
    if (!idExists) await prisma.employeeIdentityRecord.create({ data: { companyId, employeeId: e.id, legalName: `${e.firstName} ${e.lastName}`, payrollName: `${e.firstName} ${e.lastName}`, bankAccountName: `${e.firstName} ${e.lastName}`, verified: true } });
  }
  console.log(`  + sample profiles/structures for ${employees.length} employees`);

  // Give the first admin a group-level payroll access grant so payroll is usable out of the box.
  if (admin) {
    const perms = ['payroll.configure', 'payroll.statutory.configure', 'payroll.salary.view', 'payroll.salary.manage', 'payroll.bank.view', 'payroll.bank.manage', 'payroll.identity.verify', 'payroll.run.create', 'payroll.run.calculate', 'payroll.run.review', 'payroll.driverinput.manage', 'payroll.tripinput.approve', 'payroll.hr.approve', 'payroll.finance.approve', 'payroll.final.approve', 'payroll.lock', 'payroll.reverse', 'payroll.payslip.view.all', 'payroll.report.view', 'payroll.statutorystatement.generate', 'payroll.bankfile.generate', 'payroll.journal.generate', 'payroll.payment.mark', 'payroll.remittance.manage'];
    for (const permission of perms) {
      const exists = await prisma.payrollAccessGrant.findFirst({ where: { userId: admin.id, companyId: null, permission } });
      if (!exists) await prisma.payrollAccessGrant.create({ data: { userId: admin.id, companyId: null, permission, grantedById: admin.id, reason: 'Seed: bootstrap payroll access' } });
    }
    console.log('  + group-level payroll grants for first admin');
  }
  console.log('Payroll seed complete.');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
