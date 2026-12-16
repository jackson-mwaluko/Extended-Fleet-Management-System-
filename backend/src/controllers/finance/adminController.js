/*
 * Finance → administration: financial periods (close / reopen), module
 * settings (fuel rate, budget tolerance, approval threshold, terms) and the
 * lookups the Finance screens need.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { COST_GROUPS, DEFAULT_SETTINGS } from '../../services/finance/constants.js';
import { monthRange, periodOf } from '../../services/finance/money.js';
import { getFinanceSettings, settingsKey } from '../../services/finance/ledger.service.js';
import { companyRatesToTzs } from '../../utils/displayCurrency.js';
import { storeFile } from '../../services/storage.service.js';
import { INVOICE_DESIGNS, invoicePreviewPdf } from '../../services/finance/invoicePdf.service.js';
import { audit, financeScope, lockFinancePeriods, writeCompany } from '../../services/finance/guards.js';
import { BASE_CATEGORIES, loadExpenseCategories } from '../../services/finance/expenseCategories.js';
import { COST_GROUP_KEYS } from '../../services/finance/constants.js';
import { pendingPosting, postingCandidates } from '../../services/finance/glRegister.service.js';
import { normalizeRequestCharges } from '../../services/payments/requestPricing.js';

/** Things still open in a month that should be settled before it is closed. */
async function periodBlockers(companyId, period, db = prisma) {
  const range = monthRange(period);
  const [expenses, bills, drafts, journals] = await Promise.all([
    db.finExpense.count({ where: { companyId, status: { in: ['SUBMITTED', 'VERIFIED'] }, expenseDate: { gte: range.from, lte: range.to } } }),
    db.finSupplierBill.count({ where: { companyId, status: { in: ['SUBMITTED', 'VERIFIED'] }, billDate: { gte: range.from, lte: range.to } } }),
    db.finInvoice.count({ where: { companyId, status: { in: ['DRAFT', 'APPROVED'] }, issueDate: { gte: range.from, lte: range.to } } }),
    db.finJournalEntry.count({ where: { companyId, status: 'SUBMITTED', entryDate: { gte: range.from, lte: range.to } } }),
  ]);
  return { pendingExpenses: expenses, pendingBills: bills, unissuedInvoices: drafts, pendingJournals: journals, total: expenses + bills + drafts + journals };
}

export const listPeriods = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, i) => periodOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  const rows = await prisma.finPeriod.findMany({ where: { companyId, period: { in: months } } });
  const by = new Map(rows.map((r) => [r.period, r]));
  const data = await Promise.all(months.map(async (period) => ({
    period,
    status: by.get(period)?.status || 'OPEN',
    closedAt: by.get(period)?.closedAt || null,
    closedById: by.get(period)?.closedById || null,
    notes: by.get(period)?.notes || null,
    blockers: await periodBlockers(companyId, period),
  })));
  res.json({ success: true, data });
});

export const closePeriod = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const { period } = req.params;
  const range = monthRange(period);
  if (!range) throw ApiError.badRequest('Period must be YYYY-MM');
  if (period >= periodOf(new Date())) throw ApiError.badRequest('Only a past month can be closed');
  const { row, blockers } = await prisma.$transaction(async (tx) => {
    await lockFinancePeriods(tx, companyId);
    const selector = { companyId_period: { companyId, period } };
    const existing = await tx.finPeriod.findUnique({ where: selector });
    if (existing?.status === 'CLOSED') throw ApiError.conflict('This period is already closed');
    const sourceBlockers = await periodBlockers(companyId, period, tx);
    const candidates = await postingCandidates(companyId, range.from, range.to, tx);
    const gl = await pendingPosting(tx, companyId, candidates);
    const unpostedGlDocuments = gl.ready.length + gl.waiting;
    const blockers = { ...sourceBlockers, unpostedGlDocuments, total: sourceBlockers.total + unpostedGlDocuments };
    if (blockers.total && req.body?.force !== true) {
      throw new ApiError(409, `${blockers.total} item(s) in ${period} are still pending. Review them before closing.`, { blockers });
    }
    const values = { status: 'CLOSED', closedById: req.user.id, closedAt: new Date(), notes: req.body?.notes || null };
    const row = await tx.finPeriod.upsert({ where: selector, update: values, create: { companyId, period, ...values } });
    return { row, blockers };
  }, { timeout: 30000 });
  await audit(req, 'CLOSE_PERIOD', 'FinPeriod', row.id, { period, companyId, forced: !!blockers.total, blockers });
  res.json({ success: true, data: row });
});

