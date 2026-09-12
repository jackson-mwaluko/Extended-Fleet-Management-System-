import prisma from '../../config/prisma.js';

const num = (v) => (v == null ? 0 : Number(v));
const monthRange = (period) => {
  const [y, m] = period.split('-').map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
};
const WORKED = ['PRESENT', 'LATE', 'EARLY_DEPARTURE', 'FIELD_WORK', 'BUSINESS_TRIP'];
const NON_SCHEDULED = ['WEEKEND', 'HOLIDAY', 'OFF_DAY'];

/**
 * Aggregate a period's attendance into PayrollAttendanceInput so the payroll
 * proration engine consumes real worked/absent days. Idempotent per employee.
 */
export async function syncAttendanceToPayroll(companyId, period, { markApproved = false } = {}) {
  const { start, end } = monthRange(period);
  const records = await prisma.attendanceRecord.findMany({ where: { companyId, workDate: { gte: start, lt: end } } });
  const byEmp = new Map();
  for (const r of records) {
    const agg = byEmp.get(r.employeeId) || { scheduledDays: 0, workedDays: 0, absentDays: 0, unpaidLeaveDays: 0 };
    if (!NON_SCHEDULED.includes(r.status)) agg.scheduledDays += 1;
    if (WORKED.includes(r.status)) agg.workedDays += 1;
    else if (r.status === 'HALF_DAY') { agg.workedDays += 0.5; agg.absentDays += 0.5; }
    else if (r.status === 'ABSENT') agg.absentDays += 1;
    else if (r.status === 'SUSPENDED') agg.unpaidLeaveDays += 1;
    byEmp.set(r.employeeId, agg);
  }
  let synced = 0;
  for (const [employeeId, agg] of byEmp) {
    // eslint-disable-next-line no-await-in-loop
    await prisma.payrollAttendanceInput.upsert({
      where: { companyId_employeeId_period: { companyId, employeeId, period } },
      create: { companyId, employeeId, period, scheduledDays: agg.scheduledDays, workedDays: agg.workedDays.toFixed(2), absentDays: agg.absentDays.toFixed(2), unpaidLeaveDays: agg.unpaidLeaveDays.toFixed(2), approved: markApproved },
      update: { scheduledDays: agg.scheduledDays, workedDays: agg.workedDays.toFixed(2), absentDays: agg.absentDays.toFixed(2), unpaidLeaveDays: agg.unpaidLeaveDays.toFixed(2), approved: markApproved },
    });
    synced += 1;
  }
  return { period, employees: synced };
}

/** Build (or rebuild) a timesheet for an employee over a period from attendance records. */
export async function buildTimesheet(companyId, employeeId, periodStart, periodEnd, userId = null) {
  const start = new Date(periodStart); const end = new Date(periodEnd);
  const records = await prisma.attendanceRecord.findMany({ where: { companyId, employeeId, workDate: { gte: start, lte: end } }, orderBy: { workDate: 'asc' } });
  let reg = 0; let ot = 0; let abs = 0;
  const entries = records.map((r) => {
    const regular = num(r.payableRegularHours) || num(r.workedHours);
    const overtime = num(r.overtimeHours) + num(r.weekendOvertimeHours) + num(r.holidayOvertimeHours);
    reg += regular; ot += overtime; abs += num(r.absenceHours);
    return { workDate: r.workDate, attendanceRecordId: r.id, regularHours: regular.toFixed(2), overtimeHours: overtime.toFixed(2), absenceHours: num(r.absenceHours).toFixed(2), status: r.status, remarks: r.remarks };
  });
  const existing = await prisma.timesheet.findUnique({ where: { companyId_employeeId_periodStart: { companyId, employeeId, periodStart: start } } });
  if (existing) await prisma.timesheetEntry.deleteMany({ where: { timesheetId: existing.id } });
  const data = {
    companyId, employeeId, periodStart: start, periodEnd: end, status: 'DRAFT',
    totalRegularHours: reg.toFixed(2), totalOvertimeHours: ot.toFixed(2), totalAbsenceHours: abs.toFixed(2), createdById: userId,
    entries: { create: entries },
  };
  return existing
    ? prisma.timesheet.update({ where: { id: existing.id }, data: { ...data, entries: { create: entries } } })
    : prisma.timesheet.create({ data });
}

export { monthRange };
