/*
 * Payroll for Finance: what payroll costs the company, month by month, by
 * department and by statutory item — from locked runs only. No person's pay
 * is in it. Departments with fewer than MIN_GROUP people are folded into
 * "Smaller teams", so a team of one does not give that person's salary away,
 * unless the viewer holds the payroll.salary.view grant.
 */
import prisma from '../../config/prisma.js';
import { FINAL_RUN } from '../payroll/reports.service.js';

export const MIN_GROUP = 3;
const n = (v) => Number(v || 0);
const r2 = (v) => Math.round(v * 100) / 100;
const FIELDS = { gross: 'totalGross', net: 'totalNet', paye: 'totalPaye', nssfEmployee: 'totalNssfEmployee', nssfEmployer: 'totalNssfEmployer', sdl: 'totalSdl', wcf: 'totalWcf', deductions: 'totalDeductions', employerCost: 'totalEmployerCost' };

/** "2026-12" for the month `back` months before `code`. */
export function monthsBack(code, back) {
  const [y, m] = code.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** PURE: department rows with small teams folded together (unless `reveal`). */
export function foldSmallTeams(rows, reveal = false) {
  if (reveal) return rows;
  const out = []; const small = { department: 'Smaller teams', headcount: 0, gross: 0, employerCost: 0, teams: 0 };
  for (const r of rows) {
    if (r.headcount >= MIN_GROUP) out.push(r);
    else { small.headcount += r.headcount; small.gross = r2(small.gross + r.gross); small.employerCost = r2(small.employerCost + r.employerCost); small.teams += 1; }
  }
  // Folding one small team alone would still show it: only show the group when it hides at least MIN_GROUP people.
  if (small.headcount >= MIN_GROUP) out.push(small);
  else if (small.headcount) out.push({ ...small, department: 'Other', gross: null, employerCost: null, hidden: true });
  return out.sort((a, b) => n(b.employerCost) - n(a.employerCost));
}

export async function payrollInsights(companyWhere, { months = 12, reveal = false, today = new Date() } = {}) {
  const thisMonth = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
  const window = Array.from({ length: months }, (_, i) => monthsBack(thisMonth, months - 1 - i));
  const periods = await prisma.payrollPeriod.findMany({ where: { ...companyWhere, periodCode: { in: window } }, select: { id: true, periodCode: true } });
  const codeOf = new Map(periods.map((p) => [p.id, p.periodCode]));
  const runs = periods.length ? await prisma.payrollRun.findMany({
    where: { ...companyWhere, periodId: { in: periods.map((p) => p.id) }, status: { in: FINAL_RUN } },
    select: { id: true, periodId: true, currency: true, employeeCount: true, status: true, ...Object.fromEntries(Object.values(FIELDS).map((f) => [f, true])) },
  }) : [];

  const trend = window.map((month) => {
    const mine = runs.filter((r) => codeOf.get(r.periodId) === month);
    const row = { month, runs: mine.length, payslips: mine.reduce((s, r) => s + (r.employeeCount || 0), 0) };
    for (const [k, f] of Object.entries(FIELDS)) row[k] = r2(mine.reduce((s, r) => s + n(r[f]), 0));
    row.statutory = r2(row.paye + row.nssfEmployee + row.nssfEmployer + row.sdl + row.wcf);
    return row;
  });
  const withPay = trend.filter((t) => t.runs);
  const latest = withPay[withPay.length - 1] || null;
  const previous = withPay[withPay.length - 2] || null;

  // Departments for the latest month with locked payroll.
  let departments = [];
  if (latest) {
    const runIds = runs.filter((r) => codeOf.get(r.periodId) === latest.month).map((r) => r.id);
    const lines = await prisma.payrollRunEmployee.findMany({
      where: { payrollRunId: { in: runIds } },
      select: { employeeId: true, grossPay: true, employerCost: true, employee: { select: { department: { select: { name: true } } } } },
    });
    const byDept = new Map();
    for (const l of lines) {
      const name = l.employee?.department?.name || 'Unassigned';
      const d = byDept.get(name) || { department: name, people: new Set(), gross: 0, employerCost: 0 };
      d.people.add(l.employeeId); d.gross += n(l.grossPay); d.employerCost += n(l.employerCost);
      byDept.set(name, d);
    }
    departments = foldSmallTeams([...byDept.values()].map((d) => ({ department: d.department, headcount: d.people.size, gross: r2(d.gross), employerCost: r2(d.employerCost) })), reveal);
  }

  const change = (k) => (latest && previous && previous[k] ? r2(((latest[k] - previous[k]) / previous[k]) * 100) : null);
  return {
    currency: runs[0]?.currency || 'TZS',
    months: window,
    trend,
    latest,
    previous,
    changes: { employerCost: change('employerCost'), gross: change('gross'), net: change('net'), statutory: change('statutory') },
    averageEmployerCost: withPay.length ? r2(withPay.reduce((s, t) => s + t.employerCost, 0) / withPay.length) : 0,
    yearToDate: r2(trend.filter((t) => t.month.startsWith(thisMonth.slice(0, 4))).reduce((s, t) => s + t.employerCost, 0)),
    departments,
    salariesVisible: reveal,
  };
}
