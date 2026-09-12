/**
 * Safe one-time repair for V31 demo TC capacity overrides.
 *
 * It only removes the exact demo values shipped in V31:
 * - SCG company override 5 permanent / 3 handover
 * - TC-001 6/2, TC-002 4/1, TC-003 null/4
 *
 * Any value that has been changed by an administrator is left untouched.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const same = (a, b) => (a == null ? null : Number(a)) === (b == null ? null : Number(b));

async function main() {
  const company = await prisma.company.findFirst({ where: { code: 'SCG' }, select: { id: true, name: true } });
  if (!company) {
    console.log('SCG company not found. Nothing to repair.');
    return;
  }

  const fleetSetting = await prisma.fleetSetting.findUnique({ where: { companyId: company.id } });
  if (fleetSetting && same(fleetSetting.maxTrucksPerCoordinator, 5) && same(fleetSetting.maxHandoverTrucksPerCoordinator, 3)) {
    await prisma.fleetSetting.update({
      where: { companyId: company.id },
      data: { maxTrucksPerCoordinator: null, maxHandoverTrucksPerCoordinator: null },
    });
    console.log('Cleared V31 SCG company capacity demo override (5/3).');
  } else {
    console.log('SCG company capacity is not the V31 demo 5/3 value; left unchanged.');
  }

  const employees = await prisma.employee.findMany({
    where: { companyId: company.id, employeeNo: { in: ['SSN-TC-001', 'SSN-TC-002', 'SSN-TC-003'] } },
    select: { id: true, employeeNo: true },
  });
  const expected = {
    'SSN-TC-001': [6, 2],
    'SSN-TC-002': [4, 1],
    'SSN-TC-003': [null, 4],
  };

  let cleared = 0;
  for (const employee of employees) {
    const row = await prisma.fleetCoordinatorCapacity.findUnique({
      where: { companyId_coordinatorId: { companyId: company.id, coordinatorId: employee.id } },
    });
    if (!row) continue;
    const [maxTrucks, maxHandoverTrucks] = expected[employee.employeeNo] || [];
    if (same(row.maxTrucks, maxTrucks) && same(row.maxHandoverTrucks, maxHandoverTrucks)) {
      await prisma.fleetCoordinatorCapacity.delete({ where: { id: row.id } });
      cleared += 1;
      console.log(`Cleared V31 demo override for ${employee.employeeNo}.`);
    } else {
      console.log(`${employee.employeeNo} has a non-demo capacity value; left unchanged.`);
    }
  }

  const globals = await prisma.setting.findMany({
    where: { key: { in: ['fleet.defaultMaxTrucksPerCoordinator', 'fleet.defaultMaxHandoverTrucksPerCoordinator'] } },
    select: { key: true, value: true },
  });
  console.log('Current global TC settings:', Object.fromEntries(globals.map((r) => [r.key, r.value])));
  console.log(`Repair complete. Removed ${cleared} seeded individual override(s).`);
}

main()
  .catch((error) => { console.error(error); process.exit(1); })
  .finally(async () => prisma.$disconnect());
