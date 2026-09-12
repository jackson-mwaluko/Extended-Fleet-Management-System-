import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { treasuryScopeWhere, canAccessTreasuryCompany, maskBeneficiaryAccount } from '../../utils/treasuryAccess.js';
import { notifyPermissionHolders } from '../../services/treasury/notify.js';

async function decorate(b, req) {
  const accounts = await Promise.all((b.bankAccounts || []).map((a) => maskBeneficiaryAccount(a, req.user, b.companyId)));
  return { ...b, bankAccounts: accounts };
}

// GET /treasury/beneficiaries
export const list = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope, deletedAt: null };
  if (req.query.type) where.type = req.query.type;
  if (req.query.q) where.name = { contains: req.query.q, mode: 'insensitive' };
  const rows = await prisma.beneficiary.findMany({ where, include: { bankAccounts: { where: { isActive: true } } }, orderBy: { name: 'asc' }, take: 500 });
  const data = await Promise.all(rows.map((b) => decorate(b, req)));
  res.json({ success: true, data });
});

export const get = asyncHandler(async (req, res) => {
  const b = await prisma.beneficiary.findUnique({ where: { id: req.params.id }, include: { bankAccounts: true } });
  if (!b) throw ApiError.notFound('Beneficiary not found');
  await guard(req, b.companyId);
  res.json({ success: true, data: await decorate(b, req) });
});

async function guard(req, companyId) {
  if (!(await canAccessTreasuryCompany(req.user, companyId))) throw ApiError.forbidden('No treasury access to this company');
}

export const create = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  await guard(req, companyId);
  const b = req.body;
  const created = await prisma.beneficiary.create({
    data: {
      companyId, type: b.type || 'SUPPLIER', name: b.name, legalName: b.legalName || null, tradingName: b.tradingName || null,
      tin: b.tin || null, registrationNumber: b.registrationNumber || null, email: b.email || null, phone: b.phone || null,
      address: b.address || null, currency: b.currency || 'TZS', taxStatus: b.taxStatus || null, withholdingTaxStatus: b.withholdingTaxStatus || null,
      riskRating: b.riskRating || 'LOW', employeeId: b.employeeId || null, linkedCompanyId: b.linkedCompanyId || null, createdById: req.user.id,
      bankAccounts: b.bankAccounts?.length ? { create: b.bankAccounts.map((a) => ({
        companyId, bankName: a.bankName || null, bankCode: a.bankCode || null, branchName: a.branchName || null, branchCode: a.branchCode || null,
        swiftCode: a.swiftCode || null, accountName: a.accountName, accountNumber: a.accountNumber || null, mobileNumber: a.mobileNumber || null,
        currency: a.currency || b.currency || 'TZS', isPrimary: !!a.isPrimary, createdById: req.user.id, lastChangedById: req.user.id, lastChangedAt: new Date(),
      })) } : undefined,
    },
    include: { bankAccounts: true },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Beneficiary', entityId: created.id, metadata: { companyId, name: created.name }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: await decorate(created, req) });
});

