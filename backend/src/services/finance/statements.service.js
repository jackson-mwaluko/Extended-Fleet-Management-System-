/*
 * Financial statements from the same double-entry journal the accounting
 * export uses (journal.service.js): profit and loss, balance sheet, cash
 * flow, trial balance, and a business overview.
 *
 * Every journal line is converted into the reporting currency at Finance's
 * rate on the line's own date. Both sides of a document share a date and a
 * currency, so each document stays balanced after conversion and the
 * balance sheet balances. Documents in a currency with no rate are left out
 * and listed, never guessed.
 *
 * Bank, cash and mobile money opening balances enter as an opening entry
 * (debit the account, credit "Opening balances" in equity) on the
 * account's opening date.
 */
import prisma from '../../config/prisma.js';
import { COST_GROUPS } from './constants.js';
import { D, round2 } from './money.js';
import { MANUAL_ACCOUNTS, POSTING_KEYS, buildJournal, loadJournalDocs } from './journal.service.js';
import { customAccountDetails, customAccountKey } from './glAccounts.service.js';
import { invoiceCancellationDate } from './invoicePosting.js';
import { paymentsAsOf } from './ledgers.service.js';
const MANUAL = new Map(MANUAL_ACCOUNTS.map((a) => [a.key, a]));

export const OPENING_KEY = 'OPENING_BALANCES';
const LABEL = Object.fromEntries(POSTING_KEYS);
LABEL[OPENING_KEY] = 'Opening balances';
LABEL.SUSPENSE = 'Unallocated cash entries (suspense)';

// Trip-running costs above gross profit; the rest are overheads.
const DIRECT = new Set(['FUEL', 'DRIVER', 'BORDER', 'LOADING', 'WORKSHOP', 'DEPOT_LOSS']);
const PAYROLL_COST = new Set(['PAYROLL_EXPENSE', 'PAYROLL_EMPLOYER']);
const PAYROLL_LIABILITY = new Set(['PAYE_PAYABLE', 'NSSF_PAYABLE', 'SDL_PAYABLE', 'WCF_PAYABLE', 'HESLB_PAYABLE', 'HEALTH_PAYABLE', 'NET_PAY_PAYABLE']);

/**
 * Where a posting key sits: { type, group, label }. type is ASSET,
 * LIABILITY, EQUITY, INCOME or EXPENSE.
 */
export function classify(key, account = null) {
  const k = String(key);
  if (k.startsWith('CASH:')) return { type: 'ASSET', group: 'Cash and bank', label: account || 'Cash account' };
  if (k.startsWith('CUSTOM:') && account) return customAccountDetails(account);
  if (k === 'AR') return { type: 'ASSET', group: 'Trade receivables', label: 'Trade receivables (customers)' };
  if (MANUAL.has(k)) { const a = MANUAL.get(k); return { type: a.type, group: a.group, label: a.label, ...(a.overhead ? { overhead: true } : {}) }; }
  if (k === 'FUEL_INVENTORY') return { type: 'ASSET', group: 'Inventory', label: 'Fuel stock (depots)' };
  if (k === 'STAFF_RECEIVABLE') return { type: 'ASSET', group: 'Other receivables', label: LABEL[k] };
  if (k === 'SUSPENSE') return { type: 'ASSET', group: 'Other receivables', label: LABEL[k] };
  if (k === 'AP' || k === 'FUEL_PAYABLE') return { type: 'LIABILITY', group: 'Trade payables', label: LABEL[k] };
  if (k === 'FLEET_PAYABLE') return { type: 'LIABILITY', group: 'Other payables', label: LABEL[k] };
  if (k === 'TAX_OUTPUT') return { type: 'LIABILITY', group: 'Tax payable', label: LABEL[k] };
  if (PAYROLL_LIABILITY.has(k)) return { type: 'LIABILITY', group: 'Payroll payables', label: LABEL[k] };
  if (k === OPENING_KEY) return { type: 'EQUITY', group: 'Equity', label: LABEL[k] };
  if (k === 'REVENUE') return { type: 'INCOME', group: 'Revenue', label: 'Transport revenue' };
  if (k === 'STAFF_RECOVERIES') return { type: 'INCOME', group: 'Other income', label: LABEL[k] };
  if (PAYROLL_COST.has(k)) return { type: 'EXPENSE', group: 'Salaries and wages', label: LABEL[k], overhead: true };
  if (k.startsWith('COST:')) {
    const g = k.slice(5);
    const label = g === 'DEPOT_LOSS' ? 'Fuel depot shrinkage' : COST_GROUPS[g] || g;
    return DIRECT.has(g) ? { type: 'EXPENSE', group: 'Direct trip costs', label } : { type: 'EXPENSE', group: 'Overheads', label, overhead: true };
  }
  if (/PAYABLE$/.test(k)) return { type: 'LIABILITY', group: 'Other payables', label: LABEL[k] || k };
  if (/RECEIVABLE$/.test(k)) return { type: 'ASSET', group: 'Other receivables', label: LABEL[k] || k };
  return { type: 'EXPENSE', group: 'Overheads', label: LABEL[k] || k, overhead: true };
}

