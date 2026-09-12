import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { treasuryScopeWhere, canAccessTreasuryCompany } from '../../utils/treasuryAccess.js';
import reconSvc from '../../services/treasury/reconciliation.service.js';

const D = (n) => new Decimal(n || 0);

async function guard(req, companyId) {
  if (!(await canAccessTreasuryCompany(req.user, companyId))) throw ApiError.forbidden('No treasury access to this company');
}

// GET /treasury/statements
export const listStatements = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.bankStatement.findMany({ where: scope, orderBy: { statementDate: 'desc' }, take: 100 });
  res.json({ success: true, data: rows });
});

// GET /treasury/statements/:id  → statement + lines + reconciliation summary
export const getStatement = asyncHandler(async (req, res) => {
  const stmt = await prisma.bankStatement.findUnique({ where: { id: req.params.id }, include: { lines: { orderBy: { valueDate: 'asc' } } } });
  if (!stmt) throw ApiError.notFound('Statement not found');
  await guard(req, stmt.companyId);
  const summary = await reconSvc.reconciliationSummary(stmt.id);
  res.json({ success: true, data: { ...stmt, summary } });
});

// POST /treasury/statements/import  { companyId, bankAccountId, statementDate, openingBalance, closingBalance, currency, fileName, csv }
export const importStatement = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  await guard(req, companyId);
  const { csv, bankAccountId } = req.body;
  if (!csv || !bankAccountId) throw ApiError.badRequest('csv and bankAccountId are required');

  const parsed = reconSvc.parseCsv(csv);
  const lines = reconSvc.normalizeLines(parsed);
  if (!lines.length) throw ApiError.badRequest('No transaction rows detected in the file');

  const movement = lines.reduce((a, l) => a.plus(D(l.amount)), D(0));
  const opening = req.body.openingBalance != null ? D(req.body.openingBalance) : D(0);
  const closing = req.body.closingBalance != null ? D(req.body.closingBalance) : opening.plus(movement);

  const stmt = await prisma.bankStatement.create({
    data: {
      companyId, bankAccountId, statementDate: req.body.statementDate ? new Date(req.body.statementDate) : new Date(),
      periodStart: lines[0]?.valueDate, periodEnd: lines[lines.length - 1]?.valueDate,
      openingBalance: opening.toFixed(2), closingBalance: closing.toFixed(2), currency: req.body.currency || 'TZS',
      source: 'CSV', fileName: req.body.fileName || 'import.csv', lineCount: lines.length, importedById: req.user.id,
      lines: { create: lines.map((l) => ({ companyId, valueDate: l.valueDate, description: l.description, reference: l.reference, debit: l.debit, credit: l.credit, amount: l.amount, runningBalance: l.runningBalance })) },
    },
    include: { lines: true },
  });
  // Auto-suggest matches right away.
  const matchResult = await reconSvc.suggestMatches(stmt.id, req.user);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'BankStatement', entityId: stmt.id, metadata: { companyId, lines: lines.length, suggested: matchResult.suggested }, ipAddress: req.ip });
  const summary = await reconSvc.reconciliationSummary(stmt.id);
  res.status(201).json({ success: true, data: { ...stmt, summary, autoMatch: matchResult } });
});

// POST /treasury/statements/:id/auto-match
export const autoMatch = asyncHandler(async (req, res) => {
  const stmt = await prisma.bankStatement.findUnique({ where: { id: req.params.id } });
  if (!stmt) throw ApiError.notFound('Statement not found');
  await guard(req, stmt.companyId);
  const result = await reconSvc.suggestMatches(stmt.id, req.user);
  res.json({ success: true, data: result });
});

// POST /treasury/statement-lines/:id/match  { status, executionId?, paymentRequestId? }
export const setMatch = asyncHandler(async (req, res) => {
  const line = await prisma.bankStatementLine.findUnique({ where: { id: req.params.id } });
  if (!line) throw ApiError.notFound('Line not found');
  await guard(req, line.companyId);
  const status = String(req.body.status || 'MATCHED').toUpperCase();
  const updated = await reconSvc.setLineMatch(line.id, { status, executionId: req.body.executionId, paymentRequestId: req.body.paymentRequestId }, req.user);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'BankStatementLine', entityId: line.id, metadata: { status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
