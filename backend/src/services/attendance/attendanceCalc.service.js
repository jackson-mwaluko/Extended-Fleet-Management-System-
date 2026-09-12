// Pure attendance calculation engine. All clock/shift times are expressed as
// minutes from midnight of the work date; overnight clock-out and shift-end may
// exceed 1440 (e.g. a 22:00→06:00 shift ends at 1800). No I/O here — the service
// layer converts real timestamps to minutes and persists the result.

const r2 = (n) => Math.round(n * 100) / 100;
const clampNonNeg = (n) => (n < 0 ? 0 : n);

/** "HH:MM" → minutes from midnight (null-safe). */
export function hhmmToMin(s) {
  if (!s || typeof s !== 'string' || !s.includes(':')) return null;
  const [h, m] = s.split(':').map(Number);
  return h * 60 + (m || 0);
}

/** Overlap in minutes between [aS,aE] and [bS,bE]. */
export function overlapMinutes(aS, aE, bS, bE) {
  return clampNonNeg(Math.min(aE, bE) - Math.max(aS, bS));
}

/** Night-time minutes worked, given a (possibly midnight-crossing) night window. */
export function nightMinutes(clockInMin, clockOutMin, nightStartMin, nightEndMin) {
  if (clockInMin == null || clockOutMin == null) return 0;
  // Build the night intervals over the [0, 2880] span covering this date + next morning.
  const intervals = [];
  if (nightEndMin <= nightStartMin) {
    // wraps midnight, e.g. 22:00 (1320) → 06:00 (360)
    intervals.push([0, nightEndMin]); // this morning
    intervals.push([nightStartMin, 1440 + nightEndMin]); // tonight into tomorrow morning
  } else {
    intervals.push([nightStartMin, nightEndMin]);
  }
  return intervals.reduce((sum, [s, e]) => sum + overlapMinutes(clockInMin, clockOutMin, s, e), 0);
}

/**
 * Compute a day's attendance.
 * dayType: 'WORKING' | 'WEEKEND' | 'HOLIDAY' | 'OFF_DAY'
 * leaveStatus: null | 'ON_LEAVE' | 'SICK' | 'BUSINESS_TRIP' | 'FIELD_WORK' | 'SUSPENDED'
 */
