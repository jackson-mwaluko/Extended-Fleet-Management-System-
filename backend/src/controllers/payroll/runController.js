import prisma from '../../config/prisma.js';
import { namesFor } from '../../services/payroll/names.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { payrollScopeWhere, canAccessPayrollCompany, hasPayrollPermission } from '../../utils/payrollAccess.js';
import { buildListWorkbook, sendWorkbook, firstCompanyName } from '../../utils/exporter.js';
import { calculateRun, previewEmployee } from '../../services/payroll/run.service.js';
import { submitForReview, decideStage, lockRun, reverseRun } from '../../services/payroll/workflow.service.js';
import { STAGE_PERMISSIONS, approvalView } from '../../services/payroll/approvalPlan.js';
import { generatePayslips, generateBankFile, bankBatchToCsv, statutoryRows, generateJournal } from '../../services/payroll/generators.service.js';
import { payLiability, payBatch } from '../../services/payroll/finance.service.js';
import { importFleetEarnings } from '../../services/payroll/fleetInputs.service.js';
import { listNotes, addNote, announceStatus, announcePosted } from '../../services/payroll/talk.service.js';

const num = (v) => (v == null ? 0 : Number(v));

async function loadRun(req) {
  const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id } });
  if (!run) throw ApiError.notFound('Payroll run not found');
  if (!(await canAccessPayrollCompany(req.user, run.companyId))) throw ApiError.forbidden('Run not accessible');
  return run;
}

// ── Periods ─────────────────────────────────────────────────────────────────
export const listPeriods = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const periods = await prisma.payrollPeriod.findMany({ where: scope, orderBy: { startDate: 'desc' }, take: 100 });
  // How many live runs each period has, and what they add up to.
  const grouped = periods.length
    ? await prisma.payrollRun.groupBy({
      by: ['periodId'], where: { periodId: { in: periods.map((p) => p.id) }, status: { notIn: ['CANCELLED', 'REVERSED'] } },
      _count: { _all: true }, _sum: { totalGross: true, totalNet: true, employeeCount: true },
    }).catch(() => [])
    : [];
  const by = new Map(grouped.map((g) => [g.periodId, g]));
  res.json({
    success: true,
    data: periods.map((p) => {
      const g = by.get(p.id);
      return { ...p, runCount: g?._count?._all || 0, employees: g?._sum?.employeeCount || 0, totalGross: num(g?._sum?.totalGross), totalNet: num(g?._sum?.totalNet) };
    }),
  });
});

// PATCH /payroll/periods/:id { isClosed } — close a period so no new run can be started in it, or open it again.
export const setPeriodClosed = asyncHandler(async (req, res) => {
  const period = await prisma.payrollPeriod.findUnique({ where: { id: req.params.id } });
  if (!period || !(await canAccessPayrollCompany(req.user, period.companyId))) throw ApiError.notFound('Payroll period not found');
  if (typeof req.body?.isClosed !== 'boolean') throw ApiError.badRequest('Say whether the period is closed');
  const updated = await prisma.payrollPeriod.update({ where: { id: period.id }, data: { isClosed: req.body.isClosed } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollPeriod', entityId: period.id, metadata: { isClosed: req.body.isClosed } });
  res.json({ success: true, data: updated });
});
const PERIOD_FREQUENCIES = ['MONTHLY', 'WEEKLY', 'BIWEEKLY', 'DAILY', 'PER_TRIP', 'CUSTOM'];
const periodDate = (v, label) => {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw ApiError.badRequest(`${label} is not a valid date`);
  return d;
};

/**
 * Only the period's own fields are taken (an unknown field used to reach the database
 * as an error). A monthly period may be given as { year, month }: its code, name and
 * dates are filled in from them.
 */
export function periodInput(b = {}) {
  const frequency = String(b.frequency || 'MONTHLY').toUpperCase();
  if (!PERIOD_FREQUENCIES.includes(frequency)) throw ApiError.badRequest(`Frequency must be one of ${PERIOD_FREQUENCIES.join(', ')}`);
  let periodCode = b.periodCode ? String(b.periodCode).trim() : null;
  let startDate = periodDate(b.startDate, 'Start date');
  let endDate = periodDate(b.endDate, 'End date');
  if (!periodCode && b.year != null && b.month != null) {
    const year = Number(b.year); const month = Number(b.month);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) throw ApiError.badRequest('Year and month are not valid');
    periodCode = `${year}-${String(month).padStart(2, '0')}`;
    startDate = startDate || new Date(Date.UTC(year, month - 1, 1));
    endDate = endDate || new Date(Date.UTC(year, month, 0, 23, 59, 59));
  }
  if (!periodCode) throw ApiError.badRequest('Give the period code (e.g. 2027-01), or the year and month');
  if (!startDate || !endDate) throw ApiError.badRequest('Give the start and end dates');
  if (endDate < startDate) throw ApiError.badRequest('The end date is before the start date');
  const name = String(b.name || '').trim() || `Payroll ${periodCode}`;
  return { name: name.slice(0, 120), frequency, periodCode: periodCode.slice(0, 20), startDate, endDate, payDate: periodDate(b.payDate, 'Pay date') };
}

export const createPeriod = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!companyId) throw ApiError.badRequest('Choose the company');
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const p = await prisma.payrollPeriod.create({ data: { ...periodInput(req.body), companyId, createdById: req.user.id } })
    .catch((e) => { if (e.code === 'P2002') throw ApiError.conflict('A payroll period with this code and frequency already exists'); throw e; });
  res.status(201).json({ success: true, data: p });
});