export const reopenPeriod = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required to reopen a closed period');
  const updated = await prisma.$transaction(async (tx) => {
    await lockFinancePeriods(tx, companyId);
    const row = await tx.finPeriod.findUnique({ where: { companyId_period: { companyId, period: req.params.period } } });
    if (!row || row.status !== 'CLOSED') throw ApiError.conflict('This period is not closed');
    return tx.finPeriod.update({ where: { id: row.id }, data: { status: 'OPEN', notes: `Reopened: ${reason}` } });
  });
  await audit(req, 'REOPEN_PERIOD', 'FinPeriod', updated.id, { period: updated.period, companyId, reason });
  res.json({ success: true, data: updated });
});

export const getSettings = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId || null;
  res.json({ success: true, data: { settings: await getFinanceSettings(companyId), defaults: DEFAULT_SETTINGS, costGroups: COST_GROUPS } });
});

export const saveSettings = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const body = req.body || {};
  const next = {};
  if (body.paymentRequestCharges !== undefined) next.paymentRequestCharges = normalizeRequestCharges(body.paymentRequestCharges);
  const num = (k, min = 0) => {
    if (body[k] === undefined) return;
    const n = Number(body[k]);
    if (!Number.isFinite(n) || n < min) throw ApiError.badRequest(`${k} must be a number ≥ ${min}`);
    next[k] = n;
  };
  ['fuelPricePerLitre', 'budgetTolerancePct', 'approvalThreshold', 'defaultPaymentTermsDays', 'taxRatePct'].forEach((k) => num(k));
  for (const k of ['reportingCurrency', 'fuelPriceCurrency', 'approvalThresholdCurrency']) if (body[k]) next[k] = String(body[k]).toUpperCase().slice(0, 3);
  if (body.workshopAllocation) {
    if (!['NONE', 'DISTANCE'].includes(body.workshopAllocation)) throw ApiError.badRequest('workshopAllocation must be NONE or DISTANCE');
    next.workshopAllocation = body.workshopAllocation;
  }
  if (body.fuelPriceSource) {
    if (!['RECENT', 'SETTING'].includes(body.fuelPriceSource)) throw ApiError.badRequest('fuelPriceSource must be RECENT or SETTING');
    next.fuelPriceSource = body.fuelPriceSource;
  }
  ['historyDays', 'historyMinFrequencyPct'].forEach((k) => num(k));
  if (body.includeContingencies !== undefined) next.includeContingencies = body.includeContingencies === true || body.includeContingencies === 'true';
  // What the customer invoice PDF prints: bank details, the company's TIN and standard terms.
  for (const k of ['invoiceBankName', 'invoiceAccountName', 'invoiceAccountNumber', 'invoiceBankBranch', 'invoiceSwiftCode', 'invoiceTin']) {
    if (body[k] !== undefined) next[k] = String(body[k] || '').trim().slice(0, 120);
  }
  if (body.invoiceTerms !== undefined) next.invoiceTerms = String(body.invoiceTerms || '').trim().slice(0, 1500);
  if (body.invoiceAutoStamp !== undefined) next.invoiceAutoStamp = body.invoiceAutoStamp === true || body.invoiceAutoStamp === 'true';
  if (body.invoiceDesign !== undefined) {
    const design = String(body.invoiceDesign || '').toUpperCase();
    if (!INVOICE_DESIGNS.includes(design)) throw ApiError.badRequest(`invoiceDesign must be one of ${INVOICE_DESIGNS.join(', ')}`);
    next.invoiceDesign = design;
  }
  for (const k of ['invoiceSignatoryName', 'invoiceSignatoryTitle']) if (body[k] !== undefined) next[k] = String(body[k] || '').trim().slice(0, 80);
  // Signature and stamp images are set through their own upload (below); clearing is allowed here.
  for (const k of ['invoiceSignatureUrl', 'invoiceStampUrl']) if (body[k] === null || body[k] === '') next[k] = null;
  if (body.invoicePrefix) next.invoicePrefix = String(body.invoicePrefix).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'INV';
  const current = await getFinanceSettings(companyId);
  const merged = { ...current, ...next };
  await prisma.setting.upsert({ where: { key: settingsKey(companyId) }, update: { value: JSON.stringify(merged) }, create: { key: settingsKey(companyId), value: JSON.stringify(merged) } });
  await audit(req, 'UPDATE_SETTINGS', 'Finance', companyId, next);
  res.json({ success: true, data: merged });
});

