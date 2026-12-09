import prisma from '../config/prisma.js';

// ── Pure date helpers (UTC to stay timezone-stable) ───

export const ymd = (d) => new Date(d).toISOString().slice(0, 10);

/** ISO weekday: Monday = 1 … Sunday = 7. */
export const isoWeekday = (d) => {
  const wd = new Date(d).getUTCDay(); // 0 = Sun
  return wd === 0 ? 7 : wd;
};

/** Inclusive list of dates (UTC midnight) from start to end. */
export function eachDate(start, end) {
  const out = [];
  const cur = new Date(Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate()));
  const last = new Date(Date.UTC(new Date(end).getUTCFullYear(), new Date(end).getUTCMonth(), new Date(end).getUTCDate()));
  while (cur <= last) {
    out.push(new Date(cur));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/**
 * PURE working-day calculation. Given the calendar's working weekdays, a set of
 * holiday date-strings, and the policy's include flags, break the requested span
 * into day records and sum the counted (chargeable) days. Half-day periods on the
 * first/last day count as 0.5.
 *
 * @returns {{ days: Array, totalDays: number }}
 */
export function computeLeaveDays({
  start, end,
  startPeriod = 'FULL_DAY', endPeriod = 'FULL_DAY',
  workingDays = [1, 2, 3, 4, 5],
  holidays = new Map(),           // Map<'YYYY-MM-DD', name>
  includeWeekends = false,
  includePublicHolidays = false,
}) {
  const dates = eachDate(start, end);
  const single = dates.length === 1;
  const days = dates.map((d, i) => {
    const weekday = isoWeekday(d);
    const isWorkingDay = includeWeekends ? true : workingDays.includes(weekday);
    const key = ymd(d);
    const isHoliday = holidays.has(key);
    const counted = isWorkingDay && (includePublicHolidays || !isHoliday);

    let period = 'FULL_DAY';
    if (single) period = startPeriod;
    else if (i === 0) period = startPeriod;
    else if (i === dates.length - 1) period = endPeriod;

    const dayValue = counted ? (period === 'FULL_DAY' ? 1 : 0.5) : 0;
    return {
      date: d,
      period,
      dayValue,
      isWorkingDay,
      isHoliday,
      holidayName: isHoliday ? holidays.get(key) : null,
      counted: counted && dayValue > 0,
    };
  });

  const totalDays = days.reduce((sum, d) => sum + d.dayValue, 0);
  return { days, totalDays: Math.round(totalDays * 100) / 100 };
}

// ── DB-backed resolver ────────────────────────────────

/** Resolve the working calendar (working weekdays) for a company. */
export async function resolveWorkingDays(companyId) {
  const cal = await prisma.workCalendar.findFirst({
    where: { companyId: companyId ?? undefined, deletedAt: null, isActive: true },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  });
  return cal?.workingDays?.length ? cal.workingDays : [1, 2, 3, 4, 5];
}

/** Build a Map of holiday date-strings → name for a company across a span. */
export async function resolveHolidays(companyId, start, end) {
  const rows = await prisma.holiday.findMany({
    where: { companyId: companyId ?? undefined, deletedAt: null, isActive: true },
  });
  const map = new Map();
  const inRange = eachDate(start, end).map(ymd);
  const rangeSet = new Set(inRange);
  for (const h of rows) {
    if (h.isRecurring) {
      // match by month/day for any year in the requested span
      const mmdd = ymd(h.date).slice(5); // MM-DD
      for (const day of inRange) if (day.slice(5) === mmdd) map.set(day, h.name);
    } else {
      const key = ymd(h.date);
      if (rangeSet.has(key)) map.set(key, h.name);
    }
  }
  return map;
}

/** Full calculation for a request, resolving calendar + holidays from the DB. */
export async function calculateLeave({ companyId, start, end, startPeriod, endPeriod, policy }) {
  const [workingDays, holidays] = await Promise.all([
    resolveWorkingDays(companyId),
    resolveHolidays(companyId, start, end),
  ]);
  return computeLeaveDays({
    start, end, startPeriod, endPeriod, workingDays, holidays,
    includeWeekends: policy?.includeWeekends ?? false,
    includePublicHolidays: policy?.includePublicHolidays ?? false,
  });
}

export default { computeLeaveDays, calculateLeave, resolveWorkingDays, resolveHolidays, eachDate, isoWeekday, ymd };