// ── Runs ────────────────────────────────────────────────────────────────────
/** What a run covers, in words. */
export function coversText(run, departmentName) {
  if (run.employeeIds?.length) return `${run.employeeIds.length} named employee${run.employeeIds.length === 1 ? '' : 's'}`;
  if (run.departmentId) return departmentName || 'One department';
  if (run.category) return `${run.category.charAt(0)}${run.category.slice(1).toLowerCase().replaceAll('_', ' ')} only`;
  return 'Whole company';
}

/** Runs with their period, what they cover and who started them. */
async function runsForList(req, extraWhere = {}) {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const runs = await prisma.payrollRun.findMany({ where: { AND: [scope, extraWhere] }, orderBy: { createdAt: 'desc' }, take: 500 });
  const ids = (key) => [...new Set(runs.map((r) => r[key]).filter(Boolean))];
  const [periods, departments, users] = await Promise.all([
    ids('periodId').length ? prisma.payrollPeriod.findMany({ where: { id: { in: ids('periodId') } }, select: { id: true, name: true, periodCode: true, startDate: true, endDate: true, payDate: true, isClosed: true } }) : [],
    ids('departmentId').length ? prisma.department.findMany({ where: { id: { in: ids('departmentId') } }, select: { id: true, name: true } }) : [],
    ids('createdById').length ? prisma.user.findMany({ where: { id: { in: ids('createdById') } }, select: { id: true, firstName: true, lastName: true } }) : [],
  ]);
  const P = new Map(periods.map((x) => [x.id, x]));
  const D = new Map(departments.map((x) => [x.id, x.name]));
  const U = new Map(users.map((x) => [x.id, `${x.firstName || ''} ${x.lastName || ''}`.trim()]));
  return runs.map((r) => ({
    ...r,
    period: P.get(r.periodId) || null,
    departmentName: r.departmentId ? D.get(r.departmentId) || null : null,
    covers: coversText(r, D.get(r.departmentId)),
    createdByName: U.get(r.createdById) || null,
  }));
}

export const listRuns = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await runsForList(req) });
});

// GET /payroll/runs/export.xlsx?status=&periodId= — the runs list as a spreadsheet.
export const exportRuns = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.status) where.status = String(req.query.status);
  if (req.query.periodId) where.periodId = String(req.query.periodId);
  const rows = await runsForList(req, where);
  const wb = await buildListWorkbook({
    title: 'Payroll Runs', companyName: await firstCompanyName(),
    columns: ['Reference', 'Covers', 'Period', 'Employees', 'Gross', 'Net', 'Employer cost', 'Currency', 'Status', 'Created by', 'Created on'],
    rows: rows.map((r) => [
      r.reference, r.covers, r.period?.name || r.period?.periodCode || '', r.employeeCount, num(r.totalGross), num(r.totalNet), num(r.totalEmployerCost),
      r.currency, r.status.replaceAll('_', ' '), r.createdByName || '', r.createdAt.toISOString().slice(0, 10),
    ]),
  });
  await sendWorkbook(res, wb, 'payroll-runs.xlsx');
});

