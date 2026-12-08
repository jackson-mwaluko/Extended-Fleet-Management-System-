/*
 * Fuel provider statements. FleetOps does not assume any provider has an API:
 * Finance downloads the card / account statement (CSV or Excel) from the
 * provider and imports it here. Each line is matched to a fuel transaction
 * FleetOps already recorded; matched lines reconcile it, differences are
 * flagged, and fuel the provider charged that FleetOps never saw is listed
 * for follow-up. When a provider later offers an API, its rows can be fed to
 * the same matcher.
 */
import ExcelJS from 'exceljs';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { D, round2 } from './money.js';

/* ── Reading the file ─────────────────────────────────────────────────────── */

/** Minimal RFC-4180 CSV reader (quotes, commas and newlines inside quotes). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const src = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/** Rows (arrays) from an uploaded CSV or XLSX buffer. */
export async function readTable(buffer, fileName = '') {
  if (/\.xlsx$/i.test(fileName)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.worksheets[0];
    if (!ws) throw ApiError.badRequest('The workbook has no sheet');
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (r) => {
      rows.push((r.values || []).slice(1).map((v) => {
        if (v == null) return '';
        if (v instanceof Date) return v.toISOString();
        if (typeof v === 'object') return v.text ?? v.result ?? (v.richText ? v.richText.map((t) => t.text).join('') : '');
        return v;
      }));
    });
    return rows;
  }
  return parseCsv(buffer.toString('utf8'));
}

// Statement headings → field. First match wins, so the order matters.
const COLUMN_PATTERNS = [
  ['txnDate', /^(transaction\s*)?(date|txn\s*date|date\s*time|posting\s*date|trans\.?\s*date)$|date/i],
  ['voucherNumber', /voucher/i],
  ['cardLast4', /card|\bpan\b/i],
  ['vehicleReg', /vehicle|reg(istration)?(\s*no)?|plate|truck|fleet\s*no/i],
  ['litres', /litre|liter|qty|quantity|volume|ltrs?\b/i],
  ['amount', /amount|total|value|net|cost/i],
  ['station', /station|site|location|merchant|outlet|depot/i],
  ['reference', /ref|receipt|auth|transaction\s*(id|no)|invoice/i],
  ['currency', /currency|ccy/i],
];

/** Which column holds which field, from the header row. */
export function detectColumns(header) {
  const map = {};
  header.forEach((h, i) => {
    const text = String(h || '').trim();
    if (!text) return;
    for (const [field, re] of COLUMN_PATTERNS) {
      if (map[field] == null && re.test(text)) { map[field] = i; break; }
    }
  });
  return map;
}

export function parseNumber(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[^\d.,-]/g, '');
  if (!s) return null;
  // 1,234.56 or 1.234,56 or 1234,5
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  // Commas only: "3,200" / "1,234,567" are thousands; "1234,5" is a decimal comma.
  const commasAreThousands = lastDot < 0 && /^-?\d{1,3}(,\d{3})+$/.test(s);
  const normal = lastComma > lastDot && !commasAreThousands ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}

/** Dates as ISO, dd/mm/yyyy (East African statements), or Excel serials. */
export function parseDate(v) {
  if (v instanceof Date) return v;
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5));
  const s = String(v ?? '').trim();
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (dmy) {
    const year = Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]);
    const d = new Date(Date.UTC(year, Number(dmy[2]) - 1, Number(dmy[1]), Number(dmy[4] || 0) - 3, Number(dmy[5] || 0), Number(dmy[6] || 0)));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const normReg = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const last4 = (v) => { const digits = String(v || '').replace(/\D/g, ''); return digits ? digits.slice(-4) : null; };

