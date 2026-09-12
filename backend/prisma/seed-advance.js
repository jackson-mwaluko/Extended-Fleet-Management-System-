import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const D = (n) => Number(n).toFixed(2);

async function seedAdvancePolicy() {
  const existing = await prisma.salaryAdvancePolicy.findFirst({ where: { companyId: null, name: 'Group salary advance policy' } });
  if (existing) return existing;
  return prisma.salaryAdvancePolicy.create({
    data: {
      companyId: null, name: 'Group salary advance policy', isActive: true,
      maxPercentBasic: '50.0000', maxPercentNet: '40.0000', maxFixedAmount: D(2000000),
      minServiceMonths: 6, maxAdvancesPerYear: 3, waitingPeriodDays: 30,
      allowDuringProbation: false, allowWithOutstanding: false, allowDuringNotice: false, minRemainingNet: D(150000),
      allowOneTimeRecovery: true, allowMultiPeriodRecovery: true, maxRecoveryPeriods: 6,
      adminFeePercent: '0.0000', adminFeeFixed: D(0),
      requireManager: true, requireHr: true, requireFinance: true, gceoThreshold: D(5000000),
    },
  });
}

async function seedLoanTypes() {
  const types = [
    { code: 'STAFF-EMERGENCY', name: 'Emergency staff loan', interestMethod: 'INTEREST_FREE', defaultInterestRate: '0.0000', maxPrincipal: D(3000000), maxInstallments: 12, processingFeeFixed: D(0), minServiceMonths: 6 },
    { code: 'STAFF-PERSONAL', name: 'Personal loan (flat)', interestMethod: 'FLAT_RATE', defaultInterestRate: '10.0000', maxPrincipal: D(10000000), maxInstallments: 24, processingFeePercent: '1.0000', minServiceMonths: 12, requiresGuarantor: true },
    { code: 'STAFF-ASSET', name: 'Asset loan (reducing balance)', interestMethod: 'REDUCING_BALANCE', defaultInterestRate: '14.0000', maxPrincipal: D(25000000), maxInstallments: 48, processingFeePercent: '1.5000', minServiceMonths: 24, requiresGuarantor: true },
  ];
  for (const t of types) {
    const exists = await prisma.employeeLoanType.findFirst({ where: { companyId: null, code: t.code } });
    if (!exists) await prisma.employeeLoanType.create({ data: { companyId: null, isActive: true, ...t } });
  }
}

async function main() {
  await seedAdvancePolicy();
  await seedLoanTypes();
  console.log('✅ Seeded advance policy and loan types');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