/** Runs that can still be dropped: nothing approved, locked or paid yet. */
export const CANCELLABLE = ['DRAFT', 'IMPORTING_INPUTS', 'CALCULATED', 'REVIEW_REQUIRED'];

// POST /payroll/runs/:id/cancel { reason } — drop a run before it is approved (its period can then be run again).
export const cancelRun = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  if (!CANCELLABLE.includes(run.status)) {
    throw ApiError.badRequest(`A ${run.status.replaceAll('_', ' ').toLowerCase()} payroll cannot be cancelled. Once it is approved or locked, use reversal.`);
  }
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('Give a reason for cancelling');
  const updated = await prisma.payrollRun.update({
    where: { id: run.id, status: run.status },
    data: { status: 'CANCELLED', notes: [run.notes, `Cancelled: ${reason.slice(0, 300)}`].filter(Boolean).join('\n') },
  }).catch((err) => {
    if (err.code === 'P2025') throw ApiError.conflict('The payroll run changed before cancellation could finish. Refresh the run and try again.');
    throw err;
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { cancelled: true, reason, from: run.status } });
  res.json({ success: true, data: updated });
});

export const getRun = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const [period, exceptions, approvals, config] = await Promise.all([
    prisma.payrollPeriod.findUnique({ where: { id: run.periodId } }),
    prisma.payrollException.findMany({ where: { payrollRunId: run.id }, orderBy: { severity: 'asc' } }),
    prisma.payrollApproval.findMany({ where: { payrollRunId: run.id }, orderBy: { sequence: 'asc' } }),
    prisma.payrollConfiguration.findUnique({ where: { companyId: run.companyId } }),
  ]);
  res.json({ success: true, data: { ...run, period, exceptions, approvals, approvalWorkflow: approvalView(run, config, approvals, req.user) } });
});

const DEAD_RUN = ['CANCELLED', 'REVERSED'];

export const createRun = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const period = await prisma.payrollPeriod.findFirst({ where: { id: req.body.periodId, companyId } });
  if (!period) throw ApiError.badRequest('Invalid period for this company');
  if (period.isClosed) throw ApiError.badRequest('This payroll period is closed');

  // Scope: the whole company, one category, one department, or named employees.
  const category = req.body.category || null;
  const departmentId = req.body.departmentId || null;
  const employeeIds = [...new Set((Array.isArray(req.body.employeeIds) ? req.body.employeeIds : []).filter(Boolean))];
  if (departmentId) {
    const dept = await prisma.department.findFirst({ where: { id: departmentId, OR: [{ companyId }, { companyId: null }] }, select: { id: true } });
    if (!dept) throw ApiError.badRequest('Department not found in this company');
  }
  if (employeeIds.length) {
    const found = await prisma.employee.count({ where: { id: { in: employeeIds }, companyId } });
    if (found !== employeeIds.length) throw ApiError.badRequest('Some employees are not in this company');
  } else {
    // The same scope twice in one period is a duplicate run. (Named-employee
    // runs are checked per employee when calculated.)
    const dup = await prisma.payrollRun.findFirst({ where: { companyId, periodId: period.id, category, departmentId, employeeIds: { isEmpty: true }, status: { notIn: DEAD_RUN } }, select: { reference: true } });
    if (dup) throw new ApiError(409, `Payroll ${dup.reference} already covers this period and scope. Cancel or reverse it first.`);
  }

  const reference = `PR-${period.periodCode}${category ? `-${category}` : ''}-${Date.now().toString().slice(-4)}`;
  const run = await prisma.payrollRun.create({ data: { companyId, periodId: period.id, reference, category, departmentId, employeeIds, currency: req.body.currency || 'TZS', preparedById: req.user.id, createdById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PayrollRun', entityId: run.id, metadata: { reference, category, departmentId, employees: employeeIds.length } });
  res.status(201).json({ success: true, data: run });
});

export const calculate = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const result = await calculateRun(run.id, req.user.id);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { action: 'calculate', ...result } });
  res.json({ success: true, data: result });
});

