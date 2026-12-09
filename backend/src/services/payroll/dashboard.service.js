/*
 * The Payroll dashboard: personnel (drivers and staff), this month's gross and
 * net against last month, the trend, recent runs, runs needing review, name
 * discrepancies, and the month-on-month movement — who is new and why, who
 * left and why, and what changed for everyone else — so the difference between
 * two payrolls adds up line by line:
 *
 *   last month's gross + new people − people who left + changes = this month's gross
 *
 * A month's figures come from its calculated runs (not drafts, cancelled or
 * reversed ones); when an employee is in more than one run for the same month
 * (a re-run, a correction) the latest run counts. `final` says whether every
 * counted run of the month is locked or later.
 */
import prisma from '../../config/prisma.js';
import { round2 } from '../finance/money.js';
import { FINAL_RUN } from './reports.service.js';
import { namesFor, needsReview } from './names.service.js';

export const NOT_COUNTED = ['DRAFT', 'IMPORTING_INPUTS', 'CALCULATING', 'CANCELLED', 'REVERSED'];
export const NEEDS_REVIEW = ['REVIEW_REQUIRED', 'PENDING_HR_REVIEW', 'PENDING_FINANCE_REVIEW', 'PENDING_GENERAL_MANAGER_REVIEW', 'PENDING_FINAL_APPROVAL'];
const ACTIVE = ['ACTIVE', 'PROBATION', 'ON_LEAVE', 'SUSPENDED'];
const EXIT = ['RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED'];
export const POPULATIONS = ['ALL', 'DRIVERS', 'STAFF'];
const MONTHS = [3, 6, 12];

const n = (v) => Number(v || 0);
const isDriverLine = (l) => l.category === 'DRIVER';
export const inPopulation = (population) => (l) => (population === 'DRIVERS' ? isDriverLine(l) : population === 'STAFF' ? !isDriverLine(l) : true);