/** Trucks, trips and cost centres for the Finance forms. */
export const lookups = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const [vehicles, trips, costCentres] = await Promise.all([
    prisma.vehicle.findMany({ where: { ...companyWhere, deletedAt: null }, select: { id: true, registrationNumber: true }, orderBy: { registrationNumber: 'asc' } }),
    prisma.trip.findMany({ where: { ...companyWhere, deletedAt: null, status: { not: 'CANCELLED' } }, select: { id: true, number: true, vehicleId: true }, orderBy: { createdAt: 'desc' }, take: 300 }),
    prisma.costCentre.findMany({ where: { ...companyWhere, deletedAt: null, isActive: true }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }),
  ]);
  res.json({ success: true, data: { vehicles, trips, costCentres, costGroups: COST_GROUPS } });
});

/* ── Expense categories ───────────────────────────────────────────────────── */

export const listExpenseCategories = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId || null;
  res.json({ success: true, data: { categories: await loadExpenseCategories(companyId), baseCategories: BASE_CATEGORIES, costGroups: COST_GROUPS } });
});

/** Add or change one category for the company (built-ins can be renamed or retired, not deleted). */
export const saveExpenseCategory = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const code = String(req.params.code || '').toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 40);
  if (!code) throw ApiError.badRequest('Category code is required');
  const b = req.body || {};
  const current = (await loadExpenseCategories(companyId)).find((c) => c.code === code);
  const label = String(b.label ?? current?.label ?? '').trim();
  if (!label) throw ApiError.badRequest('Label is required');
  const baseCategory = String(b.baseCategory ?? current?.baseCategory ?? 'OTHER').toUpperCase();
  if (!BASE_CATEGORIES.includes(baseCategory)) throw ApiError.badRequest('Unknown base category');
  const costGroup = String(b.costGroup ?? current?.costGroup ?? 'OTHER').toUpperCase();
  if (!COST_GROUP_KEYS.includes(costGroup)) throw ApiError.badRequest('Unknown cost group');
  const data = {
    label,
    baseCategory,
    costGroup,
    requiresReceipt: b.requiresReceipt ?? current?.requiresReceipt ?? true,
    isActive: b.isActive ?? current?.isActive ?? true,
    sortOrder: Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : (current?.sortOrder ?? 500),
  };
  const row = await prisma.expenseCategoryConfig.upsert({
    where: { companyId_code: { companyId, code } },
    update: data,
    create: { companyId, code, ...data },
  });
  await audit(req, 'UPDATE', 'ExpenseCategoryConfig', row.id, { code, ...data });
  res.json({ success: true, data: row });
});

/**
 * Exchange rates at a glance: every currency the company's money is recorded
 * in (trip expenses, fuel, fines, mileage, revenue, invoices, bills, company
 * expenses, accounts), the rate Finance converts it with, and which ones have
 * no rate to the reporting currency — those amounts are left out of totals
 * until Finance sets a rate.
 */