// Dry run for one employee: what this period's payslip would show, saving nothing.
export const previewEmployeePay = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!companyId || !(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  if (!req.body.employeeId || !req.body.periodId) throw ApiError.badRequest('employeeId and periodId are required');
  try {
    res.json({ success: true, data: await previewEmployee(companyId, req.body.employeeId, req.body.periodId) });
  } catch (e) { throw new ApiError(e.status || 400, e.message); }
});

// Preview: totals + exception summary + per-employee lines (drill-down)
export const preview = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const [lines, exceptions, approvals, config] = await Promise.all([
    prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, include: { employee: { select: { employeeNo: true, firstName: true, lastName: true } } }, orderBy: { netPay: 'desc' } }),
    prisma.payrollException.findMany({ where: { payrollRunId: run.id } }),
    prisma.payrollApproval.findMany({ where: { payrollRunId: run.id }, orderBy: { sequence: 'asc' } }),
    prisma.payrollConfiguration.findUnique({ where: { companyId: run.companyId } }),
  ]);
  const sev = exceptions.reduce((a, e) => ({ ...a, [e.severity]: (a[e.severity] || 0) + 1 }), {});
  // Payroll, registered (licence / NIDA) and account names beside each line.
  const names = await namesFor(lines.map((l) => l.employeeId));
  res.json({ success: true, data: { run, lines: lines.map((l) => ({ ...l, names: names.get(l.employeeId) || null })), exceptions, exceptionSummary: sev, approvalWorkflow: approvalView(run, config, approvals, req.user) } });
});

export const getRunEmployee = asyncHandler(async (req, res) => {
  const line = await prisma.payrollRunEmployee.findUnique({
    where: { id: req.params.lineId },
    include: { earnings: true, deductions: true, employerContributions: true, employee: { select: { employeeNo: true, firstName: true, lastName: true, department: { select: { name: true } } } } },
  });
  if (!line || !(await canAccessPayrollCompany(req.user, line.companyId))) throw ApiError.notFound('Line not found');
  res.json({ success: true, data: line });
});

// ── Exceptions ──────────────────────────────────────────────────────────────
export const listExceptions = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  res.json({ success: true, data: await prisma.payrollException.findMany({ where: { payrollRunId: run.id }, orderBy: { severity: 'asc' } }) });
});
export const resolveException = asyncHandler(async (req, res) => {
  const ex = await prisma.payrollException.findUnique({ where: { id: req.params.exId } });
  if (!ex || !(await canAccessPayrollCompany(req.user, ex.companyId))) throw ApiError.notFound('Exception not found');
  const status = req.body.status === 'OVERRIDDEN' ? 'OVERRIDDEN' : 'RESOLVED';
  // A blocking finding (missing statutory rule, pay too low for statutory
  // deductions, no salary structure) is cleared by fixing it and recalculating.
  if (ex.severity === 'BLOCKING') throw ApiError.badRequest('Blocking exceptions cannot be overridden. Fix the cause and recalculate.');
  if (status === 'OVERRIDDEN' && !String(req.body.reason || '').trim()) throw ApiError.badRequest('Give a reason for the override');
  const updated = await prisma.payrollException.update({ where: { id: ex.id }, data: { status, resolvedById: req.user.id, resolvedAt: new Date(), overrideReason: req.body.reason || null } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollException', entityId: ex.id, metadata: { status } });
  res.json({ success: true, data: updated });
});

// ── Workflow ────────────────────────────────────────────────────────────────
export const submit = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const stages = await submitForReview(run.id);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { action: 'submit', from: run.status, stages } });
  announceStatus(run.id, req.user.id).catch(() => {});
  res.json({ success: true, data: { stages } });
});

