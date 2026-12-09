/**
 * Period-level payroll reports: statutory returns and cost reports for one
 * company and one pay month, across every finished run of that month.
 * Reversed and cancelled runs never count. An employee paid in two runs of the
 * month (a staff run and a driver run) is one row with the sums of both.
 */
import prisma from '../../config/prisma.js';

const num = (v) => (v == null ? 0 : Number(v));
const r2 = (v) => Math.round(v * 100) / 100;

/** Runs whose figures are final: locked and everything after it. */
export const FINAL_RUN = ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PARTIALLY_PAID', 'PAID', 'COMPLETED'];

export async function periodRuns(companyId, periodCode) {
  const periods = await prisma.payrollPeriod.findMany({ where: { companyId, periodCode }, select: { id: true } });
  if (!periods.length) return [];
  return prisma.payrollRun.findMany({
    where: { companyId, periodId: { in: periods.map((p) => p.id) }, status: { in: FINAL_RUN } },
    select: { id: true, reference: true, currency: true },
  });
}

async function periodLines(companyId, periodCode) {
  const runs = await periodRuns(companyId, periodCode);
  if (!runs.length) return { runs, lines: [] };
  const lines = await prisma.payrollRunEmployee.findMany({
    where: { payrollRunId: { in: runs.map((r) => r.id) } },
    include: {
      employee: {
        select: {
          id: true, employeeNo: true, firstName: true, lastName: true,
          department: { select: { name: true } },
          payrollIdentity: { select: { payrollName: true, tin: true, nssfNumber: true } },
          payrollProfile: { select: { tin: true, nssfNumber: true } },
        },
      },
    },
  });
  return { runs, lines };
}

const AMOUNTS = ['grossPay', 'taxableIncome', 'paye', 'nssfEmployee', 'nssfEmployer', 'sdl', 'wcf', 'heslb', 'totalDeductions', 'netPay', 'employerCost'];

/** One row per employee, amounts summed over the month's runs. */
export function byEmployee(lines) {
  const map = new Map();
  for (const l of lines) {
    const e = l.employee;
    let row = map.get(e.id);
    if (!row) {
      row = {
        employeeNo: e.employeeNo,
        name: e.payrollIdentity?.payrollName || `${e.firstName} ${e.lastName}`,
        department: e.department?.name || 'Unassigned',
        tin: e.payrollIdentity?.tin || e.payrollProfile?.tin || null,
        nssfNumber: e.payrollIdentity?.nssfNumber || e.payrollProfile?.nssfNumber || null,
      };
      for (const k of AMOUNTS) row[k] = 0;
      map.set(e.id, row);
    }
    for (const k of AMOUNTS) row[k] += num(l[k]);
  }
  const rows = [...map.values()];
  for (const row of rows) for (const k of AMOUNTS) row[k] = r2(row[k]);
  return rows.sort((a, b) => String(a.employeeNo || '').localeCompare(String(b.employeeNo || '')));
}

const col = (header, key, width = 14) => ({ header, key, width });
const ID_COLS = [col('Emp No', 'employeeNo', 12), col('Name', 'name', 28)];

function withTotal(rows, keys, label = 'TOTAL') {
  if (!rows.length) return rows;
  const total = { employeeNo: '', name: label };
  for (const k of keys) total[k] = r2(rows.reduce((a, r) => a + num(r[k]), 0));
  return [...rows, total];
}

/** Statutory returns: the rows a filing needs, plus a total line. */
const RETURNS = {
  paye: {
    title: 'PAYE return',
    columns: [...ID_COLS, col('TIN', 'tin', 16), col('Gross', 'grossPay'), col('Taxable', 'taxableIncome'), col('PAYE', 'paye')],
    keep: (r) => r.grossPay > 0,
    sum: ['grossPay', 'taxableIncome', 'paye'],
  },
  nssf: {
    title: 'NSSF contributions',
    columns: [...ID_COLS, col('NSSF No', 'nssfNumber', 16), col('Gross', 'grossPay'), col('Employee', 'nssfEmployee'), col('Employer', 'nssfEmployer'), col('Total', 'nssfTotal')],
    keep: (r) => r.nssfEmployee > 0 || r.nssfEmployer > 0,
    map: (r) => ({ ...r, nssfTotal: r2(r.nssfEmployee + r.nssfEmployer) }),
    sum: ['grossPay', 'nssfEmployee', 'nssfEmployer', 'nssfTotal'],
  },
  sdl: {
    title: 'SDL return',
    columns: [...ID_COLS, col('Gross', 'grossPay'), col('SDL', 'sdl')],
    keep: (r) => r.grossPay > 0,
    sum: ['grossPay', 'sdl'],
  },
  wcf: {
    title: 'WCF return',
    columns: [...ID_COLS, col('Gross', 'grossPay'), col('WCF', 'wcf')],
    keep: (r) => r.grossPay > 0,
    sum: ['grossPay', 'wcf'],
  },
  heslb: {
    title: 'HESLB repayments',
    columns: [...ID_COLS, col('Gross', 'grossPay'), col('HESLB', 'heslb')],
    keep: (r) => r.heslb > 0,
    sum: ['grossPay', 'heslb'],
  },
};

