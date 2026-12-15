/*
 * Finance → Customer ledger, Vendor ledger, Bank reconciliation, Financial
 * statements and Business overview. Read-only over the documents Finance
 * already records (invoices, receipts, bills, payments, expenses, fuel, trip
 * costs, payroll and cash movements), except bank reconciliation, which
 * marks cash movements reconciled.
 */
import asyncHandler from '../../utils/asyncHandler.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { buildListWorkbook, sendWorkbook } from '../../utils/exporter.js';
import { converterFor } from '../../services/finance/ledger.service.js';
import { rangeFromQuery } from '../../services/finance/money.js';
import { audit, financeScope, loadOwned } from '../../services/finance/guards.js';
import {
  customerLedger, customerLedgerSummary, vendorLedger, vendorLedgerSummary,
} from '../../services/finance/ledgers.service.js';
import {
  balanceSheet, cashFlow, loadBooks, loadPostedBooks, overview as overviewOf, profitAndLoss, trialBalance,
} from '../../services/finance/statements.service.js';
import { renderLedgerPdf, renderStatementPdf } from '../../services/finance/statementPdf.service.js';
import { loadBrand } from '../../utils/companyBrand.js';
import { quotationPipeline } from '../../services/finance/customerQuotes.service.js';
import {
  endOfDay, finishReconciliation, loadWorksheet, reconciliationDetail, undoLastReconciliation,
} from '../../services/finance/bankRec.service.js';

const col = (header, key, width = 16) => ({ header, key, width });
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const wantsXlsx = (req) => String(req.query.format || '') === 'xlsx';

async function exportRows(req, res, { title, subtitle, columns, rows, filename }) {
  const wb = await buildListWorkbook({ title, subtitle, columns, rows, companyName: 'FleetOps Finance' });
  await audit(req, 'EXPORT', 'Finance', null, { report: filename });
  return sendWorkbook(res, wb, filename);
}

const sideOf = (req) => {
  const s = String(req.params.side || '');
  if (!['customers', 'vendors'].includes(s)) throw ApiError.notFound('Unknown ledger');
  return s;
};

/* ── Ledgers ───────────────────────────────────────────────────────────── */

/** GET /ledgers/:side — every customer (or vendor) with its balance for the period. */
export const ledgerSummary = asyncHandler(async (req, res) => {
  const side = sideOf(req);
  const companyWhere = await financeScope(req);
  const { from, to } = rangeFromQuery(req.query);
  const rows = side === 'customers' ? await customerLedgerSummary(companyWhere, { from, to }) : await vendorLedgerSummary(companyWhere, { from, to });
  if (wantsXlsx(req)) {
    const moved = side === 'customers' ? [col('Invoiced', 'invoiced'), col('Received', 'received')] : [col('Billed', 'billed'), col('Paid', 'paid')];
    return exportRows(req, res, {
      title: side === 'customers' ? 'Customer balances' : 'Vendor balances',
      subtitle: `${day(from)} to ${day(to)}`,
      columns: [col(side === 'customers' ? 'Customer' : 'Vendor', 'name', 32), col('Currency', 'currency', 10), col('Opening', 'opening'), ...moved, col('Closing', 'closing'), col('Overdue', 'overdue')],
      rows,
      filename: `${side === 'customers' ? 'customer' : 'vendor'}-balances-${day(to)}.xlsx`,
    });
  }
  res.json({ success: true, data: { from, to, rows } });
});

