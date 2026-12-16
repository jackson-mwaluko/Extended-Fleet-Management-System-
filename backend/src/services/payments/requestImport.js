/*
 * Bulk payment schedules from Excel (.xlsx) or CSV: one row per beneficiary.
 * The header row names the columns (any order, case and spacing ignored, a
 * few common aliases accepted). Rows become request lines for the form to
 * show, check and edit; nothing is saved here.
 */
import ExcelJS from 'exceljs';
import ApiError from '../../utils/ApiError.js';

export const COLUMNS = [
  ['beneficiaryName', 'Beneficiary', ['beneficiary', 'name', 'payee', 'beneficiary name']],
  ['paymentMethod', 'Method', ['method', 'payment method']],
  ['chargeCodes', 'Charge codes', ['charge codes', 'charge code', 'charges']],
  ['purpose', 'Purpose', ['purpose', 'description', 'narration', 'for']],
  ['bankName', 'Bank', ['bank', 'bank name']],
  ['branchName', 'Branch', ['branch']],
  ['accountName', 'Account name', ['account name']],
  ['accountNumber', 'Account number', ['account number', 'account no', 'account']],
  ['swiftCode', 'SWIFT', ['swift', 'swift code', 'bic']],
  ['iban', 'IBAN', ['iban']],
  ['country', 'Country', ['country']],
  ['mobileNetwork', 'Network', ['network', 'mobile network', 'operator']],
  ['mobileNumber', 'Mobile number', ['mobile', 'mobile number', 'phone', 'msisdn']],
  ['chequePayee', 'Cheque payee', ['cheque payee', 'payable to']],
  ['cardReference', 'Card', ['card', 'card reference']],
  ['reference', 'Reference', ['reference', 'ref']],
];
const METHOD_ALIASES = {
  BANK: 'BANK_TRANSFER', 'BANK TRANSFER': 'BANK_TRANSFER', EFT: 'BANK_TRANSFER', RTGS: 'BANK_TRANSFER', MOBILE: 'MOBILE_MONEY', 'MOBILE MONEY': 'MOBILE_MONEY', MPESA: 'MOBILE_MONEY', 'M-PESA': 'MOBILE_MONEY',
  CASH: 'CASH', CHEQUE: 'CHEQUE', CHECK: 'CHEQUE', CARD: 'CORPORATE_CARD', 'CORPORATE CARD': 'CORPORATE_CARD', INTERNAL: 'INTERNAL_TRANSFER', 'INTERNAL TRANSFER': 'INTERNAL_TRANSFER',
  INTERNATIONAL: 'INTERNATIONAL_TRANSFER', 'INTERNATIONAL TRANSFER': 'INTERNATIONAL_TRANSFER', SWIFT: 'INTERNATIONAL_TRANSFER',
};
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/[_\s]+/g, ' ');

/** Split CSV text into rows (quotes, commas or semicolons) (pure). */
export function parseCsv(textIn) {
  const textStr = String(textIn || '').replace(/^﻿/, '');
  const firstLine = textStr.split(/\r?\n/)[0] || '';
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < textStr.length; i += 1) {
    const ch = textStr[i];
    if (quoted) {
      if (ch === '"' && textStr[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && textStr[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/** Rows (first = header) to request lines (pure). */
export function rowsToLines(rows) {
  if (!rows.length) throw ApiError.badRequest('The file is empty.');
  const header = rows[0].map(norm);
  const col = {};
  for (const [field, , aliases] of COLUMNS) {
    const i = header.findIndex((h) => aliases.includes(h) || h === norm(field));
    if (i >= 0) col[field] = i;
  }
  if (col.beneficiaryName == null || col.chargeCodes == null) throw ApiError.badRequest('The first row must include Beneficiary and Charge codes.');
  return rows.slice(1).map((r) => {
    const line = {};
    for (const [field, i] of Object.entries(col)) line[field] = String(r[i] ?? '').trim();
    line.chargeCodes = line.chargeCodes.split(/[;,|]/).map((code) => code.trim()).filter(Boolean);
    if (line.paymentMethod) line.paymentMethod = METHOD_ALIASES[line.paymentMethod.toUpperCase()] || line.paymentMethod.toUpperCase().replace(/\s+/g, '_');
    return line;
  });
}

/** Read an uploaded .xlsx or .csv into request lines. */
export async function importLines(file) {
  if (!file?.buffer) throw ApiError.badRequest('Choose the Excel or CSV file.');
  const name = String(file.originalname || '').toLowerCase();
  if (name.endsWith('.csv') || file.mimetype === 'text/csv') return rowsToLines(parseCsv(file.buffer.toString('utf8')));
  if (!name.endsWith('.xlsx')) throw ApiError.badRequest('Use an Excel (.xlsx) or CSV file.');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(file.buffer); } catch { throw ApiError.badRequest('The Excel file could not be read.'); }
  const ws = wb.worksheets[0];
  if (!ws) throw ApiError.badRequest('The workbook has no sheet.');
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells = [];
    for (let c = 1; c <= ws.columnCount; c += 1) {
      const v = row.getCell(c).value;
      cells.push(v && typeof v === 'object' ? (v.text ?? v.result ?? v.richText?.map((t) => t.text).join('') ?? '') : (v ?? ''));
    }
    rows.push(cells);
  });
  return rowsToLines(rows);
}

/** The template: the header row and two example rows. */
export async function templateXlsx() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Payments');
  ws.addRow(COLUMNS.map(([, label]) => label));
  ws.addRow(['Asha Juma', 'Bank transfer', 'TRIP-ALLOWANCE;TOLL', 'Trip allowance December', 'NMB', 'Mbeya', 'Asha Juma', '20110012345', '', '', '', '', '', '', '', 'TRP-0042']);
  ws.addRow(['Peter Mushi', 'Mobile money', 'FUEL-TOPUP', 'Fuel top-up', '', '', 'Peter Mushi', '', '', '', '', 'M-Pesa', '0754123456', '', '', '']);
  ws.getCell('C1').note = 'Replace the examples with your company’s saved payment charge codes. Separate multiple codes with a semicolon.';
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c) => { c.width = 18; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