export const decide = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const requiredPermission = Object.hasOwn(STAGE_PERMISSIONS, req.body.stage) && STAGE_PERMISSIONS[req.body.stage];
  if (!requiredPermission) throw ApiError.badRequest('Invalid payroll approval stage');
  if (!(await hasPayrollPermission(req.user, requiredPermission, run.companyId))) {
    throw ApiError.forbidden(`You are not authorised to act on ${req.body.stage.replaceAll('_', ' ').toLowerCase()}.`);
  }
  const result = await decideStage(run.id, req.body.stage, req.user, req.body.decision, req.body.comment);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { stage: req.body.stage, decision: req.body.decision } });
  announceStatus(run.id, req.user.id, { decision: req.body.decision, comment: req.body.comment }).catch(() => {});
  res.json({ success: true, data: result });
});

export const lock = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const result = await lockRun(run.id, req.user.id, req.body.reason);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { action: 'lock' } });
  announcePosted(run.id, req.user.id).catch(() => {});
  res.json({ success: true, data: result });
});

export const reverse = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  try { const result = await reverseRun(run.id, req.user.id, req.body.reason); await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { action: 'reverse' } }); res.json({ success: true, data: result }); }
  catch (e) { throw new ApiError(e.status || 400, e.message); }
});

// ── Generators ──────────────────────────────────────────────────────────────
export const doPayslips = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  if (!['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status)) throw ApiError.badRequest('Lock the payroll before generating payslips');
  const count = await generatePayslips(run.id);
  res.json({ success: true, data: { payslips: count } });
});

export const doBankFile = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  if (!['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status)) throw ApiError.badRequest('Lock payroll before generating the bank file');
  try {
    const batch = await generateBankFile(run.id, req.body.method || 'BANK_TRANSFER');
    res.json({ success: true, data: batch });
  } catch (e) { throw new ApiError(e.status || 400, e.message); }
});

export const downloadBankFile = asyncHandler(async (req, res) => {
  const batch = await prisma.payrollPaymentBatch.findUnique({ where: { id: req.params.batchId }, include: { instructions: true } });
  if (!batch || !(await canAccessPayrollCompany(req.user, batch.companyId))) throw ApiError.notFound('Batch not found');
  const csv = bankBatchToCsv(batch);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${batch.reference}.csv"`);
  res.send(csv);
});

const LOCKED_STATES = ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PAID', 'COMPLETED'];

export const doJournal = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  if (!run.lockedAt || !LOCKED_STATES.includes(run.status)) throw ApiError.badRequest('The payroll journal is written when the payroll is locked');
  // Written once at lock; this only recreates a missing one. Rewriting a
  // journal that may already be in an accounting export would never reach the GL.
  const existing = await prisma.payrollJournal.findUnique({ where: { payrollRunId: run.id }, include: { lines: true } });
  if (existing) return res.json({ success: true, data: { journal: existing, balanced: Number(existing.totalDebit) === Number(existing.totalCredit) } });
  const { journal, balanced } = await generateJournal(run.id);
  res.json({ success: true, data: { journal, balanced } });
});

export const statutorySchedule = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const type = (req.params.type || 'PAYE').toUpperCase();
  const rows = await statutoryRows(run.id, type);
  if (req.query.export === 'xlsx') {
    const columns = type === 'NSSF'
      ? [{ header: 'Emp No', key: 'employeeNo', width: 12 }, { header: 'Name', key: 'name', width: 26 }, { header: 'NSSF No', key: 'nssfNumber', width: 16 }, { header: 'Gross', key: 'gross', width: 14 }, { header: 'Employee', key: 'employee', width: 14 }, { header: 'Employer', key: 'employer', width: 14 }, { header: 'Total', key: 'total', width: 14 }]
      : [{ header: 'Emp No', key: 'employeeNo', width: 12 }, { header: 'Name', key: 'name', width: 26 }, { header: 'TIN', key: 'tin', width: 16 }, { header: 'Gross', key: 'gross', width: 14 }, { header: type, key: 'amount', width: 14 }];
    const wb = await buildListWorkbook({ title: `${type} Schedule`, columns, rows, companyName: await firstCompanyName() });
    return sendWorkbook(res, wb, `${type.toLowerCase()}-schedule-${run.reference}.xlsx`);
  }
  res.json({ success: true, data: rows });
});

