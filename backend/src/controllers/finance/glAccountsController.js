import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { audit, writeCompany } from '../../services/finance/guards.js';
import { GL_ACCOUNT_GROUPS, customAccountDetails, customAccountKey } from '../../services/finance/glAccounts.service.js';
import { POSTING_KEYS } from '../../services/finance/journal.service.js';
import { classify, OPENING_KEY } from '../../services/finance/statements.service.js';

const accountName = (value) => {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 120) throw ApiError.badRequest('Enter an account name of 1 to 120 characters');
  return name;
};

const customRow = (account) => ({
  ...customAccountDetails(account), id: account.id, key: customAccountKey(account.id),
  code: account.code, origin: 'Company', isActive: account.isActive,
});

export const listAccounts = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const [custom, cash, mappings] = await Promise.all([
    prisma.finGlAccount.findMany({ where: { companyId }, orderBy: { code: 'asc' } }),
    prisma.finAccount.findMany({ where: { companyId }, select: { id: true, name: true, isActive: true }, orderBy: { name: 'asc' } }),
    prisma.finGlMapping.findMany({ where: { companyId }, select: { key: true, glCode: true } }),
  ]);
  const codes = new Map(mappings.map(({ key, glCode }) => [key, glCode]));
  const system = [...new Set([...POSTING_KEYS.map(([key]) => key), OPENING_KEY])].map((key) => ({
    ...classify(key), key, code: codes.get(key) || '', origin: 'System', isActive: true,
  }));
  const cashRows = cash.map((account) => {
    const key = `CASH:${account.id}`;
    return { ...classify(key, account.name), key, code: codes.get(key) || codes.get('CASH') || '', origin: 'Cash & Bank', isActive: account.isActive };
  });
  res.json({ success: true, data: { companyId, accounts: [...custom.map(customRow), ...system, ...cashRows] } });
});

export const createAccount = asyncHandler(async (req, res) => {
  const { code: enteredCode, name: enteredName, type } = req.body || {};
  const companyId = await writeCompany(req, req.body?.companyId);
  const code = typeof enteredCode === 'string' ? enteredCode.trim().toUpperCase() : '';
  if (!/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(code)) throw ApiError.badRequest('Use 1 to 40 letters, numbers, dots, underscores or dashes for the account code');
  const name = accountName(enteredName);
  if (typeof type !== 'string' || !Object.hasOwn(GL_ACCOUNT_GROUPS, type)) throw ApiError.badRequest('Choose an account type');
  let account;
  try {
    account = await prisma.finGlAccount.create({ data: { companyId, code, name, type } });
  } catch (error) {
    if (error.code === 'P2002') throw ApiError.conflict(`Account code ${code} already exists for this company`);
    throw error;
  }
  await audit(req, 'CREATE', 'FinGlAccount', account.id, { companyId, code, type });
  res.status(201).json({ success: true, data: customRow(account) });
});

export const updateAccount = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const { name, isActive } = req.body || {};
  if (typeof isActive !== 'boolean') throw ApiError.badRequest('Choose whether the account is active');
  let account;
  try {
    account = await prisma.finGlAccount.update({
      where: { id: req.params.id, companyId }, data: { name: accountName(name), isActive },
    });
  } catch (error) {
    if (error.code === 'P2025') throw ApiError.notFound('Account not found');
    throw error;
  }
  await audit(req, 'UPDATE', 'FinGlAccount', account.id, { companyId, name: account.name, isActive });
  res.json({ success: true, data: customRow(account) });
});