function statutoryReturn(kind, lines) {
  const spec = RETURNS[kind];
  const rows = byEmployee(lines).map(spec.map || ((r) => r)).filter(spec.keep);
  return { title: spec.title, columns: spec.columns, rows: withTotal(rows, spec.sum) };
}

function departmentCost(lines) {
  const map = new Map();
  for (const r of byEmployee(lines)) {
    const d = map.get(r.department) || { department: r.department, headcount: 0, grossPay: 0, employerContributions: 0, employerCost: 0, netPay: 0 };
    d.headcount += 1;
    d.grossPay += r.grossPay;
    d.employerContributions += r.nssfEmployer + r.sdl + r.wcf;
    d.employerCost += r.employerCost;
    d.netPay += r.netPay;
    map.set(r.department, d);
  }
  const rows = [...map.values()].map((d) => ({ ...d, grossPay: r2(d.grossPay), employerContributions: r2(d.employerContributions), employerCost: r2(d.employerCost), netPay: r2(d.netPay) }))
    .sort((a, b) => b.employerCost - a.employerCost);
  if (rows.length) {
    const total = { department: 'TOTAL', headcount: 0, grossPay: 0, employerContributions: 0, employerCost: 0, netPay: 0 };
    for (const d of rows) for (const k of Object.keys(total)) if (k !== 'department') total[k] = r2(total[k] + d[k]);
    rows.push(total);
  }
  return {
    title: 'Cost by department',
    columns: [col('Department', 'department', 24), col('Headcount', 'headcount', 10), col('Gross', 'grossPay'), col('Employer contributions', 'employerContributions', 20), col('Employer cost', 'employerCost', 16), col('Net pay', 'netPay')],
    rows,
  };
}

function companyCost(lines, runs) {
  const rows = byEmployee(lines);
  const s = (k) => r2(rows.reduce((a, r) => a + r[k], 0));
  return {
    title: 'Company payroll cost',
    columns: [col('Metric', 'metric', 30), col('Amount', 'amount', 18)],
    rows: [
      { metric: 'Runs', amount: runs.length },
      { metric: 'Employees', amount: rows.length },
      { metric: 'Gross', amount: s('grossPay') },
      { metric: 'PAYE', amount: s('paye') },
      { metric: 'NSSF (employee)', amount: s('nssfEmployee') },
      { metric: 'NSSF (employer)', amount: s('nssfEmployer') },
      { metric: 'SDL', amount: s('sdl') },
      { metric: 'WCF', amount: s('wcf') },
      { metric: 'HESLB', amount: s('heslb') },
      { metric: 'Total deductions', amount: s('totalDeductions') },
      { metric: 'Net pay', amount: s('netPay') },
      { metric: 'Employer cost', amount: s('employerCost') },
    ],
  };
}

/** Loans still being repaid, as at now (not tied to the month). */
async function loanBalances(companyId) {
  const loans = await prisma.employeeLoan.findMany({
    where: { companyId, status: { in: ['DISBURSED', 'ACTIVE', 'PARTIALLY_REPAID'] } },
    include: { employee: { select: { employeeNo: true, firstName: true, lastName: true } }, loanType: { select: { name: true } } },
    orderBy: { outstanding: 'desc' },
  });
  const rows = loans.map((l) => ({
    employeeNo: l.employee.employeeNo, name: `${l.employee.firstName} ${l.employee.lastName}`, reference: l.reference,
    loanType: l.loanType?.name || l.type, principal: num(l.principal), installment: num(l.installment), outstanding: num(l.outstanding), status: l.status,
  }));
  return {
    title: 'Loan balances',
    columns: [...ID_COLS, col('Reference', 'reference', 16), col('Type', 'loanType', 18), col('Principal', 'principal'), col('Instalment', 'installment'), col('Outstanding', 'outstanding'), col('Status', 'status', 16)],
    rows: withTotal(rows, ['principal', 'installment', 'outstanding']),
  };
}

export const PERIOD_REPORTS = ['paye', 'nssf', 'sdl', 'wcf', 'heslb', 'departmentCost', 'companyCost', 'loanBalances'];

export async function periodReport(kind, companyId, periodCode) {
  if (!PERIOD_REPORTS.includes(kind)) return null;
  if (kind === 'loanBalances') return { ...(await loanBalances(companyId)), runs: [] };
  const { runs, lines } = await periodLines(companyId, periodCode);
  const out = RETURNS[kind] ? statutoryReturn(kind, lines) : kind === 'departmentCost' ? departmentCost(lines) : companyCost(lines, runs);
  return { ...out, runs: runs.map((r) => r.reference) };
}

export default { periodReport, periodRuns, byEmployee, PERIOD_REPORTS, FINAL_RUN };