/** Statement rows → clean lines, with the rows that could not be read. */
export function normalizeRows(rows, { currency = 'TZS' } = {}) {
  if (!rows.length) throw ApiError.badRequest('The statement is empty');
  const headerIndex = rows.findIndex((r) => { const m = detectColumns(r); return m.txnDate != null && m.litres != null && m.amount != null; });
  if (headerIndex < 0) throw ApiError.badRequest('Could not find the date, litres and amount columns in the statement heading');
  const map = detectColumns(rows[headerIndex]);
  const lines = [];
  const errors = [];
  rows.slice(headerIndex + 1).forEach((r, i) => {
    const rowNumber = headerIndex + i + 2;
    const get = (f) => (map[f] == null ? null : r[map[f]]);
    const txnDate = parseDate(get('txnDate'));
    const litres = parseNumber(get('litres'));
    const amount = parseNumber(get('amount'));
    if (!txnDate || !(litres > 0) || !(amount > 0)) {
      if (String(r.join('')).trim()) errors.push({ rowNumber, reason: !txnDate ? 'unreadable date' : !(litres > 0) ? 'no litres' : 'no amount' });
      return;
    }
    lines.push({
      rowNumber,
      txnDate,
      cardLast4: last4(get('cardLast4')),
      voucherNumber: get('voucherNumber') ? String(get('voucherNumber')).trim() : null,
      vehicleReg: get('vehicleReg') ? normReg(get('vehicleReg')) : null,
      station: get('station') ? String(get('station')).trim() : null,
      reference: get('reference') ? String(get('reference')).trim() : null,
      litres: round2(litres),
      amount: round2(amount),
      currency: get('currency') ? String(get('currency')).trim().toUpperCase().slice(0, 3) : currency,
    });
  });
  return { lines, errors, columns: map };
}

/** The same provider line imported twice has the same fingerprint. */
export const fingerprint = (provider, l) => [String(provider).toUpperCase(), new Date(l.txnDate).toISOString().slice(0, 16), l.cardLast4 || '', l.voucherNumber || '', l.reference || '', l.litres, l.amount].join('|');

/* ── Matching ─────────────────────────────────────────────────────────────── */

const sameDay = (a, b, days = 0) => Math.abs(new Date(a) - new Date(b)) <= (days + 0.5) * 864e5;
const litresClose = (a, b) => Math.abs(Number(a) - Number(b)) <= Math.max(1, Number(a) * 0.02);

/**
 * Find the FleetOps fuel transaction for a statement line. `txns` carry
 * vehicleReg (normalised) and cardLast4; `used` holds ids already matched.
 */
export function matchLine(line, txns, used = new Set()) {
  const free = txns.filter((t) => !used.has(t.id));
  const tries = [
    ['VOUCHER', (t) => line.voucherNumber && t.voucherNumber && String(t.voucherNumber).trim().toUpperCase() === line.voucherNumber.toUpperCase()],
    ['REFERENCE', (t) => line.reference && ((t.voucherNumber && String(t.voucherNumber).trim().toUpperCase() === line.reference.toUpperCase()) || (t.receiptRef && t.receiptRef === line.reference))],
    ['CARD', (t) => line.cardLast4 && t.cardLast4 === line.cardLast4 && sameDay(t.filledAt, line.txnDate) && litresClose(t.litres, line.litres)],
    ['VEHICLE', (t) => line.vehicleReg && t.vehicleReg === line.vehicleReg && sameDay(t.filledAt, line.txnDate, 1) && litresClose(t.litres, line.litres)],
  ];
  for (const [by, test] of tries) {
    const hits = free.filter(test);
    if (!hits.length) continue;
    // Closest in time if several qualify.
    const txn = hits.sort((a, b) => Math.abs(new Date(a.filledAt) - new Date(line.txnDate)) - Math.abs(new Date(b.filledAt) - new Date(line.txnDate)))[0];
    const litresDiff = round2(D(line.litres).minus(D(txn.litres)));
    const amountDiff = round2(D(line.amount).minus(D(txn.totalAmount)));
    const ok = Math.abs(litresDiff) <= 0.5 && Math.abs(amountDiff) <= Math.max(1, Number(line.amount) * 0.005) && (!txn.currency || txn.currency === line.currency);
    return { status: ok ? 'MATCHED' : 'MISMATCH', matchedBy: by, fuelTransactionId: txn.id, litresDiff, amountDiff };
  }
  return { status: 'UNMATCHED', matchedBy: null, fuelTransactionId: null, litresDiff: null, amountDiff: null };
}

/* ── Import ───────────────────────────────────────────────────────────────── */

