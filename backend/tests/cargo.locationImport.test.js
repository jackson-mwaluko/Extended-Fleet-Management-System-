import { describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';

const db = vi.hoisted(() => ({
  location: {
    findMany: vi.fn(async () => [{ name: 'TUNDUMA', country: 'TANZANIA' }]),
    create: vi.fn(async ({ data }) => ({ id: `loc-${data.name}`, ...data })),
  },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/utils/companyScope.js', () => ({ resolveWriteCompanyId: async () => 'c1' }));
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetScopeWhere: async () => ({}), canAccessFleetCompany: async () => true }));
const { importLocations, locationTypeOf } = await import('../src/controllers/fleet/cargoMasterController.js');

async function sheet(rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Template');
  ws.addRow(['Location Name *', 'Country', 'Type']);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const run = async (buffer) => {
  let out; let error;
  await importLocations(
    { user: { id: 'u1' }, body: {}, actingCompanyId: 'c1', file: { buffer, originalname: 'locations.xlsx' } },
    { json: (b) => { out = b; } },
    (e) => { error = e; },
  );
  if (error) throw error;
  return out.data;
};

describe('importing cargo locations in bulk', () => {
  it('reads the type however people write it', () => {
    expect(['Loading point', 'offloading', 'Offloading Point', '', 'both', 'destination', 'somewhere'].map(locationTypeOf))
      .toEqual(['LOADING_POINT', 'OFFLOADING_POINT', 'OFFLOADING_POINT', 'BOTH', 'BOTH', 'OFFLOADING_POINT', null]);
  });

  it('adds the new ones, skips what is already there, and says what was wrong', async () => {
    const data = await run(await sheet([
      ['DAR ES SALAAM PORT', 'TANZANIA', 'Both'], // the template's sample row
      ['Ndola', 'Zambia', 'Offloading point'],
      ['tunduma', 'Tanzania', ''], // already listed
      ['Ndola', 'Zambia', 'Both'], // twice in the file
      ['Kasumbalesa', 'DRC', 'sideways'],
      ['Mbeya', '', 'loading'],
    ]));
    expect(data.created.map((l) => [l.name, l.country, l.type])).toEqual([
      ['NDOLA', 'ZAMBIA', 'OFFLOADING_POINT'],
      ['MBEYA', null, 'LOADING_POINT'],
    ]);
    expect(data.skippedCount).toBe(3);
    expect(data.errors).toEqual([expect.stringMatching(/type "sideways"/)]);
    expect(db.location.create).toHaveBeenCalledWith({ data: expect.objectContaining({ companyId: 'c1', createdById: 'u1' }) });
  });
});
