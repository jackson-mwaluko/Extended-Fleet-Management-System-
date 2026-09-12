import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { payrollScopeWhere, canAccessPayrollCompany, hasPayrollPermission } from '../../utils/payrollAccess.js';
import { buildListWorkbook, sendWorkbook, firstCompanyName } from '../../utils/exporter.js';
import { calculateRun } from '../../services/payroll/run.service.js';
import { submitForReview, decideStage, lockRun, reverseRun } from '../../services/payroll/workflow.service.js';
import { generatePayslips, generateBankFile, bankBatchToCsv, statutoryRows, generateJournal, snapshotLiabilities } from '../../services/payroll/generators.service.js';

const num = (v) => (v == null ? 0 : Number(v));

async function loadRun(req) {
  const run = await prisma.payrollRun.findUnique({ where: { id: req.params.id } });
  if (!run) throw ApiError.notFound('Payroll run not found');
  if (!(await canAccessPayrollCompany(req.user, run.companyId))) throw ApiError.forbidden('Run not accessible');
  return run;
}
const assertNotLocked = (run) => { if (['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAID', 'COMPLETED'].includes(run.status)) throw ApiError.badRequest('Payroll is locked; use reversal or amendment.'); };

// ── Periods ─────────────────────────────────────────────────────────────────
export const listPeriods = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  res.json({ success: true, data: await prisma.payrollPeriod.findMany({ where: scope, orderBy: { startDate: 'desc' }, take: 100 }) });
});
export const createPeriod = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const p = await prisma.payrollPeriod.create({ data: { ...req.body, companyId, startDate: new Date(req.body.startDate), endDate: new Date(req.body.endDate), payDate: req.body.payDate ? new Date(req.body.payDate) : null, createdById: req.user.id } });
  res.status(201).json({ success: true, data: p });
});

// ── Runs ────────────────────────────────────────────────────────────────────
export const listRuns = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const runs = await prisma.payrollRun.findMany({ where: scope, orderBy: { createdAt: 'desc' }, take: 100 });
  res.json({ success: true, data: runs });
});

export const getRun = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const [period, exceptions, approvals] = await Promise.all([
    prisma.payrollPeriod.findUnique({ where: { id: run.periodId } }),
    prisma.payrollException.findMany({ where: { payrollRunId: run.id }, orderBy: { severity: 'asc' } }),
    prisma.payrollApproval.findMany({ where: { payrollRunId: run.id }, orderBy: { sequence: 'asc' } }),
  ]);
  res.json({ success: true, data: { ...run, period, exceptions, approvals } });
});

export const createRun = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.body.companyId;
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  const period = await prisma.payrollPeriod.findFirst({ where: { id: req.body.periodId, companyId } });
  if (!period) throw ApiError.badRequest('Invalid period for this company');
  const reference = `PR-${period.periodCode}${req.body.category ? `-${req.body.category}` : ''}-${Date.now().toString().slice(-4)}`;
  const run = await prisma.payrollRun.create({ data: { companyId, periodId: period.id, reference, category: req.body.category || null, currency: req.body.currency || 'TZS', preparedById: req.user.id, createdById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PayrollRun', entityId: run.id, metadata: { reference } });
  res.status(201).json({ success: true, data: run });
});

export const calculate = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  assertNotLocked(run);
  const result = await calculateRun(run.id, req.user.id);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { action: 'calculate', ...result } });
  res.json({ success: true, data: result });
});

// Preview: totals + exception summary + per-employee lines (drill-down)
export const preview = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const [lines, exceptions] = await Promise.all([
    prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, include: { employee: { select: { employeeNo: true, firstName: true, lastName: true } } }, orderBy: { netPay: 'desc' } }),
    prisma.payrollException.findMany({ where: { payrollRunId: run.id } }),
  ]);
  const sev = exceptions.reduce((a, e) => ({ ...a, [e.severity]: (a[e.severity] || 0) + 1 }), {});
  res.json({ success: true, data: { run, lines, exceptions, exceptionSummary: sev } });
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
  const updated = await prisma.payrollException.update({ where: { id: ex.id }, data: { status, resolvedById: req.user.id, resolvedAt: new Date(), overrideReason: req.body.reason || null } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollException', entityId: ex.id, metadata: { status } });
  res.json({ success: true, data: updated });
});

