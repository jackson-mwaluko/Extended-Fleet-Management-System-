/*
 * Customer and vendor ledgers: every posted document for one customer or
 * supplier in date order, with the balance brought forward, a running
 * balance and the balance carried down. The same documents and dates the
 * journal posts (journal.service.js), so a ledger agrees with Receivables,
 * Payables and the financial statements.
 *
 *   Customer: invoice issued (debit) · receipt (credit) · receipt reversed (debit)
 *   Vendor:   bill approved (credit)  · payment (debit) · payment reversed (credit)
 *
 * Balances are kept per currency: an invoice in USD and one in TZS for the
 * same customer are two ledgers, never added together.
 */
import prisma from '../../config/prisma.js';
import { D, round2, AGEING_BUCKETS, ageingBucket } from './money.js';
import { invoiceCancellationDate, issuedInvoiceWhere } from './invoicePosting.js';

// Documents the journal posts (journal.service.js → loadJournalDocs).
export const POSTED_BILL = ['APPROVED', 'PARTIALLY_PAID', 'PAID'];

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const byDate = (value, to) => !to || new Date(value) <= new Date(to);
const ageingDate = (now, to) => to && new Date(to) < now ? new Date(to) : now;

export function paymentsAsOf(payments, to, idField, dateField) {
  const paid = new Map();
  for (const payment of payments) {
    if (!byDate(payment[dateField], to) || (payment.reversedAt && byDate(payment.reversedAt, to))) continue;
    const id = payment[idField];
    paid.set(id, D(paid.get(id)).plus(payment.amount));
  }
  return paid;
}

function customerMovement(lines) {
  return {
    invoiced: round2(lines.reduce((sum, line) => sum.plus(line.type === 'INVOICE' ? line.debit : line.type === 'INVOICE_CANCEL' ? -line.credit : 0), D(0))),
    received: round2(lines.reduce((sum, line) => sum.plus(line.type === 'RECEIPT' ? line.credit : line.type === 'RECEIPT_REVERSAL' ? -line.debit : 0), D(0))),
  };
}

function vendorMovement(lines) {
  return {
    billed: round2(lines.reduce((sum, line) => sum.plus(line.type === 'BILL' ? line.credit : 0), D(0))),
    paid: round2(lines.reduce((sum, line) => sum.plus(line.type === 'PAYMENT' ? line.debit : line.type === 'PAYMENT_REVERSAL' ? -line.credit : 0), D(0))),
  };
}
/** A party's key: its record id, else its name as typed. */
export const partyKey = (id, name) => (id ? `id:${id}` : `name:${norm(name)}`);
export const parseKey = (key) => {
  const k = String(key || '');
  if (k.startsWith('id:')) return { id: k.slice(3), name: null };
  if (k.startsWith('name:')) return { id: null, name: k.slice(5) };
  return { id: k || null, name: null };
};

/**
 * Ledger entries for one party in one currency (pure). `entries` are
 * { date, type, number, memo, debit, credit, docId, dueDate? }. Balance is
 * debit − credit for a customer (what they owe us) and credit − debit for a
 * vendor (what we owe them).
 */
export function buildLedger(entries, { from = null, to = null, side = 'customer' } = {}) {
  const sign = side === 'vendor' ? -1 : 1;
  const sorted = [...entries].sort((a, b) => new Date(a.date) - new Date(b.date) || String(a.number).localeCompare(String(b.number)));
  const fromT = from ? new Date(from).getTime() : null;
  const toT = to ? new Date(to).getTime() : null;
  let opening = D(0);
  let running = D(0);
  const lines = [];
  let debit = D(0);
  let credit = D(0);
  for (const e of sorted) {
    const t = new Date(e.date).getTime();
    if (toT != null && t > toT) continue;
    const move = D(e.debit || 0).minus(D(e.credit || 0)).mul(sign);
    if (fromT != null && t < fromT) { opening = opening.plus(move); running = opening; continue; }
    running = running.plus(move);
    debit = debit.plus(D(e.debit || 0));
    credit = credit.plus(D(e.credit || 0));
    lines.push({ ...e, debit: round2(e.debit || 0), credit: round2(e.credit || 0), balance: round2(running) });
  }
  return { opening: round2(opening), debit: round2(debit), credit: round2(credit), closing: round2(running), lines };
}

/** Open items by age of their due date (pure): { current, d1_30, …, total }. */
export function openItemAgeing(items, now = new Date()) {
  const out = Object.fromEntries(AGEING_BUCKETS.map((b) => [b, D(0)]));
  let total = D(0);
  for (const i of items) {
    const open = D(i.open || 0);
    if (open.lte(0.005)) continue;
    out[ageingBucket(i.dueDate, now)] = out[ageingBucket(i.dueDate, now)].plus(open);
    total = total.plus(open);
  }
  return { ...Object.fromEntries(Object.entries(out).map(([k, v]) => [k, round2(v)])), total: round2(total) };
}