export const fxStatus = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const companyId = req.actingCompanyId || req.user.companyId || null;
  const settings = await getFinanceSettings(companyId);
  const reporting = String(req.query.currency || settings.reportingCurrency || 'TZS').toUpperCase();
  const sources = [
    ['tripExpense', 'Trip expenses'], ['fuelTransaction', 'Fuel'], ['fine', 'Fines'], ['fleetEarning', 'Driver mileage'],
    ['tripBilling', 'Trip revenue'], ['trip', 'Trip rates'], ['finInvoice', 'Invoices'], ['finSupplierBill', 'Supplier bills'],
    ['finExpense', 'Company expenses'], ['finAccount', 'Cash & bank accounts'],
  ];
  const inUse = new Map();
  await Promise.all(sources.map(async ([model, label]) => {
    const rows = await prisma[model].groupBy({ by: ['currency'], where: companyWhere, _count: { _all: true } }).catch(() => []);
    for (const r of rows) {
      const ccy = String(r.currency || 'TZS').toUpperCase();
      const entry = inUse.get(ccy) || { currency: ccy, records: 0, where: [] };
      entry.records += r._count._all;
      entry.where.push(label);
      inUse.set(ccy, entry);
    }
  }));
  const fx = await companyRatesToTzs(companyId);
  const toTzs = { TZS: 1, ...(fx?.toTzs || {}) };
  const convertible = (ccy) => ccy === reporting || (toTzs[ccy] > 0 && toTzs[reporting] > 0);
  const rates = Object.entries(fx?.toTzs || {}).map(([currency, tzsPerUnit]) => ({
    currency, tzsPerUnit, effectiveFrom: fx.meta?.[currency]?.effectiveFrom || null, groupWide: !!fx.meta?.[currency]?.groupWide,
  })).sort((a, b) => a.currency.localeCompare(b.currency));
  const used = [...inUse.values()].sort((a, b) => b.records - a.records);
  res.json({
    success: true,
    data: {
      reportingCurrency: reporting,
      rates,
      inUse: used.map((u) => ({ ...u, convertible: convertible(u.currency) })),
      missing: used.filter((u) => !convertible(u.currency)).map((u) => u.currency),
      reportingHasRate: reporting === 'TZS' || toTzs[reporting] > 0,
    },
  });
});

/**
 * POST /finance/settings/invoice-image?kind=signature|stamp (multipart "file")
 * The signature and company stamp printed on approved invoices. PNG (with a
 * transparent background, ideally) or JPG.
 */
/** GET /finance/settings/invoice-preview?design=RIBBON — a sample invoice in that design, as a PDF. */
export const previewInvoice = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId || null;
  const design = String(req.query.design || '').toUpperCase();
  const buffer = await invoicePreviewPdf(companyId, INVOICE_DESIGNS.includes(design) ? design : null);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="invoice-sample.pdf"');
  res.send(buffer);
});

export const uploadInvoiceImage = asyncHandler(async (req, res) => {
  const kind = String(req.query.kind || req.body?.kind || '').toLowerCase();
  if (!['signature', 'stamp'].includes(kind)) throw ApiError.badRequest('Upload a signature or a stamp');
  if (!req.file) throw ApiError.badRequest('Choose an image to upload');
  if (!/^image\/(png|jpe?g)$/i.test(req.file.mimetype || '')) throw ApiError.badRequest('Use a PNG or JPG image (PNG with a transparent background looks best)');
  if (req.file.size > 2 * 1024 * 1024) throw ApiError.badRequest('Keep the image under 2 MB');
  const companyId = await writeCompany(req, req.body?.companyId || req.query.companyId);
  const { url } = await storeFile({ mediaType: 'company-logo', buffer: req.file.buffer, originalName: `${kind}-${companyId || 'group'}-${req.file.originalname}`, mimeType: req.file.mimetype });
  const key = kind === 'signature' ? 'invoiceSignatureUrl' : 'invoiceStampUrl';
  const current = await getFinanceSettings(companyId);
  const merged = { ...current, [key]: url };
  await prisma.setting.upsert({ where: { key: settingsKey(companyId) }, update: { value: JSON.stringify(merged) }, create: { key: settingsKey(companyId), value: JSON.stringify(merged) } });
  await audit(req, 'UPDATE', 'FinanceSettings', settingsKey(companyId), { [key]: url });
  res.status(201).json({ success: true, data: merged });
});
