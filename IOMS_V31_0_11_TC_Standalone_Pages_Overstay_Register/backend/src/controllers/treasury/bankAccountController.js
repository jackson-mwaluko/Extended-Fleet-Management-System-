import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { treasuryScopeWhere, canAccessTreasuryCompany, hasTreasuryPermission, maskBankAccount } from '../../utils/treasuryAccess.js';

async function guard(req, companyId) {
  if (!(await canAccessTreasuryCompany(req.user, companyId))) throw ApiError.forbidden('No treasury access to this company');
}

// ── Banks (shared reference data) ────────────────────────────────────────────
export const listBanks = asyncHandler(async (_req, res) => {
  const banks = await prisma.bank.findMany({ where: { isActive: true }, include: { branches: true }, orderBy: { name: 'asc' } });
  res.json({ success: true, data: banks });
});

export const createBank = asyncHandler(async (req, res) => {
  const b = req.body;
  const bank = await prisma.bank.create({ data: { name: b.name, swiftCode: b.swiftCode || null, bankCode: b.bankCode || null, country: b.country || 'TZ' } });
  res.status(201).json({ success: true, data: bank });
});

// ── Company bank accounts ────────────────────────────────────────────────────
export const listAccounts = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.bankAccount.findMany({ where: { ...scope, deletedAt: null }, include: { bank: { select: { id: true, name: true, swiftCode: true } } }, orderBy: { accountName: 'asc' } });
  // Mask unless the caller can manage bank accounts (full detail).
  const showBalance = await hasTreasuryPermission(req.user, 'treasury.bankbalance.view', req.actingCompanyId);
  const data = await Promise.all(rows.map(async (a) => {
    const masked = await maskBankAccount(a, req.user, a.companyId);
    if (!showBalance) {
      return { ...masked, currentBalance: undefined, availableBalance: undefined, ledgerBalance: undefined, balanceHidden: true };
    }
    return masked;
  }));
  res.json({ success: true, data });
});

export const getAccount = asyncHandler(async (req, res) => {
  const a = await prisma.bankAccount.findUnique({ where: { id: req.params.id }, include: { bank: true, balances: { orderBy: { asOfDate: 'desc' }, take: 30 } } });
  if (!a) throw ApiError.notFound('Bank account not found');
  await guard(req, a.companyId);
  res.json({ success: true, data: await maskBankAccount(a, req.user, a.companyId) });
});

export const createAccount = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  await guard(req, companyId);
  const b = req.body;
  if (!b.bankId || !b.accountName || !b.accountNumber) throw ApiError.badRequest('bankId, accountName and accountNumber are required');
  const acct = await prisma.bankAccount.create({
    data: {
      companyId, bankId: b.bankId, bankBranchId: b.bankBranchId || null, accountName: b.accountName, accountNumber: b.accountNumber,
      currency: b.currency || 'TZS', accountType: b.accountType || 'CURRENT', purpose: b.purpose || null,
      currentBalance: b.currentBalance ?? 0, availableBalance: b.availableBalance ?? b.currentBalance ?? 0,
      ledgerBalance: b.ledgerBalance ?? 0, minimumBalance: b.minimumBalance ?? 0, overdraftLimit: b.overdraftLimit ?? 0,
      signatories: b.signatories || null, confidentialityLevel: b.confidentialityLevel || 'STANDARD', createdById: req.user.id,
    },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'BankAccount', entityId: acct.id, metadata: { companyId, accountName: acct.accountName }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: await maskBankAccount(acct, req.user, companyId) });
});

export const updateAccount = asyncHandler(async (req, res) => {
  const a = await prisma.bankAccount.findUnique({ where: { id: req.params.id } });
  if (!a) throw ApiError.notFound('Bank account not found');
  await guard(req, a.companyId);
  const updated = await prisma.bankAccount.update({ where: { id: a.id }, data: { ...req.body, id: undefined, companyId: undefined, updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'BankAccount', entityId: a.id, ipAddress: req.ip });
  res.json({ success: true, data: await maskBankAccount(updated, req.user, a.companyId) });
});

// POST /treasury/bank-accounts/:id/balance — record a balance snapshot.
export const recordBalance = asyncHandler(async (req, res) => {
  const a = await prisma.bankAccount.findUnique({ where: { id: req.params.id } });
  if (!a) throw ApiError.notFound('Bank account not found');
  await guard(req, a.companyId);
  const b = req.body;
  const snap = await prisma.bankAccountBalance.create({
    data: { companyId: a.companyId, bankAccountId: a.id, asOfDate: b.asOfDate ? new Date(b.asOfDate) : new Date(), currentBalance: b.currentBalance ?? 0, availableBalance: b.availableBalance ?? b.currentBalance ?? 0, source: b.source || 'MANUAL', createdById: req.user.id },
  });
  await prisma.bankAccount.update({ where: { id: a.id }, data: { currentBalance: b.currentBalance ?? a.currentBalance, availableBalance: b.availableBalance ?? a.availableBalance } });
  res.status(201).json({ success: true, data: snap });
});