/** Opening entries for cash accounts with an opening balance (pure). */
export function openingEntries(accounts) {
  return accounts.filter((a) => Number(a.openingBalance)).map((a) => {
    const amt = Math.abs(Number(a.openingBalance));
    const up = Number(a.openingBalance) > 0;
    return [
      { doc: `OPENING:${a.id}`, date: a.openingDate || a.createdAt, memo: `Opening balance · ${a.name}`, currency: a.currency, key: `CASH:${a.id}`, debit: up ? amt : 0, credit: up ? 0 : amt },
      { doc: `OPENING:${a.id}`, date: a.openingDate || a.createdAt, memo: `Opening balance · ${a.name}`, currency: a.currency, key: OPENING_KEY, debit: up ? 0 : amt, credit: up ? amt : 0 },
    ];
  }).flat();
}

/**
 * Lines in the reporting currency (pure): each gets `value` = debit − credit
 * converted at its date. A document with any line that cannot convert is
 * left out whole, so what stays is balanced.
 */
export function convertLines(lines, convert) {
  const bad = new Set();
  const unconverted = {};
  const out = [];
  const documents = new Map();
  for (const l of lines) {
    const dr = convert(l.debit, l.currency, l.date);
    const cr = convert(l.credit, l.currency, l.date);
    if (dr == null || cr == null) { bad.add(l.doc); continue; }
    const row = { ...l, dr, cr, value: 0 };
    out.push(row);
    const key = `${l.doc}|${l.currency}`;
    if (!documents.has(key)) documents.set(key, []);
    documents.get(key).push(row);
  }
  // Round the running totals on each side, so splitting an amount across
  // several accounts does not create extra cents in the report currency.
  for (const rows of documents.values()) {
    let debit = D(0);
    let credit = D(0);
    for (const row of rows.sort((a, b) => a.key.localeCompare(b.key) || a.debit - b.debit || a.credit - b.credit)) {
      const nextDebit = debit.plus(D(row.dr).toDecimalPlaces(10));
      const nextCredit = credit.plus(D(row.cr).toDecimalPlaces(10));
      row.dr = round2(nextDebit.toDecimalPlaces(2).minus(debit.toDecimalPlaces(2)));
      row.cr = round2(nextCredit.toDecimalPlaces(2).minus(credit.toDecimalPlaces(2)));
      row.value = round2(D(row.dr).minus(row.cr));
      debit = nextDebit;
      credit = nextCredit;
    }
  }
  for (const l of lines) {
    if (!bad.has(l.doc)) continue;
    unconverted[l.currency] = round2(D(unconverted[l.currency] || 0).plus(D(l.debit)));
  }
  return { lines: out.filter((l) => !bad.has(l.doc)), unconverted, skippedDocuments: bad.size };
}

/** Everything posted up to `to`, in the reporting currency. */
export async function loadBooks(companyWhere, { to, convert }) {
  const [docs, accounts, custom] = await Promise.all([
    loadJournalDocs(companyWhere, new Date(0), to),
    prisma.finAccount.findMany({ where: companyWhere, select: { id: true, name: true, kind: true, currency: true, openingBalance: true, openingDate: true, createdAt: true } }),
    prisma.finGlAccount.findMany({ where: companyWhere, select: { id: true, name: true, type: true } }),
  ]);
  const raw = [...openingEntries(accounts.filter((a) => new Date(a.openingDate || a.createdAt) <= to)), ...buildJournal(docs, { to })];
  const conv = convertLines(raw, convert);
  const names = new Map(accounts.map((a) => [`CASH:${a.id}`, a.name]));
  for (const account of custom) names.set(customAccountKey(account.id), account);
  return { ...conv, docs, accounts, names };
}

