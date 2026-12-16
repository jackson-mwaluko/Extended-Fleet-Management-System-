/*
 * 13-week rolling direct cash forecast.
 *
 * Opens at today's book balance of every active bank, cash and mobile money
 * account, then adds what is expected in and out, week by week (weeks start on
 * Monday; week 1 is the current week). It is worked out live from the records,
 * so it moves as soon as an invoice, bill, payment or payroll changes.
 *
 *   In    open customer invoices (ISSUED, PARTIALLY_PAID) on their due date
 *   Out   approved supplier bills (confirmed) and bills still being verified
 *         (expected), on their due date
 *         approved payment requests not yet paid, on the scheduled payment date,
 *         else the due date
 *         open purchase orders not yet billed, by their payment terms (advances on
 *         the order date, the rest on delivery plus the agreed days); an order
 *         without structured terms on delivery plus 30 days
 *         unpaid locked payroll: net pay and statutory amounts (NSSF, PAYE, ...)
 *         manual entries Finance adds (one-off or weekly)
 *
 * Every obligation is counted once: a purchase order counts only the part no
 * bill or approved payment request covers, payment requests never come from supplier bills,
 * and payroll is never raised as a payment request.
 *
 * Two scenarios:
 *   expected  customers pay on the due date; overdue invoices up to 90 days in week 1
 *   downside  customers pay 30 days late, plus manual SCENARIO entries
 * Invoices over 90 days overdue are left out of both and listed as exceptions.
 */
import prisma from '../../config/prisma.js';
import { D, round2 } from './money.js';
import { converterFor } from './ledger.service.js';
import { OPEN_INVOICE_STATUSES, PAYABLE_BILL_STATUSES } from './constants.js';
import { payrollItems } from '../payments/forecast.service.js';
import { poForecastParts } from '../procurement/paymentTerms.service.js';

export const WEEKS = 13;
export const DOWNSIDE_DELAY_DAYS = 30;
export const DOUBTFUL_AFTER_DAYS = 90;
export const PO_TERMS_DAYS = 30;
const DAY = 864e5;
const PENDING_BILL_STATUSES = ['SUBMITTED', 'VERIFIED'];
const OPEN_PO_STATUSES = ['ISSUED', 'PARTIALLY_RECEIVED'];
const DEAD_BILL_STATUSES = ['REJECTED', 'CANCELLED'];
const COMMITTED_REQUEST_STATUSES = ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID'];
export const FORECAST_NAME = '13-week cash forecast';

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
/** Monday 00:00 of the week holding d. */
export function weekStartOf(d) {
  const x = startOfDay(d);
  const back = (x.getDay() + 6) % 7;
  return new Date(x.getTime() - back * DAY);
}
const iso = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

/** The 13 weeks from the current one: [{ week, from, to }] (to is the Sunday). */
export function weekGrid(now = new Date(), weeks = WEEKS) {
  const first = weekStartOf(now);
  return Array.from({ length: weeks }, (_, i) => {
    const from = new Date(first.getTime() + i * 7 * DAY);
    return { week: i + 1, from: iso(from), to: iso(new Date(from.getTime() + 6 * DAY)) };
  });
}

/** Week number (1..13) for a date; earlier dates fall in week 1, later ones are null. */
export function weekOf(date, now = new Date(), weeks = WEEKS) {
  const first = weekStartOf(now).getTime();
  const t = startOfDay(date || now).getTime();
  const n = Math.floor((t - first) / (7 * DAY)) + 1;
  if (n < 1) return 1;
  return n > weeks ? null : n;
}

/**
 * Build the weekly table from forecast lines (pure).
 * line: { direction: 'IN'|'OUT', converted (reporting currency, null when no rate),
 *         week (expected week), downsideWeek, certainty: CONFIRMED|EXPECTED|SCENARIO }
 */
