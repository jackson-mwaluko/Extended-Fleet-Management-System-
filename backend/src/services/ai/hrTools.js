/*
 * HR & Payroll tools for the AI assistant: headcount and today's attendance,
 * leave (who is away, by department and type, and the leave owed), the
 * attendance summary for a day, payroll runs (totals only) and salary
 * advances and staff loans (totals only). Each passes the HR module and the
 * page route's own permission check, then runs the page's controller as the
 * asking user, so its company scoping applies.
 * Nothing writes. No employee is named: people on leave appear as
 * "Employee 1, 2..." inside one answer; no salary, bank or identity detail
 * of any one person is read.
 */
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import { requirePermission, requireAnyPermission } from '../../middleware/permission.js';
import { requireAnyPayrollPermission } from '../../middleware/payrollPermission.js';
import { hrDashboard } from '../../controllers/hrOrgController.js';
import * as leaveReports from '../../controllers/leaveReportController.js';
import * as attendance from '../../controllers/attendance/attendanceController.js';
import { listRuns } from '../../controllers/payroll/runController.js';
import * as advances from '../../controllers/advance/advanceController.js';
import { NONE_SCHEMA, asGet, callHandler, day, num, passesGuards, pick, pseudonyms } from './toolKit.js';

const hrModule = requireSubscribedModule('hr');
const dateRe = /^\d{4}-\d{2}-\d{2}$/;
/** Payroll grants that may see payroll totals on the HR dashboard. */
export const PAYROLL_TOTALS = ['payroll.run.review', 'payroll.run.create', 'payroll.salary.view', 'payroll.configure'];
const payrollGuard = (path, ...perms) => asGet(requireAnyPayrollPermission(...perms), { path, baseUrl: '/api/payroll' });

const countBy = (rows, key) => {
  const out = {};
  for (const r of rows) { const k = r[key] || '—'; out[k] = out[k] || { [key]: k, people: 0, days: 0 }; out[k].people += 1; out[k].days += Number(r.days) || 0; }
  return Object.values(out).sort((a, b) => b.people - a.people);
};

