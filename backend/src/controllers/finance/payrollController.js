/*
 * Payroll amounts Finance pays: statutory payables (PAYE, SDL, NSSF, WCF,
 * HESLB, health) and net salary batches from locked payroll runs. Paying one
 * records the cash movement on the Finance account; the journal export posts
 * it against the payroll payable.
 */
import asyncHandler from '../../utils/asyncHandler.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { audit, financeScope } from '../../services/finance/guards.js';
import { payrollPayables, payLiability, payBatch } from '../../services/payroll/finance.service.js';

const access = (req) => (companyId) => canAccessCompany(req.user, companyId);

export const listPayrollPayables = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  res.json({ success: true, data: await payrollPayables(companyWhere, { status: req.query.status === 'ALL' ? 'ALL' : 'OPEN' }) });
});

export const payPayrollLiability = asyncHandler(async (req, res) => {
  const row = await payLiability(req.params.id, req.body || {}, req.user, access(req));
  await audit(req, 'PAY', 'PayrollLiability', row.id, { type: row.type, amount: Number(row.amount), accountId: row.accountId });
  res.json({ success: true, data: row });
});

export const payPayrollBatch = asyncHandler(async (req, res) => {
  const row = await payBatch(req.params.id, req.body || {}, req.user, access(req));
  await audit(req, 'PAY', 'PayrollPaymentBatch', row.id, { reference: row.reference, amount: Number(row.totalAmount), accountId: row.accountId });
  res.json({ success: true, data: row });
});
