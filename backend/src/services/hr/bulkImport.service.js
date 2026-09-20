import ExcelJS from 'exceljs';

// Generic Excel helpers for bulk upload. A "spec" describes the columns of a
// template: { key, header, required, example, note }. The same spec drives both
// the downloadable template and the parser, so they never drift apart.

export async function buildTemplateWorkbook({ title, spec, brand, companyName, instructions = [], includeNotesSheet = true }) {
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
    cell.value = c.header + (c.required ? ' *' : '');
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

// Parse an uploaded workbook buffer into an array of row objects keyed by spec.key.
// Matches columns by header text (case/space/punctuation-insensitive), tolerant
// of the trailing " *" the template adds to required headers.
export async function parseSheetRows(buffer, spec) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  if (!wb.worksheets.length) return { rows: [], errors: ['The file has no worksheets'] };

  const norm = (s) => String(s || '').trim().toLowerCase().replace(/\*/g, '').replace(/[^a-z0-9]/g, '');
  const matchSheet = (ws) => {
    const colByKey = {};
    ws.getRow(1).eachCell((cell, col) => {
      const h = norm(cell.value);
      const match = spec.find((c) => norm(c.header) === h || norm(c.key) === h || (c.aliases || []).some((alias) => norm(alias) === h));
      if (match) colByKey[match.key] = col;
    });
    return { colByKey, missing: spec.filter((c) => c.required && !(c.key in colByKey)), matched: Object.keys(colByKey).length };
  };

  // A workbook can carry several tabs (e.g. the fleet "all-in-one" sample:
  // Read Me, Trucks, Trailers, Complete Sets, Trips). Pick the sheet that
  // actually fits THIS import — every required column present, and the most
  // columns matched overall — instead of always reading the first tab. Every
  // other sheet in the workbook is simply ignored.
  let best = null;
  for (const ws of wb.worksheets) {
    const candidate = matchSheet(ws);
    if (candidate.missing.length) continue;
    if (!best || candidate.matched > best.matched) best = { ws, ...candidate };
  }

  if (!best) {
    const { missing } = matchSheet(wb.worksheets[0]);
    return { rows: [], errors: [`Missing required column(s): ${missing.map((m) => m.header).join(', ')}`] };
  }

  const { ws, colByKey } = best;
  const rows = [];
  const errors = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const obj = {};
    let empty = true;
    for (const c of spec) {
      const col = colByKey[c.key];
      let v = col ? row.getCell(col).value : null;
      if (v && typeof v === 'object') v = v.text ?? v.result ?? v.hyperlink ?? (v instanceof Date ? v : ''); // rich text / formula / date
      v = v == null ? '' : (v instanceof Date ? v : String(v).trim());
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

export default { buildTemplateWorkbook, parseSheetRows };
