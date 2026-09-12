import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { treasuryScopeWhere, canAccessTreasuryCompany, hasTreasuryPermission } from '../../utils/treasuryAccess.js';
import { sendPayrollToTreasury } from '../../services/treasury/integration.service.js';

// GET /treasury/payroll-queue — payroll payment requests received into treasury.
// Shows totals only; individual employee salary detail requires the extra
// treasury.payroll.salary.view permission.
export const list = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.payrollPaymentRequest.findMany({ where: scope, orderBy: { createdAt: 'desc' }, take: 200 });
  // Attach the linked generic payment request status where present.
  const prIds = rows.map((r) => r.paymentRequestId).filter(Boolean);
  const prs = prIds.length ? await prisma.paymentRequest.findMany({ where: { id: { in: prIds } }, select: { id: true, number: true, status: true, paidAmount: true, outstandingAmount: true } }) : [];
  const byId = Object.fromEntries(prs.map((p) => [p.id, p]));
  res.json({ success: true, data: rows.map((r) => ({ ...r, paymentRequest: r.paymentRequestId ? byId[r.paymentRequestId] || null : null })) });
});

// GET /treasury/payroll-queue/:runId — verification detail Treasury needs.
export const get = asyncHandler(async (req, res) => {
  const bridge = await prisma.payrollPaymentRequest.findUnique({ where: { payrollRunId: req.params.runId } });
  if (!bridge) throw ApiError.notFound('Payroll payment request not found');
  if (!(await canAccessTreasuryCompany(req.user, bridge.companyId))) throw ApiError.forbidden('No treasury access to this company');

  const run = await prisma.payrollRun.findUnique({ where: { id: bridge.payrollRunId } });
  const lock = await prisma.payrollLock.findUnique({ where: { payrollRunId: bridge.payrollRunId } }).catch(() => null);
  const batches = await prisma.payrollPaymentBatch.findMany({ where: { payrollRunId: bridge.payrollRunId }, select: { id: true, reference: true, method: true, totalAmount: true, count: true, status: true } });

  // Treasury verification facts (no salary detail leaked).
  const verification = {
    payrollApprovalStatus: run?.status,
    payrollLocked: !!lock,
    bankFileTotals: batches.reduce((a, b) => a + Number(b.totalAmount), 0),
    paymentInstructionCount: batches.reduce((a, b) => a + b.count, 0),
    duplicatePaymentRisk: false,
  };

  let employeeDetail = null;
  if (await hasTreasuryPermission(req.user, 'treasury.payroll.salary.view', bridge.companyId)) {
    employeeDetail = await prisma.payrollRunEmployee.findMany({
      where: { payrollRunId: bridge.payrollRunId },
      select: { id: true, employeeId: true, netPay: true, paymentMethod: true, bankAccountId: true },
    });
  }

  res.json({ success: true, data: { ...bridge, run: run ? { reference: run.reference, status: run.status, employeeCount: run.employeeCount, totalNet: run.totalNet } : null, batches, verification, employeeDetail } });
});

// POST /treasury/payroll-queue/:runId/resend — retry the payroll→treasury push.
export const resend = asyncHandler(async (req, res) => {
  const run = await prisma.payrollRun.findUnique({ where: { id: req.params.runId } });
  if (!run) throw ApiError.notFound('Payroll run not found');
  if (!(await canAccessTreasuryCompany(req.user, run.companyId))) throw ApiError.forbidden('No treasury access to this company');
  const result = await sendPayrollToTreasury(run.id, req.user).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PayrollPaymentRequest', entityId: result.request.id, metadata: { runId: run.id, resend: true }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});