export function buildWeeks(lines, opening, grid) {
  const rows = grid.map((w) => ({ ...w, inExpected: 0, inDownside: 0, outConfirmed: 0, outExpected: 0, outScenario: 0 }));
  for (const l of lines) {
    if (l.converted == null) continue;
    const v = D(l.converted);
    if (l.direction === 'IN') {
      if (l.certainty !== 'SCENARIO' && l.week) rows[l.week - 1].inExpected = round2(D(rows[l.week - 1].inExpected).plus(v));
      if (l.downsideWeek) rows[l.downsideWeek - 1].inDownside = round2(D(rows[l.downsideWeek - 1].inDownside).plus(v));
    } else if (l.week) {
      const key = l.certainty === 'CONFIRMED' ? 'outConfirmed' : l.certainty === 'SCENARIO' ? 'outScenario' : 'outExpected';
      rows[l.week - 1][key] = round2(D(rows[l.week - 1][key]).plus(v));
    }
  }
  let expected = D(opening);
  let downside = D(opening);
  return rows.map((r) => {
    const out = D(r.outConfirmed).plus(D(r.outExpected));
    const openingExpected = round2(expected);
    const openingDownside = round2(downside);
    expected = expected.plus(D(r.inExpected)).minus(out);
    downside = downside.plus(D(r.inDownside)).minus(out).minus(D(r.outScenario));
    return {
      ...r,
      outTotal: round2(out),
      openingExpected, closingExpected: round2(expected),
      openingDownside, closingDownside: round2(downside),
    };
  });
}

/** First week each scenario closes below zero, or null. */
export function firstShortfall(weeks) {
  const find = (key) => weeks.find((w) => w[key] < 0) || null;
  const e = find('closingExpected');
  const d = find('closingDownside');
  return {
    expected: e ? { week: e.week, from: e.from, closing: e.closingExpected } : null,
    downside: d ? { week: d.week, from: d.from, closing: d.closingDownside } : null,
  };
}

const addDays = (d, n) => new Date(new Date(d).getTime() + n * DAY);
const STATUTORY_LABEL = { NET_PAY: 'Net salaries', PAYE: 'PAYE', SDL: 'SDL', NSSF: 'NSSF', WCF: 'WCF', HESLB: 'HESLB', NHIF: 'Health insurance', PSSF: 'PSSF' };