// ── Workflow ────────────────────────────────────────────────────────────────
export const submit = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  if (!['CALCULATED', 'REVIEW_REQUIRED'].includes(run.status)) throw ApiError.badRequest('Run must be calculated first');
  const blocking = await prisma.payrollException.count({ where: { payrollRunId: run.id, severity: 'BLOCKING', status: 'OPEN' } });
  if (blocking > 0) throw ApiError.badRequest('Resolve blocking exceptions before submitting');
  const stages = await submitForReview(run.id);
  res.json({ success: true, data: { stages } });
});

export const decide = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  const stagePermissions = {
    HR_REVIEW: 'payroll.hr.approve',
    FINANCE_REVIEW: 'payroll.finance.approve',
    GENERAL_MANAGER_REVIEW: 'payroll.gm.approve',
    FINAL_APPROVAL: 'payroll.final.approve',
  };
  const requiredPermission = stagePermissions[req.body.stage];
  if (!requiredPermission) throw ApiError.badRequest('Invalid payroll approval stage');
  if (!(await hasPayrollPermission(req.user, requiredPermission, run.companyId))) {
    throw ApiError.forbidden(`You are not authorised to act on ${req.body.stage.replaceAll('_', ' ').toLowerCase()}.`);
  }
  try {
    const result = await decideStage(run.id, req.body.stage, req.user.id, req.body.decision, req.body.comment);
    await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { stage: req.body.stage, decision: req.body.decision } });
    res.json({ success: true, data: result });
  } catch (e) { throw new ApiError(e.status || 400, e.message); }
});

export const lock = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  try { const result = await lockRun(run.id, req.user.id, req.body.reason); await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { action: 'lock' } }); res.json({ success: true, data: result }); }
  catch (e) { throw new ApiError(e.status || 400, e.message); }
});

export const reverse = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  try { const result = await reverseRun(run.id, req.user.id, req.body.reason); await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { action: 'reverse' } }); res.json({ success: true, data: result }); }
  catch (e) { throw new ApiError(e.status || 400, e.message); }
});

// ── Generators ──────────────────────────────────────────────────────────────
export const doPayslips = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  if (!['APPROVED', 'LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status)) throw ApiError.badRequest('Payroll must be approved/locked');
  const count = await generatePayslips(run.id);
  res.json({ success: true, data: { payslips: count } });
});

export const doBankFile = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
  if (!['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status)) throw ApiError.badRequest('Lock payroll before generating the bank file');
  const batch = await generateBankFile(run.id, req.body.method || 'BANK_TRANSFER');
  await snapshotLiabilities(run.id);
  res.json({ success: true, data: batch });
});

export const downloadBankFile = asyncHandler(async (req, res) => {
  const batch = await prisma.payrollPaymentBatch.findUnique({ where: { id: req.params.batchId }, include: { instructions: true } });
  if (!batch || !(await canAccessPayrollCompany(req.user, batch.companyId))) throw ApiError.notFound('Batch not found');
  const csv = bankBatchToCsv(batch);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${batch.reference}.csv"`);
  res.send(csv);
});

export const doJournal = asyncHandler(async (req, res) => {
  const run = await loadRun(req);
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
  const status = req.body.status === 'PAID' ? 'PAID' : 'PAYMENT_SUBMITTED';
  await prisma.payrollRun.update({ where: { id: run.id }, data: { status } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PayrollRun', entityId: run.id, metadata: { payment: status } });
  res.json({ success: true, data: { status } });
});
