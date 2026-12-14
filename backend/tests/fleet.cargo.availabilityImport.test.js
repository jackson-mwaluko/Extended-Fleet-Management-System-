import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: Object.fromEntries(
  ['client', 'clientAlias', 'cargoType', 'location', 'vehicle', 'trailer', 'driverProfile', 'trip', 'cargoImportBatch', 'cargoImportBatchRow']
    .map(name => [name, { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() }]),
) }));
vi.mock('../src/services/importWorkbook.service.js', () => ({ parseSheetRows: vi.fn() }));
vi.mock('../src/services/fleet/cargoTruckFrequency.service.js', () => ({ buildTruckActivityIndex: vi.fn(), annotateImportPreview: vi.fn() }));
vi.mock('../src/services/fleet/cargoSettings.service.js', () => ({ getFleetCargoSettings: vi.fn().mockResolvedValue({ defaultCurrency: 'USD' }) }));
vi.mock('../src/services/fleet/reference.js', () => ({ cleanShipmentNumber: (v) => (String(v ?? '').trim().toUpperCase() || null), assertShipmentNumberFree: vi.fn(async () => {}), nextTripNumber: vi.fn().mockResolvedValue('NEW'), nextShipmentNumber: vi.fn().mockResolvedValue('NEW-SHIP') }));
vi.mock('../src/services/fleet/cargoRate.service.js', () => ({ resolveRateForTrip: vi.fn().mockResolvedValue({ rate: 1, rateBasis: 'PER_TON', currency: 'USD' }) }));
import prisma from '../src/config/prisma.js';
import { parseSheetRows } from '../src/services/importWorkbook.service.js';
import { runCargoImport } from '../src/services/fleet/cargoImport.service.js';

const row = { __row: 2, truckRegistration: 'T123ABC', loadingDate: '2026-09-10', actualTonnage: 30, containerSize: 'LOOSE', rate: 1 };
const args = { buffer: Buffer.from(''), kind: 'loading', companyId: 'c1', actor: { id: 'u1' }, dryRun: true };
beforeEach(() => {
  vi.clearAllMocks();
  for (const model of Object.values(prisma)) if (model.findMany) {
    model.findMany.mockResolvedValue([]);
    model.findFirst.mockResolvedValue(null);
  }
  prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T123ABC' }]);
  parseSheetRows.mockResolvedValue({ rows: [row], errors: [] });
});

it('excludes a loading row whose truck is still in a delivered trip', async () => {
  prisma.trip.findFirst.mockResolvedValue({ id: 't1', number: 'ABC', status: 'DELIVERED', vehicleId: 'v1' });
  const result = await runCargoImport(args);
  expect(result.preview[0]).toMatchObject({ include: false, status: 'invalid', message: expect.stringContaining('still in trip ABC') });
});

it('rejects multiple rows for the same truck even with the same driver', async () => {
  parseSheetRows.mockResolvedValue({ rows: [row, { ...row, __row: 3 }], errors: [] });
  const result = await runCargoImport(args);
  expect(result.preview).toHaveLength(2);
  expect(result.preview.every(r => !r.include && r.status === 'invalid')).toBe(true);
});

it('rechecks at commit and reports the trip created after preview', async () => {
  // A new shipment needs a trailer and a driver; this row has both, so it passes preview and meets the commit re-check.
  parseSheetRows.mockResolvedValue({ rows: [{ ...row, trailerRegistration: 'TR123', driverName: 'Juma Ali' }], errors: [] });
  prisma.trailer.findMany.mockResolvedValue([{ id: 'tr1', registrationNumber: 'TR123' }]);
  prisma.driverProfile.findMany.mockResolvedValue([{ id: 'd1', operationalName: 'Juma Ali' }]);
  const tx = { $executeRaw: vi.fn(), trip: { findFirst: vi.fn().mockResolvedValue({ id: 'other', number: 'ABC', status: 'LOADED', vehicleId: 'v1' }), create: vi.fn() } };
  prisma.$transaction = vi.fn(fn => fn(tx));
  prisma.cargoImportBatch.create.mockResolvedValue({ id: 'batch1', rows: [{ id: 'row1', rowNumber: 2 }] });
  prisma.cargoImportBatch.update.mockResolvedValue({});
  const result = await runCargoImport({ ...args, dryRun: false });
  expect(result.created).toBe(0);
  expect(result.errors.join(' ')).toContain('still in trip ABC');
  expect(tx.trip.create).not.toHaveBeenCalled();
});
