/*
 * The HR dashboard: headcount (drivers and staff) against last month, who is
 * on duty / on leave / absent today, this month's leave by type, headcount by
 * department, upcoming events, and — for people with payroll access — the
 * latest payroll with its stage, name discrepancies and runs to review.
 *
 * Days and months are East Africa Time (UTC+3), as everywhere else in the app.
 */
import prisma from '../../config/prisma.js';
import { round2 } from '../finance/money.js';
import { employeeScopeWhere, hrCompanyScopeWhere } from '../../utils/hrScope.js';
import { accessiblePayrollCompanyIds, payrollScopeWhere } from '../../utils/payrollAccess.js';
import { namesFor, needsReview } from '../payroll/names.service.js';

const EAT = 3 * 3600e3;
const WORKFORCE = ['ACTIVE', 'PROBATION', 'ON_LEAVE', 'SUSPENDED'];
const PENDING_LEAVE = ['SUBMITTED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINAL_APPROVAL'];
const TAKEN_LEAVE = ['APPROVED', 'COMPLETED'];
const NOT_COUNTED = ['DRAFT', 'IMPORTING_INPUTS', 'CALCULATING', 'CANCELLED', 'REVERSED'];
const PAYROLL_REVIEW = ['REVIEW_REQUIRED', 'PENDING_HR_REVIEW', 'PENDING_FINANCE_REVIEW', 'PENDING_GENERAL_MANAGER_REVIEW', 'PENDING_FINAL_APPROVAL'];

/** Attendance statuses grouped the way the dashboard shows them. */
export const ATTENDANCE_GROUP = {
  PRESENT: 'present', LATE: 'present', EARLY_DEPARTURE: 'present', HALF_DAY: 'present', FIELD_WORK: 'present', BUSINESS_TRIP: 'present',
  ABSENT: 'absent',
  ON_LEAVE: 'leave', SICK: 'leave',
  OFF_DAY: 'off', WEEKEND: 'off', HOLIDAY: 'off', SUSPENDED: 'off',
};

/** Payroll stages shown on the stepper, and the run statuses in each. */
export const PAYROLL_STAGES = ['Preparation', 'Review', 'Approval', 'Payment'];
export function payrollStage(status) {
  if (['DRAFT', 'IMPORTING_INPUTS', 'CALCULATING', 'CALCULATED'].includes(status)) return 0;
  if (['REVIEW_REQUIRED', 'PENDING_HR_REVIEW', 'PENDING_FINANCE_REVIEW', 'PENDING_GENERAL_MANAGER_REVIEW'].includes(status)) return 1;
  if (['PENDING_FINAL_APPROVAL', 'APPROVED', 'LOCKED'].includes(status)) return 2;
  return 3;
}
const PAID = ['PAID', 'COMPLETED', 'STATUTORY_REMITTANCE_PENDING'];