/** Statements based on immutable entries from completed G/L registers. */
export async function loadPostedBooks(companyWhere, { to, convert }) {
  const [documents, custom] = await Promise.all([
    prisma.finGlDocument.findMany({
      where: { ...companyWhere, postedOn: { lte: to } },
      select: { id: true, postedOn: true, currency: true, lines: { select: { accountKey: true, account: true, debit: true, credit: true } } },
      orderBy: [{ postedOn: 'asc' }, { id: 'asc' }],
    }),
    prisma.finGlAccount.findMany({ where: companyWhere, select: { id: true, name: true, type: true } }),
  ]);
  const names = new Map(custom.map((account) => [customAccountKey(account.id), account]));
  const raw = documents.flatMap((doc) => doc.lines.map((line) => {
    if (line.accountKey.startsWith('CASH:')) names.set(line.accountKey, line.account);
    return { doc: doc.id, date: doc.postedOn, currency: doc.currency, key: line.accountKey, debit: Number(line.debit), credit: Number(line.credit) };
  }));
  return { ...convertLines(raw, convert), names, documentCount: documents.length };
}

const inRange = (l, from, to) => (!from || new Date(l.date) >= new Date(from)) && (!to || new Date(l.date) <= new Date(to));

/** Balance per posting key (pure): debit-positive. */
export function balances(lines, { from = null, to = null } = {}) {
  const m = new Map();
  for (const l of lines) {
    if (!inRange(l, from, to)) continue;
    const b = m.get(l.key) || { key: l.key, dr: D(0), cr: D(0) };
    b.dr = b.dr.plus(D(l.dr)); b.cr = b.cr.plus(D(l.cr));
    m.set(l.key, b);
  }
  return [...m.values()].map((b) => ({ key: b.key, dr: round2(b.dr), cr: round2(b.cr), net: round2(b.dr.minus(b.cr)) }));
}

/** Trial balance (pure): every key with its debit or credit balance. */
export function trialBalance(lines, names, { to = null } = {}) {
  const rows = balances(lines, { to }).filter((b) => Math.abs(b.net) >= 0.005).map((b) => {
    const c = classify(b.key, names.get(b.key));
    return { key: b.key, label: c.label, type: c.type, group: c.group, debit: b.net > 0 ? b.net : 0, credit: b.net < 0 ? -b.net : 0 };
  });
  const order = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'];
  rows.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
  const debit = round2(rows.reduce((s, r) => s.plus(D(r.debit)), D(0)));
  const credit = round2(rows.reduce((s, r) => s.plus(D(r.credit)), D(0)));
  return { rows, debit, credit, balanced: Math.abs(debit - credit) < 0.01 };
}

const sumOf = (items) => round2(items.reduce((s, i) => s.plus(D(i.amount)), D(0)));
const groupRows = (rows) => {
  const m = new Map();
  for (const r of rows) m.set(r.label, round2(D(m.get(r.label) || 0).plus(D(r.amount))));
  return [...m.entries()].map(([label, amount]) => ({ label, amount })).filter((r) => Math.abs(r.amount) >= 0.005).sort((a, b) => b.amount - a.amount);
};

/** Profit and loss for a window (pure). */
export function profitAndLoss(lines, names, { from, to }) {
  const rows = balances(lines, { from, to }).map((b) => ({ ...b, c: classify(b.key, names.get(b.key)) }));
  const income = rows.filter((r) => r.c.type === 'INCOME');
  const expense = rows.filter((r) => r.c.type === 'EXPENSE');
  const revenue = groupRows(income.filter((r) => r.c.group === 'Revenue').map((r) => ({ label: r.c.label, amount: -r.net })));
  const otherIncome = groupRows(income.filter((r) => r.c.group !== 'Revenue').map((r) => ({ label: r.c.label, amount: -r.net })));
  const direct = groupRows(expense.filter((r) => r.c.group === 'Direct trip costs').map((r) => ({ label: r.c.label, amount: r.net })));
  const overheads = groupRows(expense.filter((r) => r.c.group !== 'Direct trip costs').map((r) => ({ label: r.c.label, amount: r.net })));
  const totalRevenue = sumOf(revenue);
  const totalDirect = sumOf(direct);
  const grossProfit = round2(D(totalRevenue).minus(D(totalDirect)));
  const totalOverheads = sumOf(overheads);
  const totalOther = sumOf(otherIncome);
  const netProfit = round2(D(grossProfit).minus(D(totalOverheads)).plus(D(totalOther)));
  const pct = (n) => (totalRevenue ? round2((n / totalRevenue) * 100) : null);
  return {
    from, to, revenue, direct, overheads, otherIncome,
    totals: { revenue: totalRevenue, direct: totalDirect, grossProfit, overheads: totalOverheads, otherIncome: totalOther, netProfit },
    margins: { gross: pct(grossProfit), net: pct(netProfit) },
  };
}