export async function importStatement({ companyId, provider, buffer, fileName, currency = 'TZS', userId }) {
  if (!provider) throw ApiError.badRequest('Name the fuel provider');
  const { lines, errors } = normalizeRows(await readTable(buffer, fileName), { currency });
  if (!lines.length) throw ApiError.badRequest('No fuel lines could be read from the statement');
  const dates = lines.map((l) => l.txnDate.getTime());
  const from = new Date(Math.min(...dates) - 2 * 864e5);
  const to = new Date(Math.max(...dates) + 2 * 864e5);
  const fps = lines.map((l) => fingerprint(provider, l));
  const [seen, txns, alreadyMatched, cards] = await Promise.all([
    prisma.fuelStatementLine.findMany({ where: { companyId, fingerprint: { in: fps } }, select: { fingerprint: true } }),
    prisma.fuelTransaction.findMany({ where: { companyId, filledAt: { gte: from, lte: to } }, select: { id: true, vehicleId: true, litres: true, totalAmount: true, currency: true, filledAt: true, voucherNumber: true, receiptKey: true, fuelCardNumber: true, fuelCardId: true } }),
    prisma.fuelStatementLine.findMany({ where: { companyId, fuelTransactionId: { not: null }, matchStatus: { in: ['MATCHED', 'MISMATCH', 'RESOLVED'] } }, select: { fuelTransactionId: true } }),
    prisma.fuelCard.findMany({ where: { companyId, provider: { equals: provider, mode: 'insensitive' } }, select: { id: true, cardLast4: true } }),
  ]);
  const vehicles = await prisma.vehicle.findMany({ where: { id: { in: [...new Set(txns.map((t) => t.vehicleId).filter(Boolean))] } }, select: { id: true, registrationNumber: true } });
  const regBy = new Map(vehicles.map((v) => [v.id, normReg(v.registrationNumber)]));
  const cardBy = new Map(cards.map((c) => [c.id, c.cardLast4]));
  const candidates = txns.map((t) => ({ ...t, vehicleReg: regBy.get(t.vehicleId) || null, cardLast4: cardBy.get(t.fuelCardId) || last4(t.fuelCardNumber) }));
  const seenSet = new Set(seen.map((s) => s.fingerprint));
  const used = new Set(alreadyMatched.map((m) => m.fuelTransactionId));
  const counts = { matched: 0, mismatched: 0, unmatched: 0, duplicates: 0 };
  const out = lines.map((l, i) => {
    if (seenSet.has(fps[i])) { counts.duplicates += 1; return { ...l, fingerprint: fps[i], matchStatus: 'DUPLICATE' }; }
    seenSet.add(fps[i]);
    const m = matchLine(l, candidates, used);
    if (m.fuelTransactionId) used.add(m.fuelTransactionId);
    counts[m.status === 'MATCHED' ? 'matched' : m.status === 'MISMATCH' ? 'mismatched' : 'unmatched'] += 1;
    return { ...l, fingerprint: fps[i], matchStatus: m.status, matchedBy: m.matchedBy, fuelTransactionId: m.fuelTransactionId, litresDiff: m.litresDiff, amountDiff: m.amountDiff };
  });

  const statement = await prisma.$transaction(async (tx) => {
    const created = await tx.fuelStatementImport.create({
      data: {
        companyId, provider, fileName: fileName || null, periodFrom: new Date(Math.min(...dates)), periodTo: new Date(Math.max(...dates)),
        lines: lines.length, ...counts, totalAmount: round2(lines.reduce((s, l) => s + l.amount, 0)), currency, importedById: userId,
      },
    });
    await tx.fuelStatementLine.createMany({
      data: out.map((l) => ({
        importId: created.id, companyId, rowNumber: l.rowNumber, txnDate: l.txnDate, cardLast4: l.cardLast4, voucherNumber: l.voucherNumber, vehicleReg: l.vehicleReg,
        station: l.station, reference: l.reference, litres: l.litres, amount: l.amount, currency: l.currency, matchStatus: l.matchStatus, matchedBy: l.matchedBy || null,
        fuelTransactionId: l.fuelTransactionId || null, litresDiff: l.litresDiff ?? null, amountDiff: l.amountDiff ?? null, fingerprint: l.fingerprint,
      })),
    });
    // A clean match is the provider's confirmation: the transaction is reconciled.
    const clean = out.filter((l) => l.matchStatus === 'MATCHED');
    if (clean.length) {
      await tx.fuelTransaction.updateMany({
        where: { id: { in: clean.map((l) => l.fuelTransactionId) }, reconciled: false },
        data: { reconciled: true, reconciledAt: new Date(), reconciledById: userId, reconcileNote: `${provider} statement ${created.id.slice(-6)}` },
      });
    }
    return created;
  });
  return { statement, errors };
}