/** Raw forecast lines from the records, before conversion. */
async function collectLines(companyWhere, now) {
  const today = startOfDay(now);
  const horizonEnd = addDays(weekStartOf(now), WEEKS * 7);
  const [invoices, bills, requests, orders, payroll, manual] = await Promise.all([
    prisma.finInvoice.findMany({ where: { ...companyWhere, status: { in: OPEN_INVOICE_STATUSES } }, select: { id: true, number: true, customerName: true, total: true, amountPaid: true, currency: true, dueDate: true } }),
    prisma.finSupplierBill.findMany({ where: { ...companyWhere, status: { in: [...PAYABLE_BILL_STATUSES, ...PENDING_BILL_STATUSES] } }, select: { id: true, number: true, supplierName: true, amount: true, amountPaid: true, currency: true, dueDate: true, status: true } }),
    prisma.paymentRequest.findMany({ where: { ...companyWhere, status: { in: COMMITTED_REQUEST_STATUSES }, deletedAt: null }, select: { id: true, companyId: true, number: true, description: true, beneficiary: { select: { name: true } }, outstandingAmount: true, currency: true, dueDate: true, assignedTreasuryOfficerId: true, purchaseOrderNumber: true } }),
    prisma.purchaseOrder.findMany({ where: { ...companyWhere, status: { in: OPEN_PO_STATUSES } }, select: { id: true, companyId: true, number: true, supplierName: true, total: true, currency: true, expectedAt: true, createdAt: true, issuedAt: true, paymentPlan: true, receipts: { select: { receivedAt: true }, orderBy: { receivedAt: 'desc' }, take: 1 } } }).catch(() => []),
    payrollItems(companyWhere),
    prisma.cashFlowEntry.findMany({ where: { ...companyWhere, forecast: { name: FORECAST_NAME, isActive: true }, entryDate: { gte: addDays(today, -7), lt: horizonEnd } }, include: { forecast: { select: { currency: true } } }, orderBy: { entryDate: 'asc' } }).catch(() => []),
  ]);
  // Bills already raised against an open purchase order reduce what it still commits.
  const poNumbers = orders.map((o) => o.number);
  const billed = poNumbers.length
    ? await prisma.finSupplierBill.findMany({ where: { ...companyWhere, purchaseOrderRef: { in: poNumbers }, status: { notIn: DEAD_BILL_STATUSES } }, select: { companyId: true, purchaseOrderRef: true, amount: true } })
    : [];
  const billedBy = new Map();
  for (const b of billed) {
    const key = `${b.companyId}:${b.purchaseOrderRef}`;
    billedBy.set(key, D(billedBy.get(key) || 0).plus(D(b.amount)));
  }
  // Advance payment requests raised for an order (any status): the schedule decides
  // which of them the order still has to count (approved ones are counted on their own).
  const advanceReqs = poNumbers.length
    ? await prisma.paymentRequest.findMany({ where: { ...companyWhere, purchaseOrderNumber: { in: poNumbers }, deletedAt: null, status: { notIn: ['CANCELLED', 'REJECTED'] } }, select: { companyId: true, number: true, status: true, paidAmount: true, purchaseOrderNumber: true, riskFlags: true } }).catch(() => [])
    : [];

  const lines = [];
  for (const i of invoices) {
    const amount = round2(D(i.total).minus(D(i.amountPaid)));
    if (!(amount > 0)) continue;
    const overdueDays = Math.max(0, Math.floor((today - startOfDay(i.dueDate)) / DAY));
    lines.push({ id: `inv:${i.id}`, source: 'INVOICE', category: 'CUSTOMER_RECEIPTS', direction: 'IN', ref: i.number, label: i.customerName || 'Customer', date: i.dueDate, amount, currency: i.currency, certainty: 'EXPECTED', overdueDays, doubtful: overdueDays > DOUBTFUL_AFTER_DAYS, link: `/finance/receivables?invoice=${i.id}` });
  }
  for (const b of bills) {
    const amount = round2(D(b.amount).minus(D(b.amountPaid)));
    if (!(amount > 0)) continue;
    const approved = PAYABLE_BILL_STATUSES.includes(b.status);
    lines.push({ id: `bill:${b.id}`, source: 'SUPPLIER_BILL', category: 'SUPPLIERS', direction: 'OUT', ref: b.number, label: b.supplierName || 'Supplier', date: b.dueDate, amount, currency: b.currency, certainty: approved ? 'CONFIRMED' : 'EXPECTED', note: approved ? null : 'Not yet approved', link: `/finance/payables?bill=${b.id}` });
  }
  for (const r of requests) {
    const amount = round2(D(r.outstandingAmount));
    if (!(amount > 0)) continue;
    lines.push({ id: `pr:${r.id}`, source: 'PAYMENT_REQUEST', category: 'PAYMENT_REQUESTS', direction: 'OUT', ref: r.number, label: r.beneficiary?.name || r.description || 'Payment request', date: r.dueDate || null, amount, currency: r.currency, certainty: 'CONFIRMED', note: r.assignedTreasuryOfficerId ? 'Scheduled' : null, link: `/finance/payment-requests?id=${r.id}` });
  }
  // Open orders, by their payment terms: each part not already a bill or an approved payment request.
  for (const o of orders) {
    const belongsToOrder = (request) => request.companyId === o.companyId && request.purchaseOrderNumber === o.number;
    // Without structured terms: on delivery (or today) plus 30 days, less bills and any approved request raised for it, as before.
    const reqCover = o.paymentPlan ? D(0) : requests.filter(belongsToOrder).reduce((t, r) => t.plus(D(r.outstandingAmount)), D(0));
    const parts = poForecastParts(o.paymentPlan ? o : { ...o, expectedAt: o.expectedAt || today }, {
      requests: o.paymentPlan ? advanceReqs.filter((r) => belongsToOrder(r) && r.riskFlags?.category === 'SUPPLIER_ADVANCE') : [],
      billed: D(billedBy.get(`${o.companyId}:${o.number}`) || 0).plus(reqCover), receivedAt: o.receipts?.[0]?.receivedAt || null,
    });
    parts.forEach((p, i) => {
      lines.push({ id: `po:${o.id}:${i}`, source: 'PURCHASE_ORDER', category: 'PURCHASE_ORDERS', direction: 'OUT', ref: o.number, label: o.supplierName || 'Supplier', date: p.date || addDays(o.expectedAt || today, PO_TERMS_DAYS), amount: round2(p.amount), currency: o.currency, certainty: 'EXPECTED', note: o.paymentPlan ? `${p.label}: ${p.note}` : p.note, link: '/finance/supplier-obligations' });
    });
  }
  for (const p of payroll) {
    lines.push({ id: `pay:${p.kind}:${iso(p.dueDate || today)}:${lines.length}`, source: 'PAYROLL', category: p.kind === 'NET_PAY' ? 'NET_PAY' : 'STATUTORY', direction: 'OUT', ref: STATUTORY_LABEL[p.kind] || p.kind, label: p.kind === 'NET_PAY' ? 'Net salaries' : `${STATUTORY_LABEL[p.kind] || p.kind} remittance`, date: p.dueDate || null, amount: round2(p.amount), currency: p.currency, certainty: 'CONFIRMED', link: '/finance/payroll' });
  }
  for (const m of manual) {
    lines.push({ id: `man:${m.id}`, entryId: m.id, source: 'MANUAL', category: m.category || 'OTHER', direction: m.direction === 'INFLOW' ? 'IN' : 'OUT', ref: null, label: m.description, date: m.entryDate, amount: round2(m.amount), currency: m.forecast?.currency || 'TZS', certainty: m.certainty || 'EXPECTED', companyId: m.companyId });
  }
  return lines;
}

