import prisma from '../../config/prisma.js';
import { computeAttendance, payrollFields, hhmmToMin } from './attendanceCalc.service.js';

const num = (v) => (v == null ? 0 : Number(v));
const startOfDay = (d) => { const x = new Date(d); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate())); };
const isoWeekday = (d) => { const g = new Date(d).getUTCDay(); return g === 0 ? 7 : g; }; // Mon=1..Sun=7
const minutesFromWorkDate = (ts, workDate) => (ts == null ? null : Math.round((new Date(ts).getTime() - startOfDay(workDate).getTime()) / 60000));

/** Resolve the active attendance policy (company override → global). */
export async function resolvePolicy(companyId, date = new Date()) {
  const rows = await prisma.attendancePolicy.findMany({
    where: { isActive: true, OR: [{ companyId }, { companyId: null }], effectiveFrom: { lte: date } },
    orderBy: { effectiveFrom: 'desc' },
  });
  const active = rows.filter((p) => !p.effectiveTo || new Date(p.effectiveTo) >= date);
  return active.find((p) => p.companyId === companyId) || active.find((p) => p.companyId == null) || null;
}

/** Is `workDate` a public holiday for this company? */
export async function resolveHoliday(companyId, workDate) {
  const d = startOfDay(workDate);
  const holidays = await prisma.holiday.findMany({ where: { isActive: true, OR: [{ companyId }, { companyId: null }] } });
  return holidays.find((h) => {
    const hd = new Date(h.date);
    if (h.isRecurring) return hd.getUTCMonth() === d.getUTCMonth() && hd.getUTCDate() === d.getUTCDate();
    return startOfDay(hd).getTime() === d.getTime();
  }) || null;
}

/** Approved-leave status for an employee on a date, mapped to an attendance status. */
export async function resolveLeaveStatus(companyId, employeeId, workDate) {
  const d = startOfDay(workDate);
  const day = await prisma.leaveRequestDay.findFirst({
    where: { date: { gte: d, lt: new Date(d.getTime() + 86400000) }, leaveRequest: { employeeId, status: 'APPROVED' } },
    include: { leaveRequest: { include: { leaveType: { select: { name: true, code: true } } } } },
  });
  if (!day) return null;
  const name = `${day.leaveRequest.leaveType?.name || ''} ${day.leaveRequest.leaveType?.code || ''}`.toLowerCase();
  if (name.includes('sick')) return 'SICK';
  return 'ON_LEAVE';
}

/** The active shift for an employee on a date (most recent applicable assignment). */
export async function resolveShift(companyId, employeeId, workDate) {
  const d = startOfDay(workDate);
  const assignment = await prisma.shiftAssignment.findFirst({
    where: { companyId, employeeId, isActive: true, startDate: { lte: new Date(d.getTime() + 86400000) }, OR: [{ endDate: null }, { endDate: { gte: d } }] },
    include: { shift: true, schedule: { include: { workDays: true } } },
    orderBy: { startDate: 'desc' },
  });
  return assignment || null;
}

/** Determine the day type for scheduling purposes. */
export async function resolveDayType(companyId, employeeId, workDate, assignment, holiday) {
  if (holiday) return 'HOLIDAY';
  const wd = isoWeekday(workDate);
  // Prefer the employee's schedule work days; fall back to the default work calendar.
  if (assignment?.schedule?.workDays?.length) {
    const day = assignment.schedule.workDays.find((x) => x.weekday === wd);
    if (day && !day.isWorking) return 'OFF_DAY';
    if (!day) return 'OFF_DAY';
    return 'WORKING';
  }
  const cal = await prisma.workCalendar.findFirst({ where: { OR: [{ companyId }, { companyId: null }], isActive: true }, orderBy: { isDefault: 'desc' } });
  const working = cal?.workingDays || [1, 2, 3, 4, 5];
  return working.includes(wd) ? 'WORKING' : 'WEEKEND';
}

/**
 * Compute (and optionally persist) an attendance record for one employee-day from
 * explicit clock times or from the day's raw punches.
 */