export const markPayment = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  if (!run.lockedAt || !LOCKED_STATES.includes(run.status)) throw ApiError.conflict('Lock approved payroll before marking its payment status.');
  const status = req.body.status === 'PAID' ? 'PAID' : 'PAYMENT_SUBMITTED';
  if (['PAID', 'COMPLETED'].includes(run.status)) {
    if (status !== 'PAID') throw ApiError.conflict('Payment has already been recorded.');
    return res.json({ success: true, data: { status: run.status } });
  }
  const changed = await prisma.payrollRun.updateMany({ where: { id: run.id, status: run.status, lockedAt: { not: null } }, data: { status } });
  if (!changed.count) throw ApiError.conflict('The payroll run changed before payment could be marked. Refresh the run and try again.');
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { payment: status } });
  res.json({ success: true, data: { status } });
});

// ── Finance hand-off ────────────────────────────────────────────────────────
/** What Finance has for this run: journal, statutory payables, net pay batches, cost by truck. */
export const runFinance = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const [journal, liabilities, batches, allocations] = await Promise.all([
    prisma.payrollJournal.findUnique({ where: { payrollRunId: run.id }, include: { lines: true } }),
    prisma.payrollLiability.findMany({ where: { payrollRunId: run.id }, orderBy: { dueDate: 'asc' } }),
    prisma.payrollPaymentBatch.findMany({ where: { payrollRunId: run.id }, orderBy: { createdAt: 'desc' } }),
    prisma.payrollCostAllocation.findMany({ where: { payrollRunId: run.id } }),
  ]);
  const vehicleIds = [...new Set(allocations.map((a) => a.vehicleId).filter(Boolean))];
  const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [];
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const byTruck = new Map();
  for (const a of allocations) {
    const k = a.vehicleId || 'NONE';
    const row = byTruck.get(k) || { vehicleId: a.vehicleId, registration: a.vehicleId ? reg.get(a.vehicleId) || a.vehicleId : null, drivers: new Set(), days: 0, amount: 0 };
    row.drivers.add(a.employeeId); row.days += a.days; row.amount += num(a.amount);
    byTruck.set(k, row);
  }
  res.json({
    success: true,
    data: {
      journal, liabilities, batches,
      trucks: [...byTruck.values()].map((t) => ({ ...t, drivers: t.drivers.size, amount: Math.round(t.amount * 100) / 100 })).sort((a, b) => b.amount - a.amount),
    },
  });
});

const companyAccess = (req) => (companyId) => canAccessPayrollCompany(req.user, companyId);

export const payRunLiability = asyncHandler(async (req, res) => {
  const row = await payLiability(req.params.liabilityId, req.body || {}, req.user, companyAccess(req));
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollLiability', entityId: row.id, metadata: { action: 'pay', accountId: row.accountId, amount: num(row.amount) } });
  res.json({ success: true, data: row });
});

export const payRunBatch = asyncHandler(async (req, res) => {
  const row = await payBatch(req.params.batchId, req.body || {}, req.user, companyAccess(req));
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollPaymentBatch', entityId: row.id, metadata: { action: 'pay', accountId: row.accountId, amount: num(row.totalAmount) } });
  res.json({ success: true, data: row });
});

/** Copy approved "pay via payroll" fleet earnings into this period's trip inputs. */
export const importFleetTripInputs = asyncHandler(async (req, res) => {
  const period = await prisma.payrollPeriod.findUnique({ where: { id: req.body?.periodId || '' } });
  if (!period || !(await canAccessPayrollCompany(req.user, period.companyId))) throw ApiError.notFound('Payroll period not found');
  if (period.isClosed) throw ApiError.badRequest('This payroll period is closed');
  const result = await importFleetEarnings(period.companyId, period, req.user.id);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'DriverTripPayrollInput', entityId: period.id, metadata: { action: 'import-fleet-earnings', ...result, skipped: result.skipped.length } });
  res.json({ success: true, data: result });
});


// ── HR ↔ Finance discussion on a run ────────────────────────────────────────
export const listRunNotes = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  res.json({ success: true, data: await listNotes(run) });
});

export const addRunNote = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  try { res.status(201).json({ success: true, data: await addNote(run, req.user, req.body?.body) }); }
  catch (e) { throw new ApiError(e.status || 400, e.message); }
});
