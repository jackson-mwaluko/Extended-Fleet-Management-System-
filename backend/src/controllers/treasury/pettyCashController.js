import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { treasuryScopeWhere, canAccessTreasuryCompany } from '../../utils/treasuryAccess.js';

const D = (n) => new Decimal(n || 0);

async function guard(req, companyId) {
  if (!(await canAccessTreasuryCompany(req.user, companyId))) throw ApiError.forbidden('No treasury access to this company');
}

// GET /treasury/petty-cash
export const listFunds = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.pettyCashFund.findMany({ where: { ...scope, isActive: true }, orderBy: { name: 'asc' } });
  res.json({ success: true, data: rows.map((f) => ({ ...f, low: D(f.currentBalance).lessThanOrEqualTo(D(f.lowBalanceThreshold)) })) });
});

// POST /treasury/petty-cash
export const createFund = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  await guard(req, companyId);
  const b = req.body;
  const fund = await prisma.pettyCashFund.create({
    data: {
      companyId, name: b.name, custodianId: b.custodianId || null, currency: b.currency || 'TZS',
      floatAmount: b.floatAmount ?? 0, currentBalance: b.currentBalance ?? b.floatAmount ?? 0,
      lowBalanceThreshold: b.lowBalanceThreshold ?? 0, bankAccountId: b.bankAccountId || null, createdById: req.user.id,
    },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PettyCashFund', entityId: fund.id, metadata: { companyId, name: fund.name }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: fund });
});

// GET /treasury/petty-cash/:id  → fund + recent transactions
export const getFund = asyncHandler(async (req, res) => {
  const fund = await prisma.pettyCashFund.findUnique({ where: { id: req.params.id }, include: { transactions: { orderBy: { txnDate: 'desc' }, take: 100 } } });
  if (!fund) throw ApiError.notFound('Fund not found');
  await guard(req, fund.companyId);
  res.json({ success: true, data: { ...fund, low: D(fund.currentBalance).lessThanOrEqualTo(D(fund.lowBalanceThreshold)) } });
});

// POST /treasury/petty-cash/:id/transactions
// REPLENISHMENT / RETURN increase the float; EXPENSE decreases it; ADJUSTMENT is signed.
export const recordTransaction = asyncHandler(async (req, res) => {
  const fund = await prisma.pettyCashFund.findUnique({ where: { id: req.params.id } });
  if (!fund) throw ApiError.notFound('Fund not found');
  await guard(req, fund.companyId);
  const b = req.body;
  const type = String(b.type || 'EXPENSE').toUpperCase();
  const amount = D(b.amount);
  if (amount.lessThanOrEqualTo(0) && type !== 'ADJUSTMENT') throw ApiError.badRequest('Amount must be positive');

  let delta;
  if (type === 'EXPENSE') delta = amount.negated();
  else if (type === 'REPLENISHMENT' || type === 'RETURN') delta = amount;
  else delta = D(b.signedAmount ?? b.amount); // ADJUSTMENT keeps caller's sign

  const newBalance = D(fund.currentBalance).plus(delta);
  if (newBalance.lessThan(0)) throw ApiError.badRequest('This would take the fund below zero');

  const result = await prisma.$transaction(async (tx) => {
    const txn = await tx.pettyCashTransaction.create({
      data: {
        companyId: fund.companyId, fundId: fund.id, type, txnDate: b.txnDate ? new Date(b.txnDate) : new Date(),
        description: b.description || type, category: b.category || null, amount: amount.abs().toFixed(2),
        balanceAfter: newBalance.toFixed(2), reference: b.reference || null, receiptUrl: b.receiptUrl || null,
        status: type === 'EXPENSE' ? 'RECORDED' : 'APPROVED', recordedById: req.user.id,
      },
    });
    const updated = await tx.pettyCashFund.update({ where: { id: fund.id }, data: { currentBalance: newBalance.toFixed(2) } });
    return { txn, fund: updated };
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PettyCashTransaction', entityId: result.txn.id, metadata: { fundId: fund.id, type }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: result });
});

// POST /treasury/petty-cash-transactions/:id/approve
export const approveTransaction = asyncHandler(async (req, res) => {
  const txn = await prisma.pettyCashTransaction.findUnique({ where: { id: req.params.id } });
  if (!txn) throw ApiError.notFound('Transaction not found');
  await guard(req, txn.companyId);
  const updated = await prisma.pettyCashTransaction.update({ where: { id: txn.id }, data: { status: 'APPROVED', approvedById: req.user.id, approvedAt: new Date() } });
  res.json({ success: true, data: updated });
});