/** GET /ledgers/:side/:key — one party's ledger, one block per currency. */
export const ledgerDetail = asyncHandler(async (req, res) => {
  const side = sideOf(req);
  const companyWhere = await financeScope(req);
  const { from, to } = rangeFromQuery(req.query);
  const key = decodeURIComponent(String(req.params.key || ''));
  const books = side === 'customers' ? await customerLedger(companyWhere, key, { from, to }) : await vendorLedger(companyWhere, key, { from, to });
  if (!books.length) throw ApiError.notFound(side === 'customers' ? 'No posted invoices for this customer' : 'No approved bills for this vendor');
  if (wantsXlsx(req)) {
    const rows = books.flatMap((b) => [
      { date: day(from), type: 'Balance brought forward', number: '', memo: '', debit: null, credit: null, balance: b.opening, currency: b.currency },
      ...b.lines.map((l) => ({ ...l, date: day(l.date), type: l.type.replace(/_/g, ' ').toLowerCase(), currency: b.currency })),
      { date: day(to), type: 'Balance carried down', number: '', memo: '', debit: b.debit, credit: b.credit, balance: b.closing, currency: b.currency },
    ]);
    return exportRows(req, res, {
      title: `${books[0].name} · ${side === 'customers' ? 'customer' : 'vendor'} ledger`,
      subtitle: `${day(from)} to ${day(to)}`,
      columns: [col('Date', 'date', 12), col('Type', 'type', 20), col('Number', 'number', 18), col('Details', 'memo', 40), col('Debit', 'debit'), col('Credit', 'credit'), col('Balance', 'balance'), col('Currency', 'currency', 10)],
      rows,
      filename: `${side === 'customers' ? 'customer' : 'vendor'}-ledger-${day(to)}.xlsx`,
    });
  }
  if (String(req.query.format || '') === 'pdf') {
    const { company, brand } = await loadBrand(req.actingCompanyId || req.user.companyId || null).catch(() => ({ company: null, brand: {} }));
    const buffer = await renderLedgerPdf({ side, books, from, to, companyName: company?.name, primary: brand?.primary });
    await audit(req, 'EXPORT', 'Finance', null, { report: `${side}-ledger`, party: books[0].name, format: 'pdf' });
    const slug = String(books[0].name || 'ledger').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ledger';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}-${side === 'customers' ? 'customer' : 'vendor'}-ledger-${day(to)}.pdf"`);
    return res.send(buffer);
  }
  res.json({ success: true, data: { from, to, side, books } });
});

/* ── Financial statements and overview ─────────────────────────────────── */

async function books(req, to, source = 'documents') {
  const companyWhere = await financeScope(req);
  const companyId = req.actingCompanyId || req.user.companyId || null;
  const { convert, currency } = await converterFor(companyId, req.query.currency);
  const b = await (source === 'gl' ? loadPostedBooks : loadBooks)(companyWhere, { to, convert });
  return { ...b, convert, currency, companyWhere, companyId };
}

const STATEMENTS = ['profit-and-loss', 'balance-sheet', 'cash-flow', 'trial-balance'];
const MAX_MONTHS = 24;

/** The calendar months a period touches (the last 24 at most), each clipped to the period. */
export function monthsIn(from, to) {
  const out = [];
  let y = from.getUTCFullYear();
  let m = from.getUTCMonth();
  while (Date.UTC(y, m, 1) <= to.getTime()) {
    const start = new Date(Math.max(Date.UTC(y, m, 1), from.getTime()));
    const end = new Date(Math.min(Date.UTC(y, m + 1, 1) - 1, to.getTime()));
    out.push({ month: `${y}-${String(m + 1).padStart(2, '0')}`, from: start, to: end });
    m += 1; if (m > 11) { m = 0; y += 1; }
  }
  return out.slice(-MAX_MONTHS);
}

/** Which part of the cash flow statement a movement belongs to. */
export function cashActivity(label) {
  if (label === 'Fixed assets bought or sold') return 'INVESTING';
  if (label === 'Loans and interest' || label === 'Capital from or to owners') return 'FINANCING';
  return 'OPERATING';
}

/** Cash in and out grouped into operating, investing and financing activities (pure). */
export function cashActivities(cf) {
  return ['OPERATING', 'INVESTING', 'FINANCING'].map((key) => {
    const inflows = cf.inflows.filter((r) => cashActivity(r.label) === key);
    const outflows = cf.outflows.filter((r) => cashActivity(r.label) === key);
    const sum = (rows) => rows.reduce((t, r) => t + Number(r.amount || 0), 0);
    return { key, inflows, outflows, totalIn: Math.round(sum(inflows) * 100) / 100, totalOut: Math.round(sum(outflows) * 100) / 100, net: Math.round((sum(inflows) - sum(outflows)) * 100) / 100 };
  });
}