/** Book balances as of the forecast date, using Finance's dated rates. */
async function accountBalances(companyWhere, convert, now) {
  const accounts = await prisma.finAccount.findMany({
    where: { ...companyWhere, openingDate: { lte: now } },
    include: { transactions: { where: { txnDate: { lte: now } }, select: { direction: true, amount: true, txnDate: true } } },
  });
  return accounts.flatMap((a) => {
    const movements = [{ amount: Number(a.openingBalance), date: a.openingDate || a.createdAt }, ...a.transactions.map((t) => ({ amount: Number(t.amount) * (t.direction === 'IN' ? 1 : -1), date: t.txnDate }))];
    const balance = round2(movements.reduce((sum, row) => sum.plus(row.amount), D(0)));
    const converted = movements.map((row) => row.amount ? convert(row.amount, a.currency, row.date) : 0);
    if (a.isActive === false && !balance && !converted.some((amount) => amount)) return [];
    return [{ id: a.id, name: a.name, kind: a.kind, currency: a.currency, balance, converted: converted.includes(null) ? null : round2(converted.reduce((sum, amount) => sum.plus(amount), D(0))) }];
  });
}

/**
 * The live 13-week forecast for the companies in companyWhere, in the
 * reporting currency of reportingCompanyId (or the requested currency).
 */
/**
 * extraLines: more raw lines from the caller (Treasury adds what only it
 * knows: queue items of other departments, loan instalments, recurring
 * payments not yet raised), shaped like collectLines' lines.
 */
export async function cashForecast(companyWhere, { reportingCompanyId = null, currency = null, now = new Date(), extraLines = [] } = {}) {
  const { convert, currency: ccy } = await converterFor(reportingCompanyId, currency);
  const [accounts, raw, unreconciled] = await Promise.all([
    accountBalances(companyWhere, convert, now),
    collectLines(companyWhere, now).then((rows) => [...rows, ...extraLines]),
    prisma.finCashTransaction.count({ where: { ...companyWhere, reconciled: false, txnDate: { lte: now } } }).catch(() => null),
  ]);
  const grid = weekGrid(now);
  const unconverted = {};
  const lines = raw.map((l) => {
    const converted = convert(l.amount, l.currency);
    if (converted == null) unconverted[l.currency] = round2(D(unconverted[l.currency] || 0).plus(D(l.amount)));
    let week = l.doubtful ? null : weekOf(l.date, now);
    let downsideWeek = null;
    if (l.direction === 'IN' && !l.doubtful) {
      const base = l.date && startOfDay(l.date) > startOfDay(now) ? l.date : now;
      downsideWeek = l.certainty === 'SCENARIO' ? weekOf(l.date, now) : weekOf(addDays(base, DOWNSIDE_DELAY_DAYS), now);
      if (l.certainty === 'SCENARIO') week = null;
    }
    return { ...l, date: l.date ? iso(l.date) : null, converted: converted == null ? null : round2(converted), week, downsideWeek };
  });
  const unconvertedAccounts = accounts.filter((a) => a.converted == null);
  for (const a of unconvertedAccounts) unconverted[a.currency] = round2(D(unconverted[a.currency] || 0).plus(D(a.balance)));
  const opening = round2(accounts.reduce((s, a) => (a.converted == null ? s : s.plus(D(a.converted))), D(0)));
  const weeks = buildWeeks(lines, opening, grid);

  const doubtful = lines.filter((l) => l.doubtful);
  const exceptions = [];
  if (unreconciled) exceptions.push({ code: 'UNRECONCILED', message: `${unreconciled} bank or cash line${unreconciled === 1 ? '' : 's'} not yet reconciled: the opening balance is the book balance.`, link: '/finance/bank-reconciliation' });
  if (Object.keys(unconverted).length) exceptions.push({ code: 'NO_RATE', message: `No exchange rate for ${Object.entries(unconverted).map(([c, v]) => `${c} ${v.toLocaleString()}`).join(', ')}: left out of the totals.`, link: '/finance/settings' });
  if (doubtful.length) exceptions.push({ code: 'DOUBTFUL', message: `${doubtful.length} invoice${doubtful.length === 1 ? ' is' : 's are'} more than ${DOUBTFUL_AFTER_DAYS} days overdue (${ccy} ${round2(doubtful.reduce((s, l) => s.plus(D(l.converted || 0)), D(0))).toLocaleString()}): not counted as cash in.`, link: '/finance/receivables?view=OVERDUE' });
  const undated = lines.filter((l) => !l.date && l.direction === 'OUT');
  if (undated.length) exceptions.push({ code: 'UNDATED', message: `${undated.length} payment${undated.length === 1 ? ' has' : 's have'} no due date and ${undated.length === 1 ? 'is' : 'are'} counted in week 1.` });
  if (!accounts.length) exceptions.push({ code: 'NO_ACCOUNTS', message: 'No bank or cash balances are available for the forecast.', link: '/finance/cash' });

  const totals = (key) => round2(weeks.reduce((s, w) => s.plus(D(w[key])), D(0)));
  return {
    currency: ccy,
    generatedAt: new Date(now).toISOString(),
    weeks,
    opening: { total: opening, accounts, unreconciled },
    totals: { inExpected: totals('inExpected'), inDownside: totals('inDownside'), outConfirmed: totals('outConfirmed'), outExpected: totals('outExpected'), outScenario: totals('outScenario') },
    closing: { expected: weeks.at(-1)?.closingExpected ?? opening, downside: weeks.at(-1)?.closingDownside ?? opening },
    firstShortfall: firstShortfall(weeks),
    lines: lines.filter((l) => l.week || l.downsideWeek || l.doubtful).sort((a, b) => (a.week || 99) - (b.week || 99) || String(a.date).localeCompare(String(b.date))),
    exceptions,
    assumptions: [
      'Customers pay on the due date; invoices up to 90 days overdue are expected in week 1.',
      `Downside: customers pay ${DOWNSIDE_DELAY_DAYS} days later than expected, and scenario entries apply.`,
      `Open purchase orders are paid ${PO_TERMS_DAYS} days after the expected delivery, for the part not yet billed.`,
      'Approved payment requests are paid on the scheduled date, else the due date.',
      'Payroll is paid on the pay date; statutory amounts on their remittance due dates.',
    ],
  };
}