/** Balance sheet at a date (pure). Equity carries the profit to date. */
export function balanceSheet(lines, names, { to }) {
  const rows = balances(lines, { to }).map((b) => ({ ...b, c: classify(b.key, names.get(b.key)) }));
  const section = (type, signFn) => {
    const groups = new Map();
    for (const r of rows.filter((x) => x.c.type === type)) {
      const amount = signFn(r.net);
      if (Math.abs(amount) < 0.005) continue;
      const g = groups.get(r.c.group) || { group: r.c.group, items: [], total: 0 };
      g.items.push({ key: r.key, label: r.c.label, amount });
      g.total = round2(D(g.total).plus(D(amount)));
      groups.set(r.c.group, g);
    }
    const list = [...groups.values()];
    for (const g of list) g.items.sort((a, b) => b.amount - a.amount);
    return { groups: list, total: round2(list.reduce((s, g) => s.plus(D(g.total)), D(0))) };
  };
  const assets = section('ASSET', (n) => n);
  const liabilities = section('LIABILITY', (n) => -n);
  const equity = section('EQUITY', (n) => -n);
  // Profit to date: income less expenses ever posted up to the date.
  const earnings = round2(-rows.filter((r) => ['INCOME', 'EXPENSE'].includes(r.c.type)).reduce((s, r) => s.plus(D(r.net)), D(0)));
  equity.groups.push({ group: 'Retained earnings', items: [{ key: 'RETAINED', label: 'Profit to date', amount: earnings }], total: earnings });
  equity.total = round2(D(equity.total).plus(D(earnings)));
  const liabilitiesAndEquity = round2(D(liabilities.total).plus(D(equity.total)));
  return { to, assets, liabilities, equity, liabilitiesAndEquity, balanced: Math.abs(assets.total - liabilitiesAndEquity) < 0.01 };
}

// Cash flow lines by the other side of the document.
function flowSource(key) {
  const k = String(key);
  if (k === 'AR') return 'Received from customers';
  if (k === 'AP' || k === 'FUEL_PAYABLE') return 'Paid to suppliers';
  if (k === 'FLEET_PAYABLE') return 'Driver and trip claims paid';
  if (PAYROLL_LIABILITY.has(k) || PAYROLL_COST.has(k)) return 'Salaries and statutory payments';
  if (k.startsWith('COST:')) return 'Operating expenses paid';
  if (k === 'SUSPENSE') return 'Other receipts and payments';
  if (k === 'TAX_OUTPUT' || k === 'INCOME_TAX_PAYABLE' || k === 'INCOME_TAX_EXPENSE') return 'Tax paid';
  if (k === 'FIXED_ASSETS') return 'Fixed assets bought or sold';
  if (k === 'LOANS_PAYABLE' || k === 'FINANCE_COSTS') return 'Loans and interest';
  if (k === 'INTERCOMPANY') return 'Intercompany funding';
  if (k === 'SHARE_CAPITAL' || k === 'RETAINED_EARNINGS') return 'Capital from or to owners';
  return 'Other receipts and payments';
}

/**
 * Cash flow for a window (pure), direct method: money into and out of the
 * company's cash and bank accounts by what it was for. Transfers between
 * its own accounts cancel out and are left out.
 */