/** The statement's data, with what the redesigned page compares against. */
function buildStatement(kind, b, { from, to }) {
  const span = to - from;
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - span);
  if (kind === 'profit-and-loss') {
    const trend = monthsIn(from, to).map((m) => {
      const p = profitAndLoss(b.lines, b.names, m);
      return { month: m.month, revenue: p.totals.revenue, costs: Math.round((p.totals.direct + p.totals.overheads) * 100) / 100, netProfit: p.totals.netProfit };
    });
    return { ...profitAndLoss(b.lines, b.names, { from, to }), previous: profitAndLoss(b.lines, b.names, { from: prevFrom, to: prevTo }), trend };
  }
  if (kind === 'balance-sheet') {
    const before = balanceSheet(b.lines, b.names, { to: prevTo });
    return { ...balanceSheet(b.lines, b.names, { to }), previous: { to: prevTo, assets: before.assets.total, liabilities: before.liabilities.total, equity: before.equity.total } };
  }
  if (kind === 'cash-flow') {
    const cf = cashFlow(b.lines, { from, to });
    const before = cashFlow(b.lines, { from: prevFrom, to: prevTo });
    const trend = monthsIn(from, to).map((m) => {
      const c = cashFlow(b.lines, m);
      return { month: m.month, in: c.totalIn, out: c.totalOut, closing: c.closing };
    });
    return { ...cf, activities: cashActivities(cf), previous: { opening: before.opening, totalIn: before.totalIn, totalOut: before.totalOut, closing: before.closing }, trend };
  }
  return trialBalance(b.lines, b.names, { to });
}