/** EAT calendar day of a moment, as a UTC-midnight Date (how @db.Date stores it). */
export function eatDay(now = new Date()) {
  const d = new Date(now.getTime() + EAT);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
const monthCode = (d) => d.toISOString().slice(0, 7);
export function previousMonth(code) {
  const [y, m] = code.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
export const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
export const change = (now, before) => (before ? Math.round(((now - before) / before) * 1000) / 10 : null);

/** Was this person on the books on `date`? (started before it and had not left) */
export function employedOn(e, date) {
  if (e.status === 'DRAFT') return false;
  const start = e.employmentStartDate || e.createdAt;
  if (start && new Date(start) >= date) return false;
  if (e.terminationDate && new Date(e.terminationDate) < date) return false;
  return true;
}

/** The top `n` entries of a count map, the rest folded into "Other". */
export function topWithOther(entries, n, otherLabel = 'Other') {
  const sorted = [...entries].sort((a, b) => b.count - a.count);
  const top = sorted.slice(0, n);
  const rest = sorted.slice(n).reduce((s, x) => s + x.count, 0);
  return rest ? [...top, { id: null, name: otherLabel, count: rest }] : top;
}

/** Sum of the latest run per category in one period. */
function periodTotal(runs) {
  const latest = new Map();
  for (const r of runs) if (!latest.has(r.category || 'ALL')) latest.set(r.category || 'ALL', r); // runs come newest first
  const list = [...latest.values()];
  return { gross: round2(list.reduce((s, r) => s + Number(r.totalGross || 0), 0)), net: round2(list.reduce((s, r) => s + Number(r.totalNet || 0), 0)), runs: list };
}

async function payrollBlock(user, actingCompanyId, now, workforceIds) {
  const ids = await accessiblePayrollCompanyIds(user);
  if (ids !== 'ALL' && !ids.length) return null;
  const scope = await payrollScopeWhere(user, actingCompanyId);
  const today = eatDay(now);
  const [runs, upcomingPay] = await Promise.all([
    prisma.payrollRun.findMany({ where: { ...scope, status: { notIn: NOT_COUNTED } }, orderBy: { createdAt: 'desc' }, take: 120, select: { id: true, periodId: true, reference: true, category: true, status: true, currency: true, totalGross: true, totalNet: true, createdAt: true } }),
    prisma.payrollPeriod.findMany({ where: { ...scope, payDate: { gte: today, lte: new Date(today.getTime() + 45 * 86400e3) } }, orderBy: { payDate: 'asc' }, take: 3, select: { id: true, name: true, payDate: true } }),
  ]);
  const periodIds = [...new Set(runs.map((r) => r.periodId))];
  const periods = periodIds.length ? await prisma.payrollPeriod.findMany({ where: { id: { in: periodIds } }, select: { id: true, name: true, periodCode: true, payDate: true } }) : [];
  const periodBy = new Map(periods.map((p) => [p.id, p]));
  const byCode = new Map();
  for (const r of runs) {
    const code = periodBy.get(r.periodId)?.periodCode;
    if (!code) continue;
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push(r);
  }
  const latestCode = [...byCode.keys()].sort().pop() || null;
  let summary = null;
  if (latestCode) {
    const current = periodTotal(byCode.get(latestCode));
    const prevRuns = byCode.get(previousMonth(latestCode));
    const previous = prevRuns ? periodTotal(prevRuns) : null;
    const stage = Math.min(...current.runs.map((r) => payrollStage(r.status)));
    const period = periodBy.get(current.runs[0].periodId);
    summary = {
      periodCode: latestCode,
      periodName: period?.name || latestCode,
      currency: current.runs[0].currency || 'TZS',
      gross: current.gross,
      net: current.net,
      previousGross: previous?.gross ?? null,
      change: previous ? change(current.gross, previous.gross) : null,
      stage,
      stages: PAYROLL_STAGES,
      paid: current.runs.every((r) => PAID.includes(r.status)),
      runId: current.runs[0].id,
    };
  }
  const reviewRuns = runs.filter((r) => PAYROLL_REVIEW.includes(r.status));

  let discrepancies = 0;
  try {
    const names = await namesFor(workforceIds);
    for (const v of names.values()) if (needsReview(v)) discrepancies += 1;
  } catch { /* identity tables unavailable: no alert */ }

  return {
    summary,
    awaiting: reviewRuns.length,
    reviewRunId: reviewRuns[0]?.id || null,
    discrepancies,
    events: upcomingPay.map((p) => ({ date: p.payDate, title: `Payroll pay day (${p.name})`, kind: 'payroll', link: '/payroll/runs' })),
  };
}

export async function buildHrDashboard(user, actingCompanyId, { now = new Date() } = {}) {
  const scope = await employeeScopeWhere(user, actingCompanyId);
  const companyScope = await hrCompanyScopeWhere(user, actingCompanyId);
  const base = { AND: [scope, { deletedAt: null }] };
  const today = eatDay(now);
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const nextMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  const soon = new Date(today.getTime() + 45 * 86400e3);

  const [people, byStatusRaw, openOnboarding, openOffboarding, totalDrivers, activeDrivers, pendingLeave, attendanceRaw, leaveToday, leaveMonth, holidays, pendingSoon] = await Promise.all([
    prisma.employee.findMany({ where: base, select: { id: true, status: true, staffType: true, employmentStartDate: true, createdAt: true, terminationDate: true, departmentId: true, department: { select: { name: true } } } }),
    prisma.employee.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    prisma.onboardingWorkflow.count({ where: { AND: [companyScope, { deletedAt: null, status: 'IN_PROGRESS' }] } }),
    prisma.offboardingWorkflow.count({ where: { AND: [companyScope, { deletedAt: null, status: 'IN_PROGRESS' }] } }),
    prisma.driverProfile.count({ where: { AND: [companyScope, { deletedAt: null }] } }).catch(() => 0),
    prisma.driverProfile.count({ where: { AND: [companyScope, { deletedAt: null, isActive: true, opStatus: { not: 'SUSPENDED' } }] } }).catch(() => 0),
    prisma.leaveRequest.count({ where: { AND: [companyScope, { deletedAt: null, status: { in: PENDING_LEAVE } }] } }).catch(() => 0),
    prisma.attendanceRecord.groupBy({ by: ['status'], where: { AND: [companyScope, { workDate: today }] }, _count: { _all: true } }).catch(() => []),
    prisma.leaveRequest.findMany({ where: { AND: [companyScope, { deletedAt: null, status: { in: TAKEN_LEAVE }, startDate: { lte: new Date(today.getTime() + 86400e3 - 1) }, endDate: { gte: today } }] }, select: { employeeId: true } }).catch(() => []),
    prisma.leaveRequest.findMany({ where: { AND: [companyScope, { deletedAt: null, status: { in: [...TAKEN_LEAVE, ...PENDING_LEAVE] }, startDate: { lt: nextMonth }, endDate: { gte: monthStart } }] }, select: { leaveTypeId: true, leaveType: { select: { name: true, colorHex: true } } } }).catch(() => []),
    prisma.holiday.findMany({ where: { AND: [{ OR: [companyScope, { companyId: null }] }, { isActive: true, deletedAt: null }] }, select: { id: true, name: true, date: true, isRecurring: true } }).catch(() => []),
    prisma.leaveRequest.findMany({ where: { AND: [companyScope, { deletedAt: null, status: { in: PENDING_LEAVE }, startDate: { gte: today, lte: soon } }] }, orderBy: { startDate: 'asc' }, take: 3, select: { id: true, startDate: true, employee: { select: { firstName: true, lastName: true } } } }).catch(() => []),
  ]);

  // Headcount: the workforce today, and on the first of this month.
  const workforce = people.filter((e) => WORKFORCE.includes(e.status));
  const drivers = workforce.filter((e) => e.staffType === 'DRIVER').length;
  const lastMonth = people.filter((e) => employedOn(e, monthStart)).length;
  const headcount = workforce.length;
  const joined = people.filter((e) => { const s = e.employmentStartDate || e.createdAt; return e.status !== 'DRAFT' && s && new Date(s) >= monthStart; }).length;
  const left = people.filter((e) => e.terminationDate && new Date(e.terminationDate) >= monthStart && new Date(e.terminationDate) < nextMonth).length;

  // Today.
  const groups = { present: 0, absent: 0, leave: 0, off: 0 };
  for (const r of attendanceRaw) groups[ATTENDANCE_GROUP[r.status] || 'off'] += r._count._all;
  const onLeave = Math.max(groups.leave, new Set(leaveToday.map((l) => l.employeeId)).size);
  const recorded = groups.present + groups.absent + groups.off + groups.leave;
  const today_ = {
    recorded,
    present: groups.present,
    absent: groups.absent,
    onLeave,
    off: groups.off,
    notRecorded: Math.max(0, headcount - groups.present - groups.absent - groups.off - onLeave),
    presentPct: pct(groups.present, headcount),
    absentPct: pct(groups.absent, headcount),
    onLeavePct: pct(onLeave, headcount),
    offPct: pct(groups.off, headcount),
  };

  // Leave this month, by type.
  const leaveCounts = new Map();
  for (const l of leaveMonth) {
    const cur = leaveCounts.get(l.leaveTypeId) || { id: l.leaveTypeId, name: l.leaveType?.name || 'Leave', colorHex: l.leaveType?.colorHex || null, count: 0 };
    cur.count += 1;
    leaveCounts.set(l.leaveTypeId, cur);
  }
  const leaveByType = topWithOther([...leaveCounts.values()], 3, 'Other Leave');

  // Departments.
  const deptCounts = new Map();
  for (const e of workforce) {
    const key = e.departmentId || '__none__';
    const cur = deptCounts.get(key) || { id: e.departmentId || null, name: e.department?.name || 'No department', count: 0 };
    cur.count += 1;
    deptCounts.set(key, cur);
  }
  const byDepartment = topWithOther([...deptCounts.values()], 5);

  // Events: holidays (recurring ones on this year's date) and leave to decide.
  const events = [];
  for (const h of holidays) {
    let d = new Date(h.date);
    if (h.isRecurring) {
      d = new Date(Date.UTC(today.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      if (d < today) d = new Date(Date.UTC(today.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate()));
    }
    if (d >= today && d <= soon) events.push({ date: d, title: `Public holiday – ${h.name}`, kind: 'holiday', link: '/leave/config' });
  }
  for (const l of pendingSoon) {
    events.push({ date: l.startDate, title: `Leave approval deadline – ${[l.employee?.firstName, l.employee?.lastName].filter(Boolean).join(' ')}`, kind: 'leave', link: '/leave/approvals' });
  }

  const payroll = await payrollBlock(user, actingCompanyId, now, workforce.map((e) => e.id)).catch(() => null);
  if (payroll) events.push(...payroll.events);
  events.sort((a, b) => new Date(a.date) - new Date(b.date));

  const byStatus = byStatusRaw.map((r) => ({ status: r.status, count: r._count._all }));
  return {
    // Kept for older screens.
    total: people.length,
    active: people.filter((e) => e.status === 'ACTIVE').length,
    onboarding: people.filter((e) => e.status === 'ONBOARDING').length,
    byStatus,
    openOnboarding,
    openOffboarding,
    drivers: { total: totalDrivers, active: activeDrivers, activePercent: totalDrivers ? Math.round((activeDrivers / totalDrivers) * 100) : 0 },
    pendingLeave,
    attendanceToday: recorded,
    // The dashboard.
    headcount: { total: headcount, drivers, staff: headcount - drivers, lastMonth, change: change(headcount, lastMonth), joined, left },
    today: today_,
    leave: { month: monthCode(today), byType: leaveByType, total: leaveMonth.length },
    byDepartment,
    events: events.slice(0, 6),
    payroll: payroll
      ? { awaiting: payroll.awaiting, reviewRunId: payroll.reviewRunId, summary: payroll.summary, discrepancies: payroll.discrepancies }
      : null,
  };
}
