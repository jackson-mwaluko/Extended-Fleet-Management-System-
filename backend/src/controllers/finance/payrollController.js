/*
 * Payroll amounts Finance pays: statutory payables (PAYE, SDL, NSSF, WCF,
 * HESLB, health) and net salary batches from locked payroll runs. Paying one
 * records the cash movement on the Finance account; the journal export posts
 * it against the payroll payable.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { audit, financeScope } from '../../services/finance/guards.js';
import { payrollPayables, payLiability, payBatch } from '../../services/payroll/finance.service.js';
import { payrollInsights } from '../../services/finance/payrollInsights.service.js';
import { canSeeSalaries } from '../../services/finance/payrollPrivacy.service.js';
import { treasuryOn } from '../../services/treasury/access.js';

const access = (req) => (companyId) => canAccessCompany(req.user, companyId);

export const listPayrollPayables = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  res.json({ success: true, data: await payrollPayables(companyWhere, { status: req.query.status === 'ALL' ? 'ALL' : 'OPEN' }) });
});

export const payPayrollLiability = asyncHandler(async (req, res) => {
  const liability = await prisma.payrollLiability.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
  if (await treasuryOn(liability?.companyId)) throw ApiError.conflict('Treasury pays this company\'s payments. It is waiting in the Treasury queue.');
  const row = await payLiability(req.params.id, req.body || {}, req.user, access(req));
  await audit(req, 'PAY', 'PayrollLiability', row.id, { type: row.type, amount: Number(row.amount), accountId: row.accountId });
  res.json({ success: true, data: row });
});

export const payPayrollBatch = asyncHandler(async (req, res) => {
  const batch = await prisma.payrollPaymentBatch.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
  if (await treasuryOn(batch?.companyId)) throw ApiError.conflict('Treasury pays this company\'s payments. It is waiting in the Treasury queue.');
  const row = await payBatch(req.params.id, req.body || {}, req.user, access(req));
  await audit(req, 'PAY', 'PayrollPaymentBatch', row.id, { reference: row.reference, amount: Number(row.totalAmount), accountId: row.accountId });
  res.json({ success: true, data: row });
});

// GET /api/finance/payroll/insights?months=12 — payroll cost trends, no one's pay.
export const payrollInsightsReport = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const months = Math.min(Math.max(Number(req.query.months) || 12, 3), 24);
  const reveal = await canSeeSalaries(req.user, req.actingCompanyId || null);
  res.json({ success: true, data: await payrollInsights(companyWhere, { months, reveal }) });
});