/* ── Customers ─────────────────────────────────────────────────────────── */

/** Every posted invoice and its receipts for the companies, up to a date. */
async function customerDocs(companyWhere, to, party = null) {
  const partyWhere = party?.id ? { clientId: party.id } : party?.name ? { clientId: null, customerName: { equals: party.name, mode: 'insensitive' } } : {};
  const invoices = await prisma.finInvoice.findMany({
    where: { AND: [companyWhere, partyWhere, issuedInvoiceWhere], ...(to ? { issueDate: { lte: to } } : {}) },
    select: { id: true, number: true, clientId: true, customerName: true, currency: true, total: true, issueDate: true, dueDate: true, status: true, updatedAt: true },
  });
  const receipts = invoices.length ? await prisma.finReceipt.findMany({
    where: { invoiceId: { in: invoices.map((i) => i.id) }, ...(to ? { receivedAt: { lte: to } } : {}) },
    select: { id: true, number: true, invoiceId: true, amount: true, currency: true, receivedAt: true, method: true, reference: true, reversedAt: true, reversalReason: true },
  }) : [];
  return { invoices, receipts };
}

/** Ledger entries per party and currency (pure). */
export function customerEntries({ invoices, receipts }, to = null) {
  const inv = new Map(invoices.map((i) => [i.id, i]));
  const paid = paymentsAsOf(receipts, to, 'invoiceId', 'receivedAt');
  const out = new Map();
  const add = (i, e) => {
    const k = `${partyKey(i.clientId, i.customerName)}|${i.currency}`;
    if (!out.has(k)) out.set(k, { key: partyKey(i.clientId, i.customerName), name: i.customerName, clientId: i.clientId || null, currency: i.currency, entries: [], invoices: [] });
    if (e) out.get(k).entries.push(e);
    return out.get(k);
  };
  for (const i of invoices) {
    const p = add(i, { date: i.issueDate, type: 'INVOICE', number: i.number, memo: `Invoice ${i.number}`, debit: Number(i.total), credit: 0, docId: i.id, dueDate: i.dueDate, ref: i.number });
    const cancelled = invoiceCancellationDate(i);
    if (cancelled && byDate(cancelled, to)) add(i, { date: cancelled, type: 'INVOICE_CANCEL', number: i.number, memo: `Cancelled invoice ${i.number}`, debit: 0, credit: Number(i.total), docId: i.id, ref: i.number });
    else p.invoices.push({ id: i.id, number: i.number, dueDate: i.dueDate, open: round2(D(i.total).minus(D(paid.get(i.id)))), total: Number(i.total) });
  }
  for (const r of receipts) {
    const i = inv.get(r.invoiceId);
    if (!i) continue;
    add(i, { date: r.receivedAt, type: 'RECEIPT', number: r.number, memo: `Receipt for ${i.number}${r.reference ? ` · ${r.reference}` : ''}`, debit: 0, credit: Number(r.amount), docId: r.id, invoiceId: i.id, ref: i.number });
    if (r.reversedAt) add(i, { date: r.reversedAt, type: 'RECEIPT_REVERSAL', number: r.number, memo: `Receipt ${r.number} reversed${r.reversalReason ? ` · ${r.reversalReason}` : ''}`, debit: Number(r.amount), credit: 0, docId: r.id, invoiceId: i.id, ref: i.number });
  }
  return [...out.values()];
}

/** One row per customer and currency for a period. */
export async function customerLedgerSummary(companyWhere, { from, to, now = new Date() }) {
  const parties = customerEntries(await customerDocs(companyWhere, to), to);
  return parties.map((p) => {
    const l = buildLedger(p.entries, { from, to, side: 'customer' });
    const age = openItemAgeing(p.invoices, ageingDate(now, to));
    return {
      key: p.key, name: p.name, clientId: p.clientId, currency: p.currency,
      opening: l.opening, ...customerMovement(l.lines), closing: l.closing,
      overdue: round2(D(age.total).minus(D(age.current))), ageing: age, entries: l.lines.length,
    };
  }).filter((r) => r.entries || r.opening || r.closing).sort((a, b) => b.closing - a.closing || a.name.localeCompare(b.name));
}

/** One customer's ledger in each currency they were billed in. */
export async function customerLedger(companyWhere, key, { from, to, now = new Date() }) {
  const party = parseKey(key);
  const parties = customerEntries(await customerDocs(companyWhere, to, party), to).filter((p) => p.key === (party.id ? `id:${party.id}` : `name:${party.name}`));
  return parties.map((p) => {
    const book = buildLedger(p.entries, { from, to, side: 'customer' });
    return {
      key: p.key, name: p.name, clientId: p.clientId, currency: p.currency,
      ...book, ...customerMovement(book.lines),
      ageing: openItemAgeing(p.invoices, ageingDate(now, to)),
      openInvoices: p.invoices.filter((i) => i.open > 0.005).sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate)),
    };
  });
}