export const update = asyncHandler(async (req, res) => {
  const b = await prisma.beneficiary.findUnique({ where: { id: req.params.id } });
  if (!b) throw ApiError.notFound('Beneficiary not found');
  await guard(req, b.companyId);
  const updated = await prisma.beneficiary.update({ where: { id: b.id }, data: { ...req.body, updatedById: req.user.id, id: undefined, bankAccounts: undefined, companyId: undefined } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Beneficiary', entityId: b.id, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /treasury/beneficiaries/:id/verify
export const verify = asyncHandler(async (req, res) => {
  const b = await prisma.beneficiary.findUnique({ where: { id: req.params.id } });
  if (!b) throw ApiError.notFound('Beneficiary not found');
  await guard(req, b.companyId);
  const status = String(req.body.status || 'VERIFIED').toUpperCase();
  const updated = await prisma.beneficiary.update({ where: { id: b.id }, data: { verificationStatus: status, verifiedById: req.user.id, verifiedAt: new Date() } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Beneficiary', entityId: b.id, metadata: { verificationStatus: status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /treasury/beneficiaries/:id/bank-accounts — change control on bank details.
export const addBankAccount = asyncHandler(async (req, res) => {
  const b = await prisma.beneficiary.findUnique({ where: { id: req.params.id } });
  if (!b) throw ApiError.notFound('Beneficiary not found');
  await guard(req, b.companyId);
  const a = req.body;
  // A new/changed bank detail starts UNVERIFIED and must be verified before payment where configured.
  const acct = await prisma.beneficiaryBankAccount.create({
    data: {
      companyId: b.companyId, beneficiaryId: b.id, bankName: a.bankName || null, bankCode: a.bankCode || null, branchName: a.branchName || null,
      branchCode: a.branchCode || null, swiftCode: a.swiftCode || null, accountName: a.accountName, accountNumber: a.accountNumber || null,
      mobileNumber: a.mobileNumber || null, currency: a.currency || b.currency || 'TZS', isPrimary: !!a.isPrimary,
      verificationStatus: 'UNVERIFIED', createdById: req.user.id, lastChangedById: req.user.id, lastChangedAt: new Date(),
    },
  });
  // Warn authorised finance/treasury users that beneficiary bank details changed.
  await notifyPermissionHolders('treasury.beneficiary.manage', b.companyId, {
    pr: { id: b.id, number: b.name, companyId: b.companyId, totalAmount: 0, currency: b.currency, status: 'BENEFICIARY_BANK_CHANGED' },
    title: 'Beneficiary bank details changed — verification required',
    message: `${b.name}: new bank account added and awaiting verification`, email: true,
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'BeneficiaryBankAccount', entityId: acct.id, metadata: { beneficiaryId: b.id }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: await maskBeneficiaryAccount(acct, req.user, b.companyId) });
});

// POST /treasury/beneficiary-accounts/:id/verify
export const verifyBankAccount = asyncHandler(async (req, res) => {
  const acct = await prisma.beneficiaryBankAccount.findUnique({ where: { id: req.params.id } });
  if (!acct) throw ApiError.notFound('Account not found');
  await guard(req, acct.companyId);
  const updated = await prisma.beneficiaryBankAccount.update({ where: { id: acct.id }, data: { verificationStatus: 'VERIFIED', verifiedById: req.user.id, verifiedAt: new Date() } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'BeneficiaryBankAccount', entityId: acct.id, metadata: { verified: true }, ipAddress: req.ip });
  res.json({ success: true, data: await maskBeneficiaryAccount(updated, req.user, acct.companyId) });
});

// ── Branded export + bulk import ─────────────────────────────────────────────
import multer from 'multer';
import { buildListWorkbook, sendWorkbook } from '../../utils/exporter.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';
import { buildTemplateWorkbook, parseSheetRows } from '../../services/hr/bulkImport.service.js';

export const uploadImport = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const BENEFICIARY_IMPORT_SPEC = [
  { key: 'name', header: 'Name', required: true, example: 'TechSupply Ltd', note: 'Display name of the beneficiary.' },
  { key: 'type', header: 'Type', example: 'SUPPLIER', note: 'SUPPLIER, EMPLOYEE, STATUTORY, INTERCOMPANY, CUSTOMER, OTHER. Defaults to SUPPLIER.' },
  { key: 'tin', header: 'TIN', example: '123-456-789', note: 'Tax identification number (optional).' },
  { key: 'email', header: 'Email', example: 'accounts@techsupply.co.tz', note: 'Optional.' },
  { key: 'phone', header: 'Phone', example: '+255700000000', note: 'Optional.' },
  { key: 'currency', header: 'Currency', example: 'TZS', note: 'Defaults to TZS.' },
  { key: 'bankName', header: 'Bank Name', example: 'CRDB Bank', note: 'Optional — creates a primary bank account when present.' },
  { key: 'accountName', header: 'Account Name', example: 'TechSupply Ltd', note: 'Required if Bank Name is given.' },
  { key: 'accountNumber', header: 'Account Number', example: '0150123456789', note: 'Bank account or mobile number.' },
  { key: 'swiftCode', header: 'SWIFT', example: 'CORUTZTZ', note: 'Optional.' },
];

const BEN_TYPES = ['SUPPLIER', 'EMPLOYEE', 'STATUTORY', 'INTERCOMPANY', 'CUSTOMER', 'OTHER'];

// GET /treasury/beneficiaries/export.xlsx
export const exportBeneficiaries = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.beneficiary.findMany({ where: { ...scope, deletedAt: null }, orderBy: { name: 'asc' } });
  const columns = [
    { header: 'Name', key: 'name', width: 28 },
    { header: 'Type', key: 'type', width: 16 },
    { header: 'TIN', key: 'tin', width: 18 },
    { header: 'Email', key: 'email', width: 26 },
    { header: 'Phone', key: 'phone', width: 18 },
    { header: 'Currency', key: 'currency', width: 10 },
    { header: 'Verification', key: 'verificationStatus', width: 16 },
    { header: 'Risk', key: 'riskRating', width: 10 },
  ];
  const data = rows.map((r) => ({ name: r.name, type: r.type, tin: r.tin || '', email: r.email || '', phone: r.phone || '', currency: r.currency, verificationStatus: r.verificationStatus, riskRating: r.riskRating }));
  const { company, brand, addressLines } = await loadBrand(req.actingCompanyId);
  const logoBuffer = await fetchLogo(company?.logoUrl);
  const wb = await buildListWorkbook({ title: 'Beneficiaries', columns, rows: data, companyName: company?.name, brand, addressLines, logoBuffer });
  await sendWorkbook(res, wb, `treasury-beneficiaries-${Date.now()}.xlsx`);
});

// GET /treasury/beneficiaries/import-template.xlsx
export const importTemplate = asyncHandler(async (req, res) => {
  const { company, brand } = await loadBrand(req.actingCompanyId);
  const wb = await buildTemplateWorkbook({ title: 'Beneficiaries', spec: BENEFICIARY_IMPORT_SPEC, brand, companyName: company?.name, instructions: ['A primary bank account is created when Bank Name + Account Name are provided.', 'Imported beneficiaries start as UNVERIFIED and must be verified before payment.'] });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="beneficiary-import-template.xlsx"');
  await wb.xlsx.write(res); res.end();
});

// POST /treasury/beneficiaries/import   (multipart: file=<xlsx>)
export const importBeneficiaries = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No file uploaded');
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('Select a company to import into');
  if (!(await canAccessTreasuryCompany(req.user, companyId))) throw ApiError.forbidden('No treasury access to this company');

  const { rows, errors } = await parseSheetRows(req.file.buffer, BENEFICIARY_IMPORT_SPEC);
  const created = [];
  const rowErrors = [...errors];
  for (const row of rows) {
    try {
      const type = BEN_TYPES.includes(String(row.type).toUpperCase()) ? String(row.type).toUpperCase() : 'SUPPLIER';
      const hasBank = row.bankName && row.accountName;
      const ben = await prisma.beneficiary.create({
        data: {
          companyId, name: row.name, type, tin: row.tin || null, email: row.email || null, phone: row.phone || null,
          currency: row.currency || 'TZS', createdById: req.user.id,
          ...(hasBank ? { bankAccounts: { create: [{ companyId, bankName: row.bankName, accountName: row.accountName, accountNumber: row.accountNumber || null, swiftCode: row.swiftCode || null, currency: row.currency || 'TZS', isPrimary: true, createdById: req.user.id }] } } : {}),
        },
      });
      created.push({ id: ben.id, name: ben.name });
    } catch (e) {
      rowErrors.push(`Row ${row.__row}: ${e.message}`);
    }
  }
  await logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'Beneficiary', metadata: { created: created.length, errors: rowErrors.length } });
  res.status(created.length ? 201 : 400).json({ success: created.length > 0, data: { created, createdCount: created.length, errors: rowErrors } });
});