export const HR_TOOLS = {
  hr_overview: {
    description: 'The HR dashboard: headcount (total, drivers, staff, joined and left this month, change against last month), employees by status, open onboarding and offboarding, drivers active, today\'s attendance (present, absent, on leave, off, not recorded), leave this month by type, leave requests waiting, headcount by department, and, for users with payroll access, the payroll run awaiting review with its totals and discrepancies.',
    guards: [hrModule, requirePermission('hr.employee.view')], schema: NONE_SCHEMA, page: 'HR dashboard', link: '/hr',
    async run(req) {
      const d = (await callHandler(hrDashboard, req, { query: {} })).data || {};
      const payrollOk = d.payroll ? await passesGuards([payrollGuard('/runs', ...PAYROLL_TOTALS)], req) : false;
      return {
        period: 'today',
        data: {
          ...pick(d, ['headcount', 'byStatus', 'openOnboarding', 'openOffboarding', 'drivers', 'pendingLeave', 'today', 'leave', 'byDepartment']),
          payroll: payrollOk ? pick(d.payroll, ['awaiting', 'summary', 'discrepancies']) : null,
        },
        caveats: d.payroll && !payrollOk ? ['Payroll figures are not shown: this user has no payroll access'] : [],
      };
    },
  },

  leave_overview: {
    description: 'Leave now: how many people are on approved leave today, by department and by leave type, with each absence (department, leave type, start, end, days; people are not named); and the leave owed for a year (outstanding days and employees by leave type).',
    guards: [hrModule, requirePermission('leave.report.view')],
    schema: { type: 'object', additionalProperties: false, required: ['year'], properties: { year: { type: 'integer', description: 'Year for the leave owed, or 0 for this year' } } },
    page: 'Leave reports', link: '/leave/reports',
    async run(req, input) {
      const year = Number(input?.year) >= 2000 && Number(input?.year) <= 2100 ? String(input.year) : '';
      const [away, owed] = await Promise.all([
        callHandler(leaveReports.currentlyOnLeaveReport, req, { query: {} }),
        callHandler(leaveReports.liabilityReport, req, { query: year ? { year } : {} }),
      ]);
      const alias = pseudonyms('Employee');
      const rows = away.data || [];
      return {
        period: `today; leave owed for ${year || new Date().getFullYear()}`,
        data: {
          onLeaveToday: rows.length,
          byDepartment: countBy(rows, 'department'), byLeaveType: countBy(rows, 'leaveType'),
          absences: rows.slice(0, 60).map((r) => ({ person: alias(r.employee || r.number), ...pick(r, ['department', 'company', 'leaveType', 'start', 'end', 'days']) })),
          leaveOwed: owed.data || [],
        },
        caveats: rows.length > 60 ? [`Listing 60 of ${rows.length} people on leave`] : [],
      };
    },
  },

  attendance_day: {
    description: 'Attendance for one day (default today): records by status (present, absent, late, off and so on), open attendance exceptions, and overtime hours worked that day.',
    guards: [hrModule, requireAnyPermission('attendance.report.view', 'attendance.team.view')],
    schema: { type: 'object', additionalProperties: false, required: ['date'], properties: { date: { type: 'string', description: 'The day, YYYY-MM-DD, or "" for today' } } },
    page: 'Attendance', link: '/attendance/dashboard',
    async run(req, input) {
      const date = dateRe.test(String(input?.date || '')) ? input.date : day(new Date());
      const d = (await callHandler(attendance.reports.summary, req, { query: { date } })).data || {};
      return { period: date, data: pick(d, ['byStatus', 'openExceptions', 'overtimeHours']), caveats: [] };
    },
  },

  payroll_runs: {
    description: 'The latest payroll runs (up to 12, newest first): reference, period, category, what it covers, status, currency, employee count and totals: gross, taxable, PAYE, NSSF (employee and employer), SDL, WCF, deductions, net pay and employer cost. Totals only, never one person\'s pay.',
    guards: [hrModule, payrollGuard('/runs', 'payroll.run.review', 'payroll.run.create')], schema: NONE_SCHEMA, page: 'Payroll runs', link: '/payroll/runs',
    async run(req) {
      const rows = (await callHandler(listRuns, req, { query: {} })).data || [];
      const totals = ['totalGross', 'totalTaxable', 'totalPaye', 'totalNssfEmployee', 'totalNssfEmployer', 'totalSdl', 'totalWcf', 'totalDeductions', 'totalNet', 'totalEmployerCost'];
      const runs = rows.slice(0, 12).map((r) => ({
        ...pick(r, ['reference', 'category', 'covers', 'status', 'currency', 'employeeCount']),
        period: r.period?.name || r.period?.periodCode || null, payDate: day(r.period?.payDate), created: day(r.createdAt),
        ...Object.fromEntries(totals.map((k) => [k, num(r[k])])),
      }));
      return { period: 'latest runs', data: { runs, totalRuns: rows.length }, caveats: rows.length > 12 ? [`Showing the latest 12 of ${rows.length} runs`] : [] };
    },
  },

  advances_loans: {
    description: 'Salary advances and staff loans, totals only: advances by status with amounts, outstanding to recover, waiting for approval by stage; loans by status with principal, outstanding balance and overdue instalments.',
    guards: [hrModule, requireAnyPermission('loan.report.view', 'advance.final.approve', 'advance.disburse')], schema: NONE_SCHEMA, page: 'Advances and loans', link: '/payroll/loans',
    async run(req) {
      const d = (await callHandler(advances.summary, req, { query: {} })).data || {};
      return { period: 'current', data: { advances: d.advances || {}, loans: d.loans || {} }, caveats: [] };
    },
  },
};