/** GET /statements/:kind — profit and loss, balance sheet, cash flow or trial balance. */
export const statement = asyncHandler(async (req, res) => {
  const kind = String(req.params.kind || '');
  if (!STATEMENTS.includes(kind)) throw ApiError.notFound('Unknown statement');
  const { from, to } = rangeFromQuery(req.query);
  const source = req.query.source === 'gl' ? 'gl' : 'documents';
  const b = await books(req, to, source);
  const data = buildStatement(kind, b, { from, to });
  const sourceLabel = source === 'gl' ? 'Posted G/L entries' : 'Source documents';
  const fileName = `${kind}${source === 'gl' ? '-posted-gl' : ''}-${day(to)}`;
  if (String(req.query.format || '') === 'pdf') {
    const { company, brand } = await loadBrand(req.actingCompanyId || req.user.companyId || null).catch(() => ({ company: null, brand: {} }));
    const buffer = await renderStatementPdf({ kind, data, currency: b.currency, from, to, companyName: company?.name, primary: brand?.primary, sourceLabel });
    await audit(req, 'EXPORT', 'Finance', null, { report: kind, source, format: 'pdf' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}.pdf"`);
    res.setHeader('Content-Length', buffer.length);
    return res.end(buffer);
  }
  const meta = { source, documentCount: b.documentCount, currency: b.currency, unconverted: b.unconverted, skippedDocuments: b.skippedDocuments };
  if (wantsXlsx(req)) {
    const rows = statementRows(kind, data);
    return exportRows(req, res, {
      title: { 'profit-and-loss': 'Profit and loss', 'balance-sheet': 'Balance sheet', 'cash-flow': 'Cash flow', 'trial-balance': 'Trial balance' }[kind],
      subtitle: `${kind === 'balance-sheet' || kind === 'trial-balance' ? `As at ${day(to)}` : `${day(from)} to ${day(to)}`} · ${b.currency} · ${sourceLabel}`,
      columns: kind === 'trial-balance'
        ? [col('Account', 'label', 40), col('Type', 'type', 12), col('Debit', 'debit'), col('Credit', 'credit')]
        : [col('Section', 'section', 26), col('Line', 'label', 40), col('Amount', 'amount')],
      rows,
      filename: `${fileName}.xlsx`,
    });
  }
  res.json({ success: true, data: { kind, ...meta, ...data } });
});

/** Rows for a statement's Excel sheet (pure). */
export function statementRows(kind, d) {
  const lines = (section, items) => items.map((i) => ({ section, label: i.label, amount: i.amount }));
  const total = (label, amount) => ({ section: '', label, amount });
  if (kind === 'profit-and-loss') {
    return [
      ...lines('Revenue', d.revenue), total('Total revenue', d.totals.revenue),
      ...lines('Direct trip costs', d.direct), total('Total direct costs', d.totals.direct),
      total('Gross profit', d.totals.grossProfit),
      ...lines('Overheads', d.overheads), total('Total overheads', d.totals.overheads),
      ...lines('Other income', d.otherIncome), total('Net profit', d.totals.netProfit),
    ];
  }
  if (kind === 'balance-sheet') {
    const sec = (name, s) => [...s.groups.flatMap((g) => lines(`${name} · ${g.group}`, g.items)), total(`Total ${name.toLowerCase()}`, s.total)];
    return [...sec('Assets', d.assets), ...sec('Liabilities', d.liabilities), ...sec('Equity', d.equity), total('Liabilities and equity', d.liabilitiesAndEquity)];
  }
  if (kind === 'cash-flow') {
    return [
      total('Cash at the start', d.opening),
      ...lines('Money in', d.inflows), total('Total money in', d.totalIn),
      ...lines('Money out', d.outflows.map((o) => ({ ...o, amount: -o.amount }))), total('Total money out', -d.totalOut),
      total('Net change in cash', d.net), total('Cash at the end', d.closing),
    ];
  }
  return [...d.rows, { label: 'Total', type: '', debit: d.debit, credit: d.credit }];
}

/** GET /overview — the whole business: profit, cash, working capital and trends. */
export const businessOverview = asyncHandler(async (req, res) => {
  const { from, to } = rangeFromQuery(req.query);
  const b = await books(req, to);
  const data = overviewOf(b.lines, b.names, { from, to, docs: b.docs, convert: b.convert });
  const quotes = await prisma.finCustomerQuote.findMany({ where: { ...b.companyWhere, createdAt: { gte: from, lte: to } }, select: { status: true, currency: true, total: true, createdAt: true, validUntil: true } });
  const result = { ...data, quotationPipeline: quotationPipeline(quotes, b.convert), currency: b.currency, unconverted: b.unconverted, skippedDocuments: b.skippedDocuments };
  if (req.query.format === 'pdf') {
    const { company, brand } = await loadBrand(b.companyId).catch(() => ({ company: null, brand: {} }));
    const buffer = await renderStatementPdf({ kind: 'business-overview', data: result, currency: b.currency, from, to, companyName: company?.name, primary: brand?.primary });
    await audit(req, 'EXPORT', 'Finance', null, { report: 'business-overview', format: 'pdf' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="business-overview-${day(to)}.pdf"`);
    return res.end(buffer);
  }
  res.json({ success: true, data: result });
});

/* ── Bank reconciliation ───────────────────────────────────────────────── */

/** GET /bank-rec/:accountId?statementDate= — the worksheet. */
export const bankRecSheet = asyncHandler(async (req, res) => {
  const account = await loadOwned(req, 'finAccount', req.params.accountId);
  const at = endOfDay(req.query.statementDate || new Date().toISOString().slice(0, 10));
  const sheet = await loadWorksheet(account, at);
  res.json({ success: true, data: { account: { id: account.id, name: account.name, kind: account.kind, bankName: account.bankName, accountNumber: account.accountNumber, currency: account.currency }, statementDate: at, ...sheet } });
});

/** POST /bank-rec/:accountId — finish with { statementDate, statementBalance, ids }. */
export const bankRecFinish = asyncHandler(async (req, res) => {
  const account = await loadOwned(req, 'finAccount', req.params.accountId);
  const entry = await finishReconciliation(account, { ...(req.body || {}), userId: req.user.id });
  await audit(req, 'BANK_RECONCILE', 'FinAccount', account.id, { statementDate: entry.statementDate, statementBalance: entry.statementBalance, count: entry.count });
  res.status(201).json({ success: true, data: entry });
});

/** POST /bank-rec/:accountId/undo — undo the latest reconciliation. */
export const bankRecUndo = asyncHandler(async (req, res) => {
  const account = await loadOwned(req, 'finAccount', req.params.accountId);
  const entry = await undoLastReconciliation(account);
  await audit(req, 'BANK_RECONCILE_UNDO', 'FinAccount', account.id, { statementDate: entry.statementDate, count: entry.count });
  res.json({ success: true, data: entry });
});

/** GET /bank-rec/:accountId/history/:recId — one finished reconciliation. */
export const bankRecDetail = asyncHandler(async (req, res) => {
  const account = await loadOwned(req, 'finAccount', req.params.accountId);
  res.json({ success: true, data: await reconciliationDetail(account, String(req.params.recId)) });
});