export function cashFlow(lines, { from, to }) {
  const cash = (l) => String(l.key).startsWith('CASH:');
  const opening = round2(lines.filter((l) => cash(l) && new Date(l.date) < new Date(from)).reduce((s, l) => s.plus(D(l.value)), D(0)));
  const byDoc = new Map();
  for (const l of lines) {
    if (!inRange(l, from, to)) continue;
    if (!byDoc.has(l.doc)) byDoc.set(l.doc, []);
    byDoc.get(l.doc).push(l);
  }
  const inflow = new Map();
  const outflow = new Map();
  let openingInPeriod = D(0);
  for (const legs of byDoc.values()) {
    const cashLegs = legs.filter(cash);
    if (!cashLegs.length) continue;
    const other = legs.filter((l) => !cash(l));
    const net = cashLegs.reduce((s, l) => s.plus(D(l.value)), D(0));
    if (!other.length || net.abs().lt(0.005)) continue; // a transfer between own accounts
    if (other.some((l) => l.key === OPENING_KEY)) { openingInPeriod = openingInPeriod.plus(net); continue; }
    const label = flowSource(other.sort((a, b) => Math.abs(b.value) - Math.abs(a.value))[0].key);
    const m = net.gt(0) ? inflow : outflow;
    m.set(label, D(m.get(label) || 0).plus(net.abs()));
  }
  const list = (m) => [...m.entries()].map(([label, amount]) => ({ label, amount: round2(amount) })).sort((a, b) => b.amount - a.amount);
  const totalIn = round2([...inflow.values()].reduce((s, v) => s.plus(v), D(0)));
  const totalOut = round2([...outflow.values()].reduce((s, v) => s.plus(v), D(0)));
  const openingCash = round2(D(opening).plus(openingInPeriod));
  const closing = round2(lines.filter((l) => cash(l) && new Date(l.date) <= new Date(to)).reduce((s, l) => s.plus(D(l.value)), D(0)));
  return { from, to, opening: openingCash, inflows: list(inflow), outflows: list(outflow), totalIn, totalOut, net: round2(D(totalIn).minus(D(totalOut))), closing };
}

/* ── Business overview ─────────────────────────────────────────────────── */

