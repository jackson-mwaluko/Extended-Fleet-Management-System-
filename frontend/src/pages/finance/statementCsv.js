/*
 * Bank statement CSV: read the lines (date, description, amount, or separate
 * debit / credit columns) and match them to the account's movements that
 * are still to clear, by amount and a date within a few days.
 */

/** Split one CSV line, with quoted fields. */
export function splitCsvLine(line, sep = ',') {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const num = (v) => {
  if (v == null) return null;
  let s = String(v).trim();
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || /-$/.test(s) || /\bDR\b/i.test(s);
  s = s.replace(/[()\s]|CR|DR/gi, '').replace(/-$/, '');
  // 1.234,56 (comma decimals) vs 1,234.56
  // A comma with one or two digits after it is a decimal point (1.234,56 or 25,50).
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg && n > 0 ? -n : n;
};

/** A date in YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY or "12 Nov 2026". */
export function parseDate(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return new Date(Date.UTC(y, +m[2] - 1, +m[1])); }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t);
}

const find = (headers, words) => headers.findIndex((h) => words.some((w) => h.includes(w)));

/**
 * Lines from a statement CSV: [{ date, description, reference, amount }],
 * amount signed (money in positive). Throws a plain message if the columns
 * cannot be found.
 */
export function parseStatementCsv(text) {
  const rows = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!rows.length) throw new Error('The file is empty');
  const sep = (rows[0].match(/;/g) || []).length > (rows[0].match(/,/g) || []).length ? ';' : ',';
  // The header is the first row that names a date column.
  const headerAt = rows.findIndex((r) => /date/i.test(r));
  if (headerAt < 0) throw new Error('No header row with a "Date" column was found');
  const headers = splitCsvLine(rows[headerAt], sep).map((h) => h.toLowerCase());
  const iDate = find(headers, ['value date', 'date']);
  const iDesc = find(headers, ['description', 'narration', 'details', 'particulars', 'memo']);
  const iRef = find(headers, ['reference', 'ref', 'cheque']);
  const iAmt = find(headers, ['amount']);
  const iIn = find(headers, ['credit', 'deposit', 'money in', 'paid in']);
  const iOut = find(headers, ['debit', 'withdrawal', 'money out', 'paid out']);
  if (iDate < 0 || (iAmt < 0 && iIn < 0 && iOut < 0)) throw new Error('Need a Date column and an Amount column (or Debit and Credit columns)');
  const out = [];
  for (const r of rows.slice(headerAt + 1)) {
    const c = splitCsvLine(r, sep);
    const date = parseDate(c[iDate]);
    if (!date) continue;
    let amount = null;
    if (iIn >= 0 || iOut >= 0) {
      const inV = iIn >= 0 ? num(c[iIn]) : null;
      const outV = iOut >= 0 ? num(c[iOut]) : null;
      if (inV) amount = Math.abs(inV); else if (outV) amount = -Math.abs(outV);
    }
    if (amount == null && iAmt >= 0) amount = num(c[iAmt]);
    if (!amount) continue;
    out.push({ date, description: iDesc >= 0 ? c[iDesc] : '', reference: iRef >= 0 ? c[iRef] : '', amount: Math.round(amount * 100) / 100 });
  }
  if (!out.length) throw new Error('No statement lines with a date and an amount were found');
  return out;
}

/**
 * Match statement lines to movements (pure). Same signed amount and a date
 * within `days`; the nearest date wins and each movement is used once.
 * Returns { matched: [{ line, item }], unmatched: [line] }.
 */
export function matchStatement(lines, items, days = 5) {
  const free = new Set(items.map((i) => i.id));
  const matched = [];
  const unmatched = [];
  const win = days * 864e5;
  for (const line of lines) {
    const t = new Date(line.date).getTime();
    let best = null;
    for (const i of items) {
      if (!free.has(i.id) || Math.abs(Number(i.signed) - line.amount) > 0.005) continue;
      const gap = Math.abs(new Date(i.txnDate).getTime() - t);
      if (gap > win) continue;
      if (!best || gap < best.gap) best = { item: i, gap };
    }
    if (best) { free.delete(best.item.id); matched.push({ line, item: best.item }); } else unmatched.push(line);
  }
  return { matched, unmatched };
}

/** A file's text (FileReader where Blob.text is missing). */
export function readText(file) {
  if (typeof file?.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsText(file);
  });
}