/* ── Vendors ───────────────────────────────────────────────────────────── */

async function vendorDocs(companyWhere, to, party = null) {
  const partyWhere = party?.id ? { vendorId: party.id } : party?.name ? { vendorId: null, supplierName: { equals: party.name, mode: 'insensitive' } } : {};
  const bills = await prisma.finSupplierBill.findMany({
    where: { ...companyWhere, ...partyWhere, status: { in: POSTED_BILL }, ...(to ? { billDate: { lte: to } } : {}) },
    select: { id: true, number: true, vendorId: true, supplierName: true, supplierInvoiceNo: true, currency: true, amount: true, amountPaid: true, billDate: true, dueDate: true, status: true, category: true },
  });
  const payments = bills.length ? await prisma.finSupplierPayment.findMany({
    where: { billId: { in: bills.map((b) => b.id) }, ...(to ? { paidAt: { lte: to } } : {}) },
    select: { id: true, number: true, billId: true, amount: true, currency: true, paidAt: true, method: true, reference: true, reversedAt: true, reversalReason: true },
  }) : [];
  return { bills, payments };
}

export function vendorEntries({ bills, payments }, to = null) {
  const bill = new Map(bills.map((b) => [b.id, b]));
  const paid = paymentsAsOf(payments, to, 'billId', 'paidAt');
  const out = new Map();
  const add = (b, e) => {
    const k = `${partyKey(b.vendorId, b.supplierName)}|${b.currency}`;
    if (!out.has(k)) out.set(k, { key: partyKey(b.vendorId, b.supplierName), name: b.supplierName, vendorId: b.vendorId || null, currency: b.currency, entries: [], invoices: [] });
    if (e) out.get(k).entries.push(e);
    return out.get(k);
  };
  for (const b of bills) {
    const ref = b.supplierInvoiceNo || b.number;
    const p = add(b, { date: b.billDate, type: 'BILL', number: b.number, memo: `Bill ${ref}`, debit: 0, credit: Number(b.amount), docId: b.id, dueDate: b.dueDate, ref: b.number });
    p.invoices.push({ id: b.id, number: ref, dueDate: b.dueDate, open: round2(D(b.amount).minus(D(paid.get(b.id)))), total: Number(b.amount) });
  }
  for (const pmt of payments) {
    const b = bill.get(pmt.billId);
    if (!b) continue;
    const ref = b.supplierInvoiceNo || b.number;
    add(b, { date: pmt.paidAt, type: 'PAYMENT', number: pmt.number, memo: `Payment for ${ref}${pmt.reference ? ` · ${pmt.reference}` : ''}`, debit: Number(pmt.amount), credit: 0, docId: pmt.id, billId: b.id, ref: b.number });
    if (pmt.reversedAt) add(b, { date: pmt.reversedAt, type: 'PAYMENT_REVERSAL', number: pmt.number, memo: `Payment ${pmt.number} reversed${pmt.reversalReason ? ` · ${pmt.reversalReason}` : ''}`, debit: 0, credit: Number(pmt.amount), docId: pmt.id, billId: b.id, ref: b.number });
  }
  return [...out.values()];
}

export async function vendorLedgerSummary(companyWhere, { from, to, now = new Date() }) {
  const parties = vendorEntries(await vendorDocs(companyWhere, to), to);
  return parties.map((p) => {
    const l = buildLedger(p.entries, { from, to, side: 'vendor' });
    const age = openItemAgeing(p.invoices, ageingDate(now, to));
    return {
      key: p.key, name: p.name, vendorId: p.vendorId, currency: p.currency,
      opening: l.opening, ...vendorMovement(l.lines), closing: l.closing,
      overdue: round2(D(age.total).minus(D(age.current))), ageing: age, entries: l.lines.length,
    };
  }).filter((r) => r.entries || r.opening || r.closing).sort((a, b) => b.closing - a.closing || a.name.localeCompare(b.name));
}

export async function vendorLedger(companyWhere, key, { from, to, now = new Date() }) {
  const party = parseKey(key);
  const parties = vendorEntries(await vendorDocs(companyWhere, to, party), to).filter((p) => p.key === (party.id ? `id:${party.id}` : `name:${party.name}`));
  return parties.map((p) => {
    const book = buildLedger(p.entries, { from, to, side: 'vendor' });
    return {
      key: p.key, name: p.name, vendorId: p.vendorId, currency: p.currency,
      ...book, ...vendorMovement(book.lines),
      ageing: openItemAgeing(p.invoices, ageingDate(now, to)),
      openBills: p.invoices.filter((i) => i.open > 0.005).sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate)),
    };
  });
}