const monthStart = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const addMonths = (d, n) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
const ym = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/** The whole business at a glance (pure, from converted lines). */
export function overview(lines, names, { from, to, now = new Date(), docs = null, convert = null }) {
  const span = Math.max(1, new Date(to) - new Date(from));
  const prevTo = new Date(new Date(from).getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - span);
  const pl = profitAndLoss(lines, names, { from, to });
  const prev = profitAndLoss(lines, names, { from: prevFrom, to: prevTo });
  const bs = balanceSheet(lines, names, { to });
  const flow = cashFlow(lines, { from, to });
  const bal = new Map(balances(lines, { to }).map((b) => [b.key, b.net]));
  const sumKeys = (test) => round2([...bal.entries()].filter(([k]) => test(k)).reduce((s, [, v]) => s.plus(D(v)), D(0)));
  const cash = sumKeys((k) => k.startsWith('CASH:'));
  const receivables = sumKeys((k) => k === 'AR');
  const payables = round2(-sumKeys((k) => classify(k, names.get(k)).type === 'LIABILITY'));
  // Fixed assets are not current: leave them out of the liquidity figures.
  const currentAssets = round2(bs.assets.groups.filter((g) => g.group !== 'Fixed assets').reduce((s, g) => s.plus(D(g.total)), D(0)));
  const currentLiabilities = bs.liabilities.total;

  // Twelve months to `to`, for the trends.
  const end = monthStart(new Date(to));
  const months = Array.from({ length: 12 }, (_, i) => addMonths(end, i - 11));
  const trend = months.map((m) => {
    const mEnd = new Date(addMonths(m, 1).getTime() - 1);
    const p = profitAndLoss(lines, names, { from: m, to: mEnd });
    const f = cashFlow(lines, { from: m, to: mEnd });
    return { month: ym(m), revenue: p.totals.revenue, costs: round2(D(p.totals.direct).plus(D(p.totals.overheads))), netProfit: p.totals.netProfit, cashIn: f.totalIn, cashOut: f.totalOut, cash: f.closing };
  });

  // Collection and payment days over the last 90 days.
  const d90 = new Date(new Date(to).getTime() - 90 * 864e5);
  const last90 = profitAndLoss(lines, names, { from: d90, to });
  const spend90 = round2(D(last90.totals.direct).plus(D(last90.totals.overheads)));
  const dso = last90.totals.revenue > 0 ? Math.round((receivables / last90.totals.revenue) * 90) : null;
  const dpo = spend90 > 0 ? Math.round((payables / spend90) * 90) : null;
  // Months of cash left at the last three months' average net outflow.
  const last3 = trend.slice(-3);
  const burn = round2(last3.reduce((s, m) => s.plus(D(m.cashOut)).minus(D(m.cashIn)), D(0)) / Math.max(1, last3.length));
  const runwayMonths = burn > 0 ? round2(cash / burn) : null;

  // Top customers and suppliers in the period, from the documents.
  const top = (rows, nameOf, amountOf, ccyOf, dateOf) => {
    const m = new Map();
    for (const r of rows) {
      const d = new Date(dateOf(r));
      if (d < new Date(from) || d > new Date(to)) continue;
      const v = convert ? convert(amountOf(r), ccyOf(r), dateOf(r)) : Number(amountOf(r));
      if (v == null) continue;
      const n = String(nameOf(r) || '—').trim();
      m.set(n, D(m.get(n) || 0).plus(D(v)));
    }
    const total = [...m.values()].reduce((s, v) => s.plus(v), D(0));
    return [...m.entries()].map(([name, v]) => ({ name, amount: round2(v), share: total.gt(0) ? round2(v.div(total).mul(100)) : 0 })).sort((a, b) => b.amount - a.amount).slice(0, 6);
  };
  const invoiceRows = (docs?.invoices || []).flatMap((invoice) => {
    const revenue = Number(invoice.subtotal) - Number(invoice.discountAmount || 0);
    const issued = { ...invoice, date: invoice.issueDate, value: Number(invoice.total), revenue };
    const cancellation = invoiceCancellationDate(invoice);
    return cancellation ? [issued, { ...issued, date: cancellation, value: -issued.value, revenue: -revenue }] : [issued];
  });
  const topCustomers = top(invoiceRows, (i) => i.customerName, (i) => i.revenue, (i) => i.currency, (i) => i.date);
  const invoiced = invoiceRows.filter((row) => inRange(row, from, to));
  const totalInvoiced = round2(invoiced.reduce((sum, row) => sum.plus(D(convert ? convert(row.value, row.currency, row.date) : row.value)), D(0)));
  const topInvoicedCustomers = top(invoiced, (i) => i.customerName, (i) => i.value, (i) => i.currency, (i) => i.date);
  const topSuppliers = docs ? top(docs.bills || [], (b) => b.supplierName, (b) => b.amount, (b) => b.currency, (b) => b.billDate) : [];
  const cutoff = new Date(to);
  const ageingAt = new Date(Math.min(cutoff, now));
  const receipts = paymentsAsOf(docs?.receipts || [], to, 'invoiceId', 'receivedAt');
  const payments = paymentsAsOf(docs?.payments || [], to, 'billId', 'paidAt');
  const overdueAR = docs && convert ? round2((docs.invoices || []).filter((i) => new Date(i.issueDate) <= cutoff && new Date(i.dueDate) < ageingAt && (!invoiceCancellationDate(i) || invoiceCancellationDate(i) > cutoff))
    .reduce((sum, i) => sum.plus(D(convert(Math.max(0, D(i.total).minus(D(receipts.get(i.id))).toNumber()), i.currency, i.issueDate))), D(0))) : null;
  const overdueAP = docs && convert ? round2((docs.bills || []).filter((b) => new Date(b.billDate) <= cutoff && new Date(b.dueDate) < ageingAt)
    .reduce((sum, b) => sum.plus(D(convert(Math.max(0, D(b.amount).minus(D(payments.get(b.id))).toNumber()), b.currency, b.billDate))), D(0))) : null;

  return {
    from, to, previous: { from: prevFrom, to: prevTo, totals: prev.totals, margins: prev.margins },
    totals: pl.totals, margins: pl.margins,
    costMix: [...pl.direct, ...pl.overheads].sort((a, b) => b.amount - a.amount),
    cash, receivables, payables, overdueAR, overdueAP,
    workingCapital: round2(D(currentAssets).minus(D(currentLiabilities))),
    currentRatio: currentLiabilities > 0 ? round2(currentAssets / currentLiabilities) : null,
    equity: bs.equity.total, dso, dpo, burn, runwayMonths,
    cashFlow: { totalIn: flow.totalIn, totalOut: flow.totalOut, net: flow.net },
    trend, topCustomers, topSuppliers, totalInvoiced, topInvoicedCustomers,
  };
}