export async function computeAndUpsert(companyId, employeeId, workDate, opts = {}, userId = null) {
  const d = startOfDay(workDate);
  const [policy, holiday, leaveStatus, assignment] = await Promise.all([
    resolvePolicy(companyId, d), resolveHoliday(companyId, d), resolveLeaveStatus(companyId, employeeId, d), resolveShift(companyId, employeeId, d),
  ]);
  const dayType = opts.dayTypeOverride || await resolveDayType(companyId, employeeId, d, assignment, holiday);

  // Source clock times: explicit, else derived from punches.
  let { clockIn, clockOut, breakStart, breakEnd } = opts;
  if (!clockIn && !clockOut) {
    const punches = await prisma.attendancePunch.findMany({ where: { companyId, employeeId, workDate: d }, orderBy: { timestamp: 'asc' } });
    for (const p of punches) {
      if (p.type === 'CLOCK_IN' && !clockIn) clockIn = p.timestamp;
      if (p.type === 'CLOCK_OUT') clockOut = p.timestamp;
      if (p.type === 'BREAK_START' && !breakStart) breakStart = p.timestamp;
      if (p.type === 'BREAK_END') breakEnd = p.timestamp;
    }
  }

  const shift = assignment?.shift;
  const shiftStartMin = shift ? hhmmToMin(shift.startTime) : (dayType === 'WORKING' ? 480 : null);
  let shiftEndMin = shift ? hhmmToMin(shift.endTime) : (dayType === 'WORKING' ? 1020 : null);
  if (shift?.crossesMidnight && shiftEndMin != null && shiftStartMin != null && shiftEndMin <= shiftStartMin) shiftEndMin += 1440;

  const computed = computeAttendance({
    shiftStartMin, shiftEndMin,
    clockInMin: minutesFromWorkDate(clockIn, d), clockOutMin: minutesFromWorkDate(clockOut, d),
    breakStartMin: minutesFromWorkDate(breakStart, d), breakEndMin: minutesFromWorkDate(breakEnd, d),
    scheduledBreakMin: shift?.breakMinutes ?? 60,
    dayType, leaveStatus,
    policy: {
      graceInMinutes: shift?.graceInMinutes ?? policy?.graceInMinutes, graceOutMinutes: shift?.graceOutMinutes ?? policy?.graceOutMinutes,
      minHoursHalfDay: num(policy?.minHoursHalfDay) || 4, overtimeThresholdDailyHours: num(policy?.overtimeThresholdDailyHours) || 8,
      roundingMinutes: policy?.roundingMinutes || 0,
      nightStartMin: hhmmToMin(shift?.nightStart || policy?.nightStart || '22:00'), nightEndMin: hhmmToMin(shift?.nightEnd || policy?.nightEnd || '06:00'),
    },
  });
  const pay = payrollFields(computed, { lateDeductionPerMinute: num(policy?.lateDeductionPerMinute) });

  const data = {
    companyId, employeeId, workDate: d, shiftId: shift?.id || null, scheduleId: assignment?.scheduleId || null,
    source: opts.source || 'MANUAL', deviceId: opts.deviceId || null, locationId: opts.locationId || null,
    status: computed.status, clockIn: clockIn || null, clockOut: clockOut || null, breakStart: breakStart || null, breakEnd: breakEnd || null,
    scheduledHours: computed.scheduledHours.toFixed(2), workedHours: computed.workedHours.toFixed(2), breakHours: computed.breakHours.toFixed(2),
    lateMinutes: computed.lateMinutes, earlyDepartureMinutes: computed.earlyDepartureMinutes,
    overtimeHours: computed.overtimeHours.toFixed(2), weekendOvertimeHours: computed.weekendOvertimeHours.toFixed(2), holidayOvertimeHours: computed.holidayOvertimeHours.toFixed(2),
    nightHours: computed.nightHours.toFixed(2), absenceHours: computed.absenceHours.toFixed(2),
    gpsLat: opts.gpsLat ?? null, gpsLng: opts.gpsLng ?? null, remarks: opts.remarks || null, leaveRequestId: opts.leaveRequestId || null,
    payableRegularHours: pay.payableRegularHours.toFixed(2), payableOvertimeHours: pay.payableOvertimeHours.toFixed(2),
    unpaidAbsenceHours: pay.unpaidAbsenceHours.toFixed(2), lateDeductionMinutes: pay.lateDeductionMinutes,
    createdById: userId,
  };

  const record = await prisma.attendanceRecord.upsert({
    where: { companyId_employeeId_workDate: { companyId, employeeId, workDate: d } },
    create: data, update: data,
  });

  // Link raw punches to the record and (re)build exceptions.
  await prisma.attendancePunch.updateMany({ where: { companyId, employeeId, workDate: d, recordId: null }, data: { recordId: record.id } });
  await rebuildExceptions(record, computed);
  return { record, computed };
}

async function rebuildExceptions(record, computed) {
  await prisma.attendanceException.deleteMany({ where: { companyId: record.companyId, employeeId: record.employeeId, workDate: record.workDate, resolved: false } });
  const ex = [];
  if (computed.missingPunch) ex.push({ type: 'MISSING_PUNCH', severity: 'HIGH', message: 'A clock-in or clock-out punch is missing.' });
  if (computed.status === 'ABSENT') ex.push({ type: 'ABSENCE', severity: 'WARNING', message: 'No attendance recorded on a scheduled work day.' });
  if (computed.lateMinutes > 0) ex.push({ type: 'LATE', severity: 'INFORMATION', message: `Late arrival by ${computed.lateMinutes} minute(s).` });
  if (computed.earlyDepartureMinutes > 0) ex.push({ type: 'EARLY_DEPARTURE', severity: 'INFORMATION', message: `Early departure by ${computed.earlyDepartureMinutes} minute(s).` });
  if ((computed.overtimeHours + computed.weekendOvertimeHours + computed.holidayOvertimeHours) > 0) ex.push({ type: 'OVERTIME_UNAPPROVED', severity: 'INFORMATION', message: 'Overtime worked — requires an approved overtime request to be paid.' });
  if (ex.length) await prisma.attendanceException.createMany({ data: ex.map((e) => ({ companyId: record.companyId, employeeId: record.employeeId, workDate: record.workDate, recordId: record.id, ...e })) });
}

export { startOfDay, minutesFromWorkDate, isoWeekday };
