/*
 * Driver self-service requests (leave, salary advance, loan) through the
 * in-app HR module. They used to go to the external Django HR system. Each
 * request is created and submitted into the normal approval workflow, the
 * same as from the web /leave, /advances and /loans pages.
 */
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import * as advances from '../services/advance/advance.service.js';
import * as loans from '../services/advance/loan.service.js';
import { selfEmployee } from './selfPayrollController.js';
import { snapTerm } from '../services/advance/terms.js';

export { applyLeave as createLeaveRequest } from './leaveRequestController.js';
export { downloadMyPayslip } from './selfPayrollController.js';


async function requireEmployee(req) {
  const emp = await selfEmployee(req);
  if (!emp) throw ApiError.notFound('No employee record is linked to this account. Ask HR to link it.');
  return emp;
}

/** Create a salary advance and submit it; the eligibility check runs on submit. */
export const createAdvanceRequest = asyncHandler(async (req, res) => {
  const emp = await requireEmployee(req);
  const amount = Number(req.body?.amount);
  const reason = String(req.body?.reason || '').trim();
  if (!(amount > 0) || !reason) throw ApiError.badRequest('amount and reason are required.');
  // Next payroll, 3, 6, 9 months … up to the advance policy's longest recovery.
  const policy = await advances.resolvePolicy(emp.companyId);
  const periods = snapTerm(req.body.numberOfInstallments, policy?.maxRecoveryPeriods || 6);
  const draft = await advances.createRequest(emp.companyId, emp.id, { amount, reason, recoveryType: periods > 1 ? 'MULTIPLE' : 'ONE_TIME', preferredPeriods: periods }, req.user.id);
  let submitted;
  try {
    submitted = await advances.submitRequest(draft.id, req.user.id);
  } catch (e) {
    // Not eligible: keep nothing half-made.
    await prisma.salaryAdvanceRequest.update({ where: { id: draft.id }, data: { status: 'CANCELLED' } }).catch(() => {});
    throw new ApiError(e.status || 400, e.message);
  }
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'SalaryAdvanceRequest', entityId: draft.id, metadata: { amount, via: 'self' } });
  res.status(201).json({ success: true, data: submitted });
});

/** Create a staff loan and submit it for approval. */
export const createLoanRequest = asyncHandler(async (req, res) => {
  const emp = await requireEmployee(req);
  const principal = Number(req.body?.amount);
  const reason = String(req.body?.reason || '').trim();
  if (!(principal > 0) || !reason) throw ApiError.badRequest('amount and reason are required.');
  const guarantorName = String(req.body.guarantorName || '').trim();
  const loanType = req.body.loanTypeId ? await prisma.employeeLoanType.findUnique({ where: { id: req.body.loanTypeId }, select: { maxInstallments: true, maxPrincipal: true } }) : null;
  if (loanType?.maxPrincipal != null && principal > Number(loanType.maxPrincipal)) throw ApiError.badRequest(`The most this loan type lends is ${Number(loanType.maxPrincipal).toLocaleString('en-US')}.`);
  // Next payroll, 3, 6, 9 months, 1–5 years: never past what the loan type allows.
  const term = snapTerm(req.body.numberOfInstallments, loanType?.maxInstallments);
  const draft = await loans.createLoan(emp.companyId, emp.id, {
    principal, reason, numberOfInstallments: term, loanTypeId: req.body.loanTypeId || null,
    guarantors: guarantorName ? [{ type: 'EXTERNAL', name: guarantorName, phone: String(req.body.guarantorPhone || '').trim() || null }] : [],
  }, req.user.id);
  const submitted = await loans.submitLoan(draft.id);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeLoan', entityId: draft.id, metadata: { principal, via: 'self' } });
  res.status(201).json({ success: true, data: submitted });
});
