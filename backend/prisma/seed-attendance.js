import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function seedPolicy() {
  const existing = await prisma.attendancePolicy.findFirst({ where: { companyId: null, name: 'Group attendance policy' } });
  if (existing) return existing;
  return prisma.attendancePolicy.create({
    data: {
      companyId: null, name: 'Group attendance policy', isActive: true,
      graceInMinutes: 10, graceOutMinutes: 10, minHoursHalfDay: '4', minHoursFullDay: '8',
      overtimeThresholdDailyHours: '8', roundingMinutes: 0, lateDeductionPerMinute: '0',
      weekendOvertimeMultiplier: '2', holidayOvertimeMultiplier: '2', normalOvertimeMultiplier: '1.5', nightShiftMultiplier: '1.25',
      nightStart: '22:00', nightEnd: '06:00', gpsRequired: false, autoCalcOvertime: true,
      requireCorrectionSupervisor: true, requireCorrectionHr: true, requireOvertimeManager: true, requireOvertimeHr: false,
    },
  });
}

async function seedShifts() {
  const shifts = [
    { code: 'DAY', name: 'Day shift', startTime: '08:00', endTime: '17:00', breakMinutes: 60, crossesMidnight: false, isNight: false },
    { code: 'NIGHT', name: 'Night shift', startTime: '22:00', endTime: '06:00', breakMinutes: 30, crossesMidnight: true, isNight: true, nightStart: '22:00', nightEnd: '06:00' },
    { code: 'WKSHOP', name: 'Workshop early', startTime: '07:00', endTime: '16:00', breakMinutes: 60, crossesMidnight: false, isNight: false },
  ];
  const created = [];
  for (const s of shifts) {
    // eslint-disable-next-line no-await-in-loop
    const exists = await prisma.shift.findFirst({ where: { companyId: null, code: s.code } });
    // eslint-disable-next-line no-await-in-loop
    created.push(exists || await prisma.shift.create({ data: { companyId: null, isActive: true, ...s } }));
  }
  return created;
}

async function seedSchedule(dayShiftId) {
  const existing = await prisma.workSchedule.findFirst({ where: { companyId: null, name: 'Standard office (Mon–Fri)' } });
  if (existing) return existing;
  return prisma.workSchedule.create({
    data: {
      companyId: null, name: 'Standard office (Mon–Fri)', type: 'FIXED', workType: 'OFFICE', dailyHours: '8', weeklyHours: '40', breakMinutes: 60,
      workDays: { create: [1, 2, 3, 4, 5, 6, 7].map((wd) => ({ weekday: wd, isWorking: wd <= 5, startTime: wd <= 5 ? '08:00' : null, endTime: wd <= 5 ? '17:00' : null, breakMinutes: wd <= 5 ? 60 : 0, shiftId: wd <= 5 ? dayShiftId : null })) },
    },
  });
}

async function main() {
  await seedPolicy();
  const shifts = await seedShifts();
  await seedSchedule(shifts[0].id);
  console.log('✅ Seeded attendance policy, shifts and a standard schedule');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
