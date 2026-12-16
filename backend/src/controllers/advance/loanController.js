import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { buildListWorkbook, firstCompanyName, sendWorkbook } from '../../utils/exporter.js';
import * as svc from '../../services/advance/loan.service.js';
import { treasuryOn } from '../../services/treasury/access.js';

const ok = (res, data, meta) => res.json({ success: true, data, ...(meta ? { meta } : {}) });
const num = (v) => (v == null ? 0 : Number(v));
async function selfEmployee(req) {
  const e = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null } });
  if (!e) throw ApiError.badRequest('Your user is not linked to an employee record.');
  return e;
}
const companyOf = (req, fallback) => req.actingCompanyId || req.body?.companyId || req.query?.companyId || fallback;
const loanInclude = {
  employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true, departmentId: true, userId: true } },
  loanType: true, approvals: { orderBy: { sequence: 'asc' } }, guarantors: true, documents: true, schedule: { orderBy: { sequence: 'asc' } },
};

/* ── Loan types ───────────────────────────────────────── */
export const types = {
  list: asyncHandler(async (req, res) => ok(res, await prisma.employeeLoanType.findMany({ where: { OR: [{ companyId: companyOf(req) }, { companyId: null }] }, orderBy: { name: 'asc' } }))),
  create: asyncHandler(async (req, res) => {
    const t = await prisma.employeeLoanType.create({ data: { ...req.body, companyId: companyOf(req, req.body.companyId ?? null), createdById: req.user.id } });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeLoanType', entityId: t.id, metadata: { name: t.name } });
    ok(res, t);
  }),
  update: asyncHandler(async (req, res) => ok(res, await prisma.employeeLoanType.update({ where: { id: req.params.id }, data: req.body }))),
};

/* ── Quote (preview amortization) ─────────────────────── */
export const quote = asyncHandler(async (req, res) => ok(res, svc.quoteLoan(req.body)));

/* ── Self-service + management ────────────────────────── */
export const myLoans = asyncHandler(async (req, res) => {
  const emp = await selfEmployee(req);
  ok(res, await prisma.employeeLoan.findMany({ where: { employeeId: emp.id }, include: loanInclude, orderBy: { createdAt: 'desc' } }));
});
export const list = asyncHandler(async (req, res) => ok(res, await prisma.employeeLoan.findMany({ where: { ...(companyOf(req) ? { companyId: companyOf(req) } : {}) }, include: loanInclude, orderBy: { createdAt: 'desc' } })));
export const get = asyncHandler(async (req, res) => { const l = await prisma.employeeLoan.findUnique({ where: { id: req.params.id }, include: loanInclude }); if (!l) throw ApiError.notFound('Loan not found'); ok(res, l); });

export const create = asyncHandler(async (req, res) => {
  const emp = req.body.employeeId ? await prisma.employee.findUnique({ where: { id: req.body.employeeId } }) : await selfEmployee(req);
  if (!emp) throw ApiError.notFound('Employee not found');
  const l = await svc.createLoan(emp.companyId, emp.id, req.body, req.user.id);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeLoan', entityId: l.id, metadata: { principal: req.body.principal } });
  ok(res, l);
});

export const submit = asyncHandler(async (req, res) => { const l = await svc.submitLoan(req.params.id); await logActivity({ userId: req.user.id, action: 'SUBMIT', entity: 'EmployeeLoan', entityId: req.params.id }); ok(res, l); });

export const decide = asyncHandler(async (req, res) => {
  const { stage, decision, comment } = req.body;
  const result = await svc.decideLoan(req.params.id, stage, req.user.id, decision, comment);
  await logActivity({ userId: req.user.id, action: `LOAN_${decision}`, entity: 'EmployeeLoan', entityId: req.params.id, metadata: { stage } });
  const l = await prisma.employeeLoan.findUnique({ where: { id: req.params.id }, include: { employee: { select: { userId: true } } } });
  if (l?.employee?.userId) await notify({ userId: l.employee.userId, type: 'LOAN', title: `Loan ${result.status}`, message: `Your loan is now ${result.status}.`, link: `/loans/${l.id}` });
  ok(res, result);
});

