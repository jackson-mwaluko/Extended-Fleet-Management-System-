import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { buildTemplateWorkbook, parseSheetRows } from '../src/services/hr/bulkImport.service.js';

const SPEC = [
  { key: 'name', header: 'Name', required: true, example: 'Amina' },
  { key: 'type', header: 'Type', example: 'SUPPLIER' },
  { key: 'amount', header: 'Amount', example: '100' },
];

async function toBuffer(wb) { return wb.xlsx.writeBuffer(); }

describe('Bulk import template + parser', () => {
  it('builds a template whose example row round-trips back through the parser', async () => {
    const wb = await buildTemplateWorkbook({ title: 'Test', spec: SPEC, brand: { primary: '123456' }, companyName: 'Acme' });
    const buf = await toBuffer(wb);
    const { rows, errors } = await parseSheetRows(buf, SPEC);
    expect(errors).toHaveLength(0);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Amina');
    expect(rows[0].type).toBe('SUPPLIER');
  });

  it('matches headers ignoring case/space/punctuation and the required "*" suffix', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S');
    ws.addRow(['  name *', 'TYPE', 'Amount']);
    ws.addRow(['Juma Co', 'supplier', '250']);
    const { rows, errors } = await parseSheetRows(await toBuffer(wb), SPEC);
    expect(errors).toHaveLength(0);
    expect(rows[0].name).toBe('Juma Co');
    expect(rows[0].amount).toBe('250');
  });

  it('reports a missing required column', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S');
    ws.addRow(['Type', 'Amount']); // no Name
    ws.addRow(['supplier', '250']);
    const { rows, errors } = await parseSheetRows(await toBuffer(wb), SPEC);
    expect(rows).toHaveLength(0);
    expect(errors[0]).toMatch(/Name/);
  });

  it('flags a row missing a required value and skips blank rows', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S');
    ws.addRow(['Name', 'Type', 'Amount']);
    ws.addRow(['', 'supplier', '250']); // missing name
    ws.addRow(['', '', '']);            // blank → skipped
    ws.addRow(['Good Ltd', 'customer', '10']);
    const { rows, errors } = await parseSheetRows(await toBuffer(wb), SPEC);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Good Ltd');
    expect(errors.some((e) => /missing/i.test(e))).toBe(true);
  });

  it('finds the sheet matching this spec in a multi-tab workbook and ignores the rest', async () => {
    const OTHER_SPEC = [
      { key: 'name', header: 'Name', required: true, example: 'Amina' },
      { key: 'other', header: 'Other Column', example: 'x' },
    ];
    const wb = new ExcelJS.Workbook();
    const cover = wb.addWorksheet('Read Me');
    cover.addRow(['Instructions go here']);
    const decoy = wb.addWorksheet('Other'); // also has a required "Name" column, but fewer matching columns overall
    decoy.addRow(['Name', 'Other Column']);
    decoy.addRow(['Decoy Co', 'x']);
    const target = wb.addWorksheet('Target');
    target.addRow(['Name', 'Type', 'Amount']);
    target.addRow(['Real Co', 'supplier', '250']);

    const { rows, errors } = await parseSheetRows(await toBuffer(wb), SPEC);
    expect(errors).toHaveLength(0);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Real Co');
    expect(rows[0].amount).toBe('250');

    // Sanity: the decoy sheet is indeed a valid match for a different spec.
    const { rows: decoyRows } = await parseSheetRows(await toBuffer(wb), OTHER_SPEC);
    expect(decoyRows).toHaveLength(1);
    expect(decoyRows[0].name).toBe('Decoy Co');
  });

  it('reports missing required column(s) when no sheet in the workbook matches', async () => {
    const wb = new ExcelJS.Workbook();
    const ws1 = wb.addWorksheet('Read Me');
    ws1.addRow(['Just some notes']);
    const ws2 = wb.addWorksheet('Unrelated');
    ws2.addRow(['Type', 'Amount']);
    ws2.addRow(['supplier', '250']);
    const { rows, errors } = await parseSheetRows(await toBuffer(wb), SPEC);
    expect(rows).toHaveLength(0);
    expect(errors[0]).toMatch(/Name/);
  });
});