export function computeAttendance(input) {
  const {
    shiftStartMin = null, shiftEndMin = null,
    clockInMin = null, clockOutMin = null,
    breakStartMin = null, breakEndMin = null, scheduledBreakMin = 0,
    dayType = 'WORKING', leaveStatus = null,
    policy = {},
  } = input;
  const graceIn = policy.graceInMinutes ?? 10;
  const graceOut = policy.graceOutMinutes ?? 10;
  const minHalf = policy.minHoursHalfDay ?? 4;
  const otThreshold = policy.overtimeThresholdDailyHours ?? 8;
  const rounding = policy.roundingMinutes ?? 0;
  const nightStart = policy.nightStartMin ?? 1320; // 22:00
  const nightEnd = policy.nightEndMin ?? 360; // 06:00

  const zero = {
    scheduledHours: 0, workedHours: 0, breakHours: 0, lateMinutes: 0, earlyDepartureMinutes: 0,
    overtimeHours: 0, normalOvertimeHours: 0, weekendOvertimeHours: 0, holidayOvertimeHours: 0,
    nightHours: 0, absenceHours: 0, missingPunch: false,
  };

  const scheduledHours = (dayType === 'WORKING' && shiftStartMin != null && shiftEndMin != null)
    ? r2((shiftEndMin - shiftStartMin - scheduledBreakMin) / 60) : 0;

  // 1) Leave / suspension overrides everything.
  if (leaveStatus) {
    const map = { ON_LEAVE: 'ON_LEAVE', SICK: 'SICK', BUSINESS_TRIP: 'BUSINESS_TRIP', FIELD_WORK: 'FIELD_WORK', SUSPENDED: 'SUSPENDED' };
    return { ...zero, scheduledHours, status: map[leaveStatus] || 'ON_LEAVE' };
  }

  const hasIn = clockInMin != null;
  const hasOut = clockOutMin != null;

  // 2) No punches at all.
  if (!hasIn && !hasOut) {
    if (dayType === 'HOLIDAY') return { ...zero, status: 'HOLIDAY' };
    if (dayType === 'WEEKEND') return { ...zero, status: 'WEEKEND' };
    if (dayType === 'OFF_DAY') return { ...zero, status: 'OFF_DAY' };
    return { ...zero, scheduledHours, status: 'ABSENT', absenceHours: scheduledHours };
  }

  // 3) Missing one punch — flag it, don't fabricate worked hours.
  if (hasIn !== hasOut) {
    const lateMinutes = (dayType === 'WORKING' && hasIn && shiftStartMin != null) ? clampNonNeg(clockInMin - shiftStartMin - graceIn) : 0;
    return { ...zero, scheduledHours, lateMinutes, missingPunch: true, status: lateMinutes > 0 ? 'LATE' : 'PRESENT' };
  }

  // 4) Both punches present.
  let breakMin = scheduledBreakMin;
  if (breakStartMin != null && breakEndMin != null) breakMin = clampNonNeg(breakEndMin - breakStartMin);
  let workedMin = clampNonNeg(clockOutMin - clockInMin - breakMin);
  if (rounding > 0) workedMin = Math.round(workedMin / rounding) * rounding;
  const workedHours = r2(workedMin / 60);
  const breakHours = r2(breakMin / 60);

  const lateMinutes = (dayType === 'WORKING' && shiftStartMin != null) ? clampNonNeg(clockInMin - shiftStartMin - graceIn) : 0;
  const earlyDepartureMinutes = (dayType === 'WORKING' && shiftEndMin != null) ? clampNonNeg(shiftEndMin - clockOutMin - graceOut) : 0;
  const nightHours = r2(nightMinutes(clockInMin, clockOutMin, nightStart, nightEnd) / 60);

  let normalOvertimeHours = 0; let weekendOvertimeHours = 0; let holidayOvertimeHours = 0; let absenceHours = 0;
  if (dayType === 'WORKING') {
    normalOvertimeHours = r2(clampNonNeg(workedHours - otThreshold));
    absenceHours = r2(clampNonNeg(scheduledHours - workedHours));
  } else if (dayType === 'HOLIDAY') {
    holidayOvertimeHours = workedHours;
  } else {
    // WEEKEND or OFF_DAY
    weekendOvertimeHours = workedHours;
  }
  const overtimeHours = normalOvertimeHours;

  let status;
  if (dayType === 'HOLIDAY') status = 'HOLIDAY';
  else if (dayType === 'WEEKEND') status = 'WEEKEND';
  else if (dayType === 'OFF_DAY') status = 'OFF_DAY';
  else if (workedHours < minHalf) status = 'HALF_DAY';
  else if (lateMinutes > 0) status = 'LATE';
  else if (earlyDepartureMinutes > 0) status = 'EARLY_DEPARTURE';
  else status = 'PRESENT';

  return {
    scheduledHours, workedHours, breakHours, lateMinutes, earlyDepartureMinutes,
    overtimeHours, normalOvertimeHours, weekendOvertimeHours, holidayOvertimeHours,
    nightHours, absenceHours, missingPunch: false, status,
  };
}

/** Derive payroll-facing fields from a computed day + approved-overtime hours. */
export function payrollFields(computed, { approvedOvertimeHours = 0, lateDeductionPerMinute = 0, absenceUnpaid = true } = {}) {
  const payableRegularHours = r2(Math.min(computed.workedHours, computed.scheduledHours || computed.workedHours));
  const payableOvertimeHours = r2(approvedOvertimeHours);
  const unpaidAbsenceHours = absenceUnpaid ? r2(computed.absenceHours) : 0;
  const lateDeductionMinutes = computed.lateMinutes;
  return { payableRegularHours, payableOvertimeHours, unpaidAbsenceHours, lateDeductionMinutes, lateDeductionAmount: r2(lateDeductionMinutes * lateDeductionPerMinute) };
}

export default { hhmmToMin, overlapMinutes, nightMinutes, computeAttendance, payrollFields };