export const disburse = asyncHandler(async (req, res) => {
  const loan = await prisma.employeeLoan.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
  if (await treasuryOn(loan?.companyId)) throw Object.assign(new Error('Treasury pays out this company\'s loans. The approved loan is waiting in the Treasury queue.'), { status: 409, statusCode: 409 });
  const result = await svc.disburseLoan(req.params.id, req.user.id, req.body);
  await logActivity({ userId: req.user.id, action: 'LOAN_DISBURSE', entity: 'EmployeeLoan', entityId: req.params.id });
  const l = await prisma.employeeLoan.findUnique({ where: { id: req.params.id }, include: { employee: { select: { userId: true } } } });
  if (l?.employee?.userId) await notify({ userId: l.employee.userId, type: 'LOAN', title: 'Loan disbursed', message: 'Your loan has been disbursed and a repayment schedule created.', link: `/loans/${l.id}` });
  ok(res, result);
});

export const repay = asyncHandler(async (req, res) => { const r = await svc.recordLoanRepayment(req.params.id, req.user.id, req.body.amount, req.body.method); await logActivity({ userId: req.user.id, action: 'LOAN_MANUAL_REPAY', entity: 'EmployeeLoan', entityId: req.params.id, metadata: { amount: req.body.amount } }); ok(res, r); });
export const reschedule = asyncHandler(async (req, res) => { const r = await svc.rescheduleLoan(req.params.id, req.user.id, req.body); await logActivity({ userId: req.user.id, action: 'LOAN_RESCHEDULE', entity: 'EmployeeLoan', entityId: req.params.id }); ok(res, r); });
export const settle = asyncHandler(async (req, res) => { const r = await svc.settleLoan(req.params.id, req.user.id); await logActivity({ userId: req.user.id, action: 'LOAN_SETTLE', entity: 'EmployeeLoan', entityId: req.params.id }); ok(res, r); });
export const writeOff = asyncHandler(async (req, res) => { const r = await svc.writeOffLoan(req.params.id, req.user.id, req.body.reason); await logActivity({ userId: req.user.id, action: 'LOAN_WRITEOFF', entity: 'EmployeeLoan', entityId: req.params.id }); ok(res, r); });

export const schedule = asyncHandler(async (req, res) => ok(res, await prisma.employeeLoanSchedule.findMany({ where: { loanId: req.params.id }, orderBy: { sequence: 'asc' } })));

/* ── Reports ──────────────────────────────────────────── */
const scopeWhere = (req, extra = {}) => ({ ...(companyOf(req) ? { companyId: companyOf(req) } : {}), ...extra });
export const reports = {
  register: asyncHandler(async (req, res) => ok(res, await prisma.employeeLoan.findMany({ where: scopeWhere(req), include: loanInclude, orderBy: { createdAt: 'desc' } }))),
  balances: asyncHandler(async (req, res) => ok(res, await prisma.employeeLoan.findMany({ where: scopeWhere(req, { outstanding: { gt: 0 }, status: { in: ['ACTIVE', 'DISBURSED', 'PARTIALLY_REPAID', 'RESCHEDULED'] } }), include: { employee: { select: { firstName: true, lastName: true, employeeNo: true } } }, orderBy: { outstanding: 'desc' } }))),
  overdue: asyncHandler(async (req, res) => {
    const nowP = (() => { const d = new Date(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; })();
    ok(res, await prisma.employeeLoanSchedule.findMany({ where: { status: { in: ['PENDING', 'PARTIAL'] }, period: { lt: nowP }, loan: scopeWhere(req) }, include: { loan: { include: { employee: { select: { firstName: true, lastName: true, employeeNo: true } } } } }, orderBy: { period: 'asc' }, take: 500 }));
  }),
  deductions: asyncHandler(async (req, res) => ok(res, await prisma.loanRepayment.findMany({ where: { source: 'PAYROLL', loan: scopeWhere(req) }, include: { loan: { select: { reference: true, employeeId: true } } }, orderBy: { createdAt: 'desc' }, take: 500 }))),
};

export const exportRegister = asyncHandler(async (req, res) => {
  const rows = await prisma.employeeLoan.findMany({ where: scopeWhere(req), include: loanInclude, orderBy: { createdAt: 'desc' } });
  const wb = await buildListWorkbook({
    title: 'Employee Loan Register', companyName: await firstCompanyName(),
    columns: ['Reference', 'Employee', 'Type', 'Principal', 'Interest', 'Installment', 'Outstanding', 'Status'],
    rows: rows.map((l) => [l.reference, `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.trim(), l.type, num(l.principal), num(l.totalInterest), num(l.installment), num(l.outstanding), l.status]),
  });
  await sendWorkbook(res, wb, 'loan-register.xlsx');
});
