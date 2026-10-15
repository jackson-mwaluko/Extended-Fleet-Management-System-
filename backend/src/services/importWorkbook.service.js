import ExcelJS from 'exceljs';

// Generic Excel helpers for bulk upload. A "spec" describes the columns of a
// template: { key, header, required, example, note }. The same spec drives both
// the downloadable template and the parser, so they never drift apart.

export async function buildTemplateWorkbook({
  title, spec, brand, companyName, instructions = [], includeNotesSheet = false, markRequired = true,
}) {
  const primaryArgb = `FF${(brand?.primary || '4F46E5').replace('#', '').toUpperCase()}`;
  const wb = new ExcelJS.Workbook();
  wb.creator = companyName || 'FleetOps';

  const ws = wb.addWorksheet('Template', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = spec.map((c) => ({
    key: c.key,
    width: c.width ?? Math.min(16, Math.max(10, String(c.header || '').length + 2)),
  }));

  // Header row styled with the brand colour.
  const header = ws.getRow(1);
  spec.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.header + (c.required && markRequired ? ' *' : '');
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: primaryArgb } };
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  header.height = 20;

  // One example row so users see the expected format.
  const sample = ws.addRow(Object.fromEntries(spec.map((c) => [c.key, c.example ?? ''])));
  sample.eachCell((cell) => {
    cell.alignment = { vertical: 'middle', horizontal: cell.value instanceof Date || /^\d{4}-\d{2}-\d{2}$/.test(String(cell.value || '')) ? 'center' : 'left' };
  });

  if (includeNotesSheet) {
    // A notes sheet documenting each column + any allowed values.
    const notes = wb.addWorksheet('Instructions');
    notes.columns = [{ header: 'Column', key: 'col', width: 26 }, { header: 'Required', key: 'req', width: 12 }, { header: 'Notes', key: 'note', width: 70 }];
    notes.getRow(1).font = { bold: true };
    spec.forEach((c) => notes.addRow({ col: c.header, req: c.required ? 'Yes' : 'No', note: c.note || '' }));
    if (instructions.length) { notes.addRow({}); instructions.forEach((line) => notes.addRow({ col: '', req: '', note: line })); }
  }

  return wb;
}

const normHeader = (s) => String(s || '').trim().toLowerCase().replace(/\*/g, '').replace(/[^a-z0-9]/g, '');

export function cellText(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') return String(value.text ?? value.result ?? value.hyperlink ?? '').trim();
  return String(value).trim();
}

/** Prefer exact header labels over aliases so columns like "Registration" map to chassis, not truck. */
export function matchSpecColumn(headerText, spec) {
  const h = normHeader(headerText);
  if (!h) return null;
  const exact = spec.find((c) => normHeader(c.header) === h);
  if (exact) return exact;
  return spec.find((c) => normHeader(c.key) === h || (c.aliases || []).some((alias) => normHeader(alias) === h)) || null;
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
  for (let i = 0; i < Math.min(matrix.length, 25); i += 1) {
    const matches = matrix[i].reduce((n, text) => (matchSpecColumn(text, spec) ? n + 1 : n), 0);
    if (matches > bestMatches) { bestMatches = matches; headerIndex = i; }
  }

  const headerCells = matrix[headerIndex] || [];
  const colByKey = {};
  headerCells.forEach((text, idx) => {
    const match = matchSpecColumn(text, spec);
    if (match) colByKey[match.key] = idx;
  });

  const missing = spec.filter((c) => c.required && !(c.key in colByKey));
  if (missing.length) {
    return { rows: [], errors: [`Missing required column(s): ${missing.map((m) => m.header).join(', ')}. Found headers: ${headerCells.filter(Boolean).slice(0, 8).join(', ') || '(none)'}`] };
  }
  if (bestMatches < 1) {
    return { rows: [], errors: [`Could not find column headers. Required: ${spec.filter((c) => c.required).map((c) => c.header).join(', ')}`] };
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
    const rowErrors = spec.filter((c) => c.required && !obj[c.key]).map((c) => c.header);
    if (rowErrors.length) errors.push(`Row ${r + 1}: missing ${rowErrors.join(', ')}`);
    else rows.push({ __row: r + 1, ...obj });
  }
  return { rows, errors };
}

function matchWorksheetHeader(ws, spec, headerRowNum) {
  const colByKey = {};
  ws.getRow(headerRowNum).eachCell({ includeEmpty: false }, (cell, col) => {
    const match = matchSpecColumn(cell.value, spec);
    if (match) colByKey[match.key] = col;
  });
  return {
    colByKey,
    missing: spec.filter((c) => c.required && !(c.key in colByKey)),
    matched: Object.keys(colByKey).length,
    headerRowNum,
  };
}

function worksheetLastDataRow(ws, headerRowNum, colByKey, spec) {
  const anchorCol = colByKey[spec.find((c) => c.required)?.key] || Object.values(colByKey)[0];
  let last = headerRowNum;
  const limit = Math.max(ws.rowCount || 0, ws.actualRowCount || 0, headerRowNum + 5000);
  for (let r = headerRowNum + 1; r <= limit; r += 1) {
    const row = ws.getRow(r);
    let empty = true;
    for (const col of Object.values(colByKey)) {
      const v = cellText(row.getCell(col).value);
      if (v !== '') { empty = false; break; }
    }
    if (!empty) last = r;
    else if (r > last + 50) break;
  }
  return last;
}

// Parse an uploaded workbook buffer into an array of row objects keyed by spec.key.
export async function parseSheetRows(buffer, spec, options = {}) {
  const filename = String(options.filename || '').toLowerCase();
  if (filename.endsWith('.csv') || filename.endsWith('.txt')) {
    const text = buffer.toString('utf8');
    return rowsFromMatrix(parseDelimitedText(text), spec);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  if (!wb.worksheets.length) return { rows: [], errors: ['The file has no worksheets'] };

  let best = null;
  for (const ws of wb.worksheets) {
    for (let headerRowNum = 1; headerRowNum <= Math.min(15, ws.rowCount || 15); headerRowNum += 1) {
      const candidate = matchWorksheetHeader(ws, spec, headerRowNum);
      if (candidate.missing.length) continue;
      if (!best || candidate.matched > best.matched) best = { ws, ...candidate };
    }
  }

  if (!best) {
    const fallback = matchWorksheetHeader(wb.worksheets[0], spec, 1);
    return { rows: [], errors: [`Missing required column(s): ${fallback.missing.map((m) => m.header).join(', ')}`] };
  }

  const { ws, colByKey, headerRowNum } = best;
  const lastRow = worksheetLastDataRow(ws, headerRowNum, colByKey, spec);
  const rows = [];
  const errors = [];
  for (let r = headerRowNum + 1; r <= lastRow; r += 1) {
    const row = ws.getRow(r);
    const obj = {};
    let empty = true;
    for (const c of spec) {
      const col = colByKey[c.key];
      const v = col ? cellText(row.getCell(col).value) : '';
      if (v !== '') empty = false;
      obj[c.key] = v;
    }
    if (empty) continue;
    const rowErrors = spec.filter((c) => c.required && !obj[c.key]).map((c) => c.header);
    if (rowErrors.length) errors.push(`Row ${r}: missing ${rowErrors.join(', ')}`);
    else rows.push({ __row: r, ...obj });
  }
  return { rows, errors };
}

export default { buildTemplateWorkbook, parseSheetRows, matchSpecColumn, cellText };
