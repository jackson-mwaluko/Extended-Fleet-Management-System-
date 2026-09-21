import ExcelJS from 'exceljs';
import { buildTemplateWorkbook } from './importWorkbook.service.js';

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\*/g, '').replace(/[^a-z0-9]/g, '');

export const DRIVER_IMPORT_SPEC = [
  { key: 'truck', header: 'Truck', required: true, example: 'T123ABC', aliases: ['registration', 'reg', 'vehicleregistration'] },
  { key: 'trailer', header: 'Trailer', example: 'TRL101AA', aliases: ['trailernumber', 'trailereg'] },
  { key: 'firstName', header: 'First Name', required: true, aliases: ['firstname', 'first', 'givenname', 'fname'] },
  { key: 'lastName', header: 'Last Name', required: true, aliases: ['lastname', 'last', 'surname', 'familyname', 'lname'] },
  { key: 'phone', header: 'Phone', aliases: ['mobile', 'phonenumber', 'mobilenumber', 'tel', 'telephone', 'contact'] },
];

export const RESERVE_IMPORT_SPEC = [
  { key: 'firstName', header: 'First Name', required: true, aliases: ['firstname', 'first', 'givenname', 'fname'] },
  { key: 'lastName', header: 'Last Name', required: true, aliases: ['lastname', 'last', 'surname', 'familyname', 'lname'] },
  { key: 'phone', header: 'Phone', required: true, aliases: ['mobile', 'phonenumber', 'mobilenumber', 'tel', 'telephone', 'contact'] },
];

export const STAFF_IMPORT_SPEC = [
  { key: 'firstName', header: 'First Name', required: true, aliases: ['firstname', 'first', 'givenname', 'fname'] },
  { key: 'lastName', header: 'Last Name', required: true, aliases: ['lastname', 'last', 'surname', 'familyname', 'lname'] },
  { key: 'email', header: 'Email', required: true, aliases: ['emailaddress', 'mail'] },
  { key: 'role', header: 'Role', aliases: ['userrole'] },
  { key: 'jobTitle', header: 'Job Title', aliases: ['jobtitle', 'title', 'position'] },
  { key: 'phone', header: 'Phone', aliases: ['mobile', 'phonenumber', 'mobilenumber', 'tel', 'telephone', 'contact'] },
  { key: 'department', header: 'Department', aliases: ['dept'] },
];

export function specForKind(kind) {
  if (kind === 'reserve') return RESERVE_IMPORT_SPEC;
  if (kind === 'drivers') return DRIVER_IMPORT_SPEC;
  return STAFF_IMPORT_SPEC;
}

function cellText(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') return String(value.text ?? value.result ?? value.hyperlink ?? '').trim();
  return String(value).trim();
}

function matchSpecColumn(headerText, spec) {
  const h = norm(headerText);
  if (!h) return null;
  return spec.find((c) => norm(c.header) === h || norm(c.key) === h || (c.aliases || []).some((alias) => norm(alias) === h)) || null;
}

function mapHeaderCells(cells, spec) {
  const colByKey = {};
  cells.forEach((text, idx) => {
    const match = matchSpecColumn(text, spec);
    if (match) colByKey[match.key] = idx;
  });
  return colByKey;
}

function countHeaderMatches(cells, spec) {
  return cells.reduce((n, text) => (matchSpecColumn(text, spec) ? n + 1 : n), 0);
}

function parseDelimitedText(text) {
  const sample = text.slice(0, 4000);
  const counts = { ',': (sample.match(/,/g) || []).length, ';': (sample.match(/;/g) || []).length, '\t': (sample.match(/\t/g) || []).length };
  const delimiter = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] || ',';

  const rows = [];
  let field = '';
  let record = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delimiter) { record.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      if (field !== '' || record.length) { record.push(field); rows.push(record); record = []; field = ''; }
    } else field += ch;
  }
  if (field !== '' || record.length) { record.push(field); rows.push(record); }
  return rows.map((r) => r.map((c) => String(c ?? '').trim().replace(/^\uFEFF/, '')));
}

function rowsFromMatrix(matrix, spec) {
  if (!matrix.length) return { rows: [], errors: ['The file is empty'] };

  let headerIndex = 0;
  let bestMatches = 0;
  for (let i = 0; i < Math.min(matrix.length, 20); i += 1) {
    const matches = countHeaderMatches(matrix[i], spec);
    if (matches > bestMatches) { bestMatches = matches; headerIndex = i; }
  }
  if (bestMatches < 2) {
    return { rows: [], errors: [`Could not find column headers. Expected: ${spec.filter((c) => c.required).map((c) => c.header).join(', ')}`] };
  }

  const colByKey = mapHeaderCells(matrix[headerIndex], spec);
  const missing = spec.filter((c) => c.required && !(c.key in colByKey));
  if (missing.length) {
    return { rows: [], errors: [`Missing required column(s): ${missing.map((m) => m.header).join(', ')}`] };
  }

  const rows = [];
  const errors = [];
  for (let r = headerIndex + 1; r < matrix.length; r += 1) {
    const line = matrix[r];
    const obj = {};
    let empty = true;
    for (const c of spec) {
      const idx = colByKey[c.key];
      const v = idx == null ? '' : cellText(line[idx]);
      if (v !== '') empty = false;
      obj[c.key] = v;
    }
    if (empty) continue;
    const missingRequired = spec.filter((c) => c.required && !obj[c.key]).map((c) => c.header);
    if (missingRequired.length) errors.push(`Row ${r + 1}: missing ${missingRequired.join(', ')}`);
    else rows.push({ __row: r + 1, ...obj });
  }
  return { rows, errors };
}

export async function parseUserImportFile(buffer, kind, filename = '') {
  const spec = specForKind(kind);
  const lower = String(filename).toLowerCase();
  const isCsv = lower.endsWith('.csv') || lower.endsWith('.txt');

  if (isCsv) {
    const text = buffer.toString('utf8');
    return rowsFromMatrix(parseDelimitedText(text), spec);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], errors: ['The file has no worksheets'] };

  const matrix = [];
  const colCount = Math.max(ws.columnCount || 0, ws.actualColumnCount || 0, 12);
  for (let r = 1; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const cells = [];
    for (let c = 1; c <= colCount; c += 1) cells.push(cellText(row.getCell(c).value));
    matrix.push(cells);
  }
  return rowsFromMatrix(matrix, spec);
}

export async function buildUserImportTemplate({ kind, companyName, brand }) {
  const spec = specForKind(kind);
  const titles = { drivers: 'Drivers', reserve: 'Reserve Drivers', staff: 'Staff' };
  return buildTemplateWorkbook({
    title: titles[kind] || 'Users',
    spec,
    brand,
    companyName,
    instructions: [
      kind === 'reserve'
        ? 'Reserve drivers are imported with name and phone only — assign trucks later.'
        : kind === 'drivers'
          ? 'Truck registration becomes the driver login ID. The truck must already exist in Fleet.'
          : 'Staff are imported under your selected company. Email must be unique.',
      'Delete the grey example row before importing, or overwrite it.',
      'You can upload this .xlsx file directly — no need to convert to CSV.',
    ],
  });
}