/** The company's forecast record that holds manual entries (made on first use). */
export async function forecastRecord(companyId, userId, currency = 'TZS') {
  const found = await prisma.cashFlowForecast.findFirst({ where: { companyId, name: FORECAST_NAME, isActive: true } });
  if (found) return found;
  return prisma.cashFlowForecast.create({ data: { companyId, name: FORECAST_NAME, startDate: weekStartOf(new Date()), horizonDays: WEEKS * 7, currency, createdById: userId } });
}

const DIRECTIONS = { IN: 'INFLOW', OUT: 'OUTFLOW', INFLOW: 'INFLOW', OUTFLOW: 'OUTFLOW' };
const CERTAINTIES = ['CONFIRMED', 'EXPECTED', 'SCENARIO'];

/** Validate a manual entry body; returns the dates and fields to create (pure). */
export function manualEntryRows(body, now = new Date()) {
  const direction = DIRECTIONS[String(body.direction || '').toUpperCase()];
  if (!direction) return { error: 'Choose money in or money out' };
  const description = String(body.description || '').trim();
  if (!description) return { error: 'Description is required' };
  const amount = Number(body.amount);
  if (!(amount > 0)) return { error: 'Amount must be greater than zero' };
  const certainty = String(body.certainty || 'EXPECTED').toUpperCase();
  if (!CERTAINTIES.includes(certainty)) return { error: 'Certainty must be confirmed, expected or scenario' };
  const date = body.entryDate ? new Date(body.entryDate) : null;
  if (!date || Number.isNaN(date.getTime())) return { error: 'Date is required' };
  if (startOfDay(date) < weekStartOf(now)) return { error: 'The date must be in the current week or later' };
  const repeat = Math.floor(Number(body.repeatWeeks || 1));
  if (!(repeat >= 1 && repeat <= WEEKS)) return { error: `Repeat for 1 to ${WEEKS} weeks` };
  const category = body.category ? String(body.category).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 40) : 'OTHER';
  const rows = Array.from({ length: repeat }, (_, i) => ({ entryDate: addDays(date, i * 7), direction, description, amount: round2(amount), certainty, category }));
  return { rows: rows.filter((r) => weekOf(r.entryDate, now) != null) };
}