/** "2026-12" → "2026-11". */
export function previousMonth(code) {
  const [y, m] = code.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
/** The `count` months ending with `last`, oldest first. */
export function monthsEnding(last, count) {
  const out = [last];
  while (out.length < count) out.unshift(previousMonth(out[0]));
  return out;
}
const thisMonth = (now = new Date()) => new Date(now.getTime() + 3 * 3600e3).toISOString().slice(0, 7);
const inMonth = (date, code) => Boolean(date) && new Date(date).toISOString().slice(0, 7) === code;
const day = (date) => new Date(date).toISOString().slice(0, 10);

function totals(lines) {
  return {
    headcount: lines.length,
    drivers: lines.filter(isDriverLine).length,
    staff: lines.filter((l) => !isDriverLine(l)).length,
    gross: round2(lines.reduce((s, l) => s + n(l.grossPay), 0)),
    net: round2(lines.reduce((s, l) => s + n(l.netPay), 0)),
    deductions: round2(lines.reduce((s, l) => s + n(l.totalDeductions), 0)),
    employerCost: round2(lines.reduce((s, l) => s + n(l.employerCost), 0)),
  };
}

/** Why one person's pay moved between two months, in words. */
export function changeReasons(before, now) {
  const out = [];
  const money = (v) => `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v)).toLocaleString('en-US')}`;
  const basic = n(now.basicSalary) - n(before.basicSalary);
  const pNow = n(now.prorationFactor ?? 1);
  const pBefore = n(before.prorationFactor ?? 1);
  if (Math.abs(pNow - pBefore) >= 0.005) out.push(`Paid for ${Math.round(pNow * 100)}% of the month (was ${Math.round(pBefore * 100)}%)`);
  if (Math.abs(basic) >= 1) out.push(`Basic salary ${money(basic)}`);
  const other = (n(now.grossPay) - n(now.basicSalary)) - (n(before.grossPay) - n(before.basicSalary));
  if (Math.abs(other) >= 1) out.push(`${isDriverLine(now) ? 'Trip pay, allowances and overtime' : 'Allowances and overtime'} ${money(other)}`);
  const ded = n(now.totalDeductions) - n(before.totalDeductions);
  if (Math.abs(ded) >= 1) out.push(`Deductions ${money(ded)}`);
  return out;
}

export async function dashboard(scope, { months = 6, population = 'ALL', now = new Date() } = {}) {
  const span = MONTHS.includes(Number(months)) ? Number(months) : 6;
  const pop = POPULATIONS.includes(population) ? population : 'ALL';
  const keep = inPopulation(pop);

  const [runs, periods, people] = await Promise.all([
    prisma.payrollRun.findMany({ where: { ...scope, status: { notIn: ['CANCELLED'] } }, orderBy: { createdAt: 'desc' }, take: 300, select: { id: true, periodId: true, reference: true, category: true, status: true, currency: true, employeeCount: true, totalGross: true, totalNet: true, createdAt: true } }),
    prisma.payrollPeriod.findMany({ where: scope, select: { id: true, periodCode: true } }),
    prisma.employee.groupBy({ by: ['staffType'], where: { ...scope, status: { in: ACTIVE } }, _count: { _all: true } }),
  ]);
  const codeOf = new Map(periods.map((p) => [p.id, p.periodCode]));
  const counted = runs.filter((r) => !NOT_COUNTED.includes(r.status) && /^\d{4}-\d{2}$/.test(codeOf.get(r.periodId) || ''));
  const latestCode = counted.map((r) => codeOf.get(r.periodId)).sort().pop() || thisMonth(now);
  const window = monthsEnding(latestCode, span);
  const wanted = new Set([...window, previousMonth(window[0])]);
  const windowRuns = counted.filter((r) => wanted.has(codeOf.get(r.periodId)));

  const rawLines = windowRuns.length ? await prisma.payrollRunEmployee.findMany({
    where: { payrollRunId: { in: windowRuns.map((r) => r.id) } },
    select: { employeeId: true, payrollRunId: true, category: true, basicSalary: true, grossPay: true, netPay: true, totalDeductions: true, employerCost: true, prorationFactor: true },
  }) : [];
  // One line per employee per month: the latest run wins.
  const runBy = new Map(windowRuns.map((r) => [r.id, r]));
  const byMonth = new Map();
  for (const l of rawLines) {
    const run = runBy.get(l.payrollRunId);
    const code = codeOf.get(run.periodId);
    if (!byMonth.has(code)) byMonth.set(code, new Map());
    const seen = byMonth.get(code).get(l.employeeId);
    if (!seen || runBy.get(seen.payrollRunId).createdAt < run.createdAt) byMonth.get(code).set(l.employeeId, l);
  }
  const linesOf = (code) => [...(byMonth.get(code)?.values() || [])].filter(keep);
  const finalOf = (code) => {
    const rs = windowRuns.filter((r) => codeOf.get(r.periodId) === code);
    return rs.length > 0 && rs.every((r) => FINAL_RUN.includes(r.status));
  };

  const trend = window.map((code) => {
    const all = [...(byMonth.get(code)?.values() || [])];
    const t = totals(all.filter(keep));
    return { period: code, gross: t.gross, net: t.net, headcount: t.headcount, driversGross: round2(all.filter(isDriverLine).reduce((s, l) => s + n(l.grossPay), 0)), staffGross: round2(all.filter((l) => !isDriverLine(l)).reduce((s, l) => s + n(l.grossPay), 0)), final: finalOf(code), hasData: all.length > 0 };
  });

  // This month against last month.
  const prevCode = previousMonth(latestCode);
  const nowLines = linesOf(latestCode);
  const prevLines = linesOf(prevCode);
  const nowBy = new Map(nowLines.map((l) => [l.employeeId, l]));
  const prevBy = new Map(prevLines.map((l) => [l.employeeId, l]));
  const joinedIds = nowLines.filter((l) => !prevBy.has(l.employeeId)).map((l) => l.employeeId);
  const leftIds = prevLines.filter((l) => !nowBy.has(l.employeeId)).map((l) => l.employeeId);
  const stayIds = nowLines.filter((l) => prevBy.has(l.employeeId)).map((l) => l.employeeId);

  const changed = stayIds
    .map((id) => ({ id, before: prevBy.get(id), now: nowBy.get(id) }))
    .map((c) => ({ ...c, grossChange: round2(n(c.now.grossPay) - n(c.before.grossPay)), netChange: round2(n(c.now.netPay) - n(c.before.netPay)) }))
    .filter((c) => Math.abs(c.grossChange) >= 1 || Math.abs(c.netChange) >= 1)
    .sort((a, b) => Math.abs(b.grossChange) - Math.abs(a.grossChange));

  const listed = [...joinedIds, ...leftIds, ...changed.slice(0, 25).map((c) => c.id)];
  const [employees, earlier] = await Promise.all([
    listed.length ? prisma.employee.findMany({ where: { id: { in: listed } }, select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, staffType: true, status: true, employmentStartDate: true, terminationDate: true, department: { select: { name: true } } } }) : [],
    // Were the new people paid in some earlier month (back on payroll) or never?
    joinedIds.length ? prisma.payrollRunEmployee.findMany({ where: { employeeId: { in: joinedIds }, payrollRun: { ...scope, status: { notIn: NOT_COUNTED }, periodId: { notIn: periods.filter((p) => p.periodCode >= prevCode).map((p) => p.id) } } }, select: { employeeId: true }, distinct: ['employeeId'] }) : [],
  ]);
  const empBy = new Map(employees.map((e) => [e.id, e]));
  const paidBefore = new Set(earlier.map((r) => r.employeeId));
  const names = await namesFor(listed);
  const person = (id, line) => {
    const e = empBy.get(id) || {};
    return { employeeId: id, employeeNo: e.employeeNo || null, name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ') || null, type: isDriverLine(line) ? 'DRIVER' : 'STAFF', department: e.department?.name || null, names: names.get(id) || null };
  };
  const joinReason = (id) => {
    const e = empBy.get(id) || {};
    if (inMonth(e.employmentStartDate, latestCode)) return `Joined on ${day(e.employmentStartDate)}`;
    if (paidBefore.has(id)) return `Back on payroll (not paid in ${prevCode})`;
    if (e.employmentStartDate && day(e.employmentStartDate) < `${latestCode}-01`) return `First payroll (joined ${day(e.employmentStartDate)})`;
    return 'First payroll';
  };
  const leaveReason = (id) => {
    const e = empBy.get(id) || {};
    const label = { RESIGNED: 'Resigned', TERMINATED: 'Terminated', RETIRED: 'Retired', DECEASED: 'Deceased' }[e.status];
    if (label) return e.terminationDate ? `${label} on ${day(e.terminationDate)}` : label;
    if (e.status === 'SUSPENDED') return 'Suspended';
    if (e.terminationDate && day(e.terminationDate) < `${latestCode}-01`) return `Contract ended ${day(e.terminationDate)}`;
    return `Not in the ${latestCode} payroll`;
  };

  const joined = joinedIds.map((id) => ({ ...person(id, nowBy.get(id)), gross: round2(n(nowBy.get(id).grossPay)), net: round2(n(nowBy.get(id).netPay)), reason: joinReason(id) }));
  const left = leftIds.map((id) => ({ ...person(id, prevBy.get(id)), gross: round2(n(prevBy.get(id).grossPay)), net: round2(n(prevBy.get(id).netPay)), reason: leaveReason(id), exited: EXIT.includes(empBy.get(id)?.status) }));
  const current = totals(nowLines);
  const previous = totals(prevLines);
  const sum = (rows, key) => round2(rows.reduce((s, r) => s + n(r[key]), 0));

  // Name discrepancies across everyone on this month's payroll (all populations, then filtered).
  const reviewNames = await namesFor(nowLines.map((l) => l.employeeId));
  const discrepancyIds = nowLines.filter((l) => needsReview(reviewNames.get(l.employeeId))).map((l) => l.employeeId);
  const discEmployees = discrepancyIds.length ? await prisma.employee.findMany({ where: { id: { in: discrepancyIds } }, select: { id: true, employeeNo: true, firstName: true, lastName: true } }) : [];
  const discBy = new Map(discEmployees.map((e) => [e.id, e]));
  const discrepancies = discrepancyIds.map((id) => ({
    employeeId: id,
    employeeNo: discBy.get(id)?.employeeNo || null,
    name: `${discBy.get(id)?.firstName || ''} ${discBy.get(id)?.lastName || ''}`.trim(),
    type: isDriverLine(nowBy.get(id)) ? 'DRIVER' : 'STAFF',
    ...reviewNames.get(id),
  }));

  const personnel = people.reduce((acc, g) => {
    if (g.staffType === 'DRIVER') acc.drivers += g._count._all; else acc.staff += g._count._all;
    acc.total += g._count._all;
    return acc;
  }, { total: 0, drivers: 0, staff: 0 });

  return {
    currency: runs[0]?.currency || 'TZS',
    population: pop,
    period: latestCode,
    previousPeriod: prevCode,
    final: finalOf(latestCode),
    personnel,
    current,
    previous,
    movement: {
      joinedCount: joined.length,
      leftCount: left.length,
      continuingCount: stayIds.length,
      changedCount: changed.length,
      increased: changed.filter((c) => c.grossChange > 0).length,
      decreased: changed.filter((c) => c.grossChange < 0).length,
      bridge: {
        previousGross: previous.gross,
        joinedGross: sum(joined, 'gross'),
        leftGross: round2(-sum(left, 'gross')),
        changeGross: round2(changed.reduce((s, c) => s + c.grossChange, 0)),
        currentGross: current.gross,
      },
      joined,
      left,
      changed: changed.slice(0, 25).map((c) => ({ ...person(c.id, c.now), grossBefore: round2(n(c.before.grossPay)), grossNow: round2(n(c.now.grossPay)), grossChange: c.grossChange, netBefore: round2(n(c.before.netPay)), netNow: round2(n(c.now.netPay)), netChange: c.netChange, reasons: changeReasons(c.before, c.now) })),
    },
    trend,
    recentRuns: runs.filter((r) => r.status !== 'CANCELLED').slice(0, 6).map((r) => ({ id: r.id, reference: r.reference, period: codeOf.get(r.periodId) || null, category: r.category, status: r.status, employeeCount: r.employeeCount, gross: n(r.totalGross), net: n(r.totalNet) })),
    review: { runs: runs.filter((r) => NEEDS_REVIEW.includes(r.status)).length, names: discrepancies.filter((d) => keep({ category: d.type === 'DRIVER' ? 'DRIVER' : 'NORMAL_STAFF' })).length },
    discrepancies: discrepancies.filter((d) => keep({ category: d.type === 'DRIVER' ? 'DRIVER' : 'NORMAL_STAFF' })),
  };
}
