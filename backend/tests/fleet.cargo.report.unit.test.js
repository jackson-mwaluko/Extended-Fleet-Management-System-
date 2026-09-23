import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: Object.fromEntries(
  ['trip', 'client', 'cargoType', 'vehicle', 'trailer', 'driverProfile', 'cargoImportBatchRow']
    .map((key) => [key, { findMany: vi.fn().mockResolvedValue([]) }]),
) }));
vi.mock('../src/services/fleet/cargoTruckFrequency.service.js', () => ({
  buildRepeatTrucksReport: vi.fn(), buildTruckActivityIndex: vi.fn().mockResolvedValue(null),
  monthKey: () => '2026-09', truckMonthCounts: vi.fn(),
}));
import prisma from '../src/config/prisma.js';
import { buildLoadingReport, buildOffloadingReport } from '../src/services/fleet/cargoReport.service.js';
import { buildListWorkbook } from '../src/utils/exporter.js';
import ExcelJS from 'exceljs';

const trip = {
  id: 't1', companyId: 'c1', shipmentNumber: 'S1', direction: 'SB', status: 'OFFLOADED',
  cargoDescription: 'Copper', offloadingPoint: 'Lusaka', sealNumber: 'SEAL',
  loadingRecords: [{ loadedAt: '2026-09-20', actualTonnage: 0, location: 'Dar', expectedRevenue: 123 }],
  offloadingRecords: [{ offloadedDate: '2026-09-23' }],
};
beforeEach(() => {
  vi.clearAllMocks();
  for (const model of Object.values(prisma)) model.findMany.mockResolvedValue([]);
  prisma.trip.findMany.mockResolvedValue([trip]);
});
describe('offloading report', () => {
  const delivery = {
    ...trip, containerSize: 'LOOSE', rateBasis: 'PER_TON', rate: 100, expectedRevenue: 3200,
    loadingRecords: [{ loadedAt: '2026-09-20', actualTonnage: 32, location: 'Dar' }],
    offloadingRecords: [{ offloadedDate: '2026-09-23', offloadedTonnes: 31.5, varianceTonnage: 99 }],
  };
  it('shows delivered tonnes, calculated difference, TAT and actual revenue in screen/export order', async () => {
    prisma.trip.findMany.mockResolvedValue([delivery]);
    const report = await buildOffloadingReport({ companyId: 'c1' });
    expect(report.columns.slice(0, 10).map((c) => c.header)).toEqual([
      'Truck number', 'Client', 'Route', 'Direction', 'TAT', 'Tonnage', 'Date', 'Status', 'Ton difference', 'Actual revenue',
    ]);
    expect(report.rows[0]).toMatchObject({ id: 't1', route: 'Dar → Lusaka', direction: 'SN',
      deliveredTonnage: '31.5', loadedTonnage: '32', varianceTonnage: '0.5', tat: 3, actualRevenue: '3,150' });
    const workbook = await buildListWorkbook(report);
    expect(workbook.worksheets[0].getCell('I4').value).toBe('0.5');
    expect(workbook.worksheets[0].getCell('J4').value).toBe('3,150');
  });
  it.each([[33, '-1', '3,300'], [32, '0', '3,200'], [0, '32', '0'], [null, '', '']])(
    'handles excess, equal, zero and missing delivered tonnage (%s)', async (tonnes, difference, revenue) => {
      prisma.trip.findMany.mockResolvedValue([{ ...delivery, offloadingRecords: [{ offloadedDate: '2026-09-23', offloadedTonnes: tonnes }] }]);
      const report = await buildOffloadingReport({ companyId: 'c1' });
      expect(report.rows[0]).toMatchObject({ varianceTonnage: difference, actualRevenue: revenue });
    },
  );
  it('preserves recorded actual revenue and container billing', async () => {
    prisma.trip.findMany.mockResolvedValue([{ ...delivery, actualRevenue: 3000 }]);
    expect((await buildOffloadingReport({ companyId: 'c1' })).rows[0].actualRevenue).toBe('3,000');
    prisma.trip.findMany.mockResolvedValue([{ ...delivery, containerSize: 'C40', rateBasis: 'PER_CONTAINER', rate: 6400 }]);
    expect((await buildOffloadingReport({ companyId: 'c1' })).rows[0].actualRevenue).toBe('6,400');
  });
  it('searches recovered clients and filters on offloading date', async () => {
    prisma.trip.findMany.mockResolvedValue([delivery]);
    prisma.cargoImportBatchRow.findMany.mockResolvedValue([
      { tripId: 't1', batch: { companyId: 'c1' }, sourceData: { client: 'RELOAD', truckRegistration: 'T123' } },
    ]);
    const report = await buildOffloadingReport({ companyId: 'c1' }, { search: 't123 reload', client: 'RELOAD', dateFrom: '2026-09-23', reviewRequired: 'false' });
    expect(report.rows).toHaveLength(1);
    expect(report.clientNames).toEqual(['RELOAD']);
    expect(prisma.trip.findMany.mock.calls[0][0].where.reviewRequired).toBe(false);
    expect((await buildOffloadingReport({ companyId: 'c1' }, { dateTo: '2026-09-22' })).rows).toEqual([]);
  });
});
describe('loading report data and Excel', () => {
  it('recovers saved import labels and loading fields, preserving zero tonnage', async () => {
    prisma.cargoImportBatchRow.findMany.mockResolvedValue([
      { tripId: 't1', batch: { companyId: 'other' }, sourceData: { client: 'Wrong company' } },
      { tripId: null, batch: { companyId: 'c1' }, sourceData: {
        shipmentNumber: 'S1', client: 'Historical client', truckRegistration: 'T123',
        trailerRegistration: 'TR1', driverName: 'Driver A', referenceNumber: 'REF',
      } },
    ]);
    const report = await buildLoadingReport({ companyId: 'c1' });
    expect(report.columns.slice(0, 9).map((c) => c.header)).toEqual([
      'Truck number', 'Client', 'Route', 'Direction', 'TAT', 'Tonnage', 'Date', 'Status', 'Expected revenue',
    ]);
    expect(report.rows[0]).toMatchObject({
      client: 'Historical client', truck: 'T123', trailer: 'TR1', driver: 'Driver A',
      cargoType: 'Copper', route: 'Dar → Lusaka', direction: 'SN', tat: 3,
      actualTonnage: '0', expectedRevenue: '123', sealNumber: 'SEAL', referenceNumber: 'REF',
    });
    const workbook = await buildListWorkbook(report);
    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(await workbook.xlsx.writeBuffer());
    const sheet = reloaded.worksheets[0];
    expect(sheet.getCell('B4').value).toBe('Historical client');
    expect(sheet.getCell('AD3').value).toBe('Remarks');
    expect(sheet.model.merges).toContain('A1:AD1');
  });
  it('prefers master labels and keeps NB and incomplete TAT', async () => {
    prisma.trip.findMany.mockResolvedValue([{ ...trip, clientId: 'client1', direction: 'NB', offloadingRecords: [] }]);
    prisma.client.findMany.mockResolvedValue([{ id: 'client1', name: 'Current client' }]);
    prisma.cargoImportBatchRow.findMany.mockResolvedValue([
      { tripId: 't1', batch: { companyId: 'c1' }, sourceData: { client: 'Old client' } },
    ]);
    const report = await buildLoadingReport({ companyId: 'c1' });
    expect(report.rows[0]).toMatchObject({ client: 'Current client', direction: 'NB', tat: '' });
  });
  it('applies loading date and shipment filters', async () => {
    const report = await buildLoadingReport({ companyId: 'c1' }, {
      dateFrom: '2026-09-21', status: 'LOADED', shipmentNumber: 'S1', reviewRequired: 'false',
    });
    expect(report.rows).toEqual([]);
    expect(prisma.trip.findMany.mock.calls[0][0].where).toMatchObject({
      companyId: 'c1', AND: [{ status: 'LOADED' }],
      shipmentNumber: { contains: 'S1', mode: 'insensitive' }, reviewRequired: false,
    });
  });
  it.each(['t970emr', 'benzeCo', 'dar lusaka', 'copper', '123', 'sn'])('searches all loading details: %s', async (search) => {
    prisma.cargoImportBatchRow.findMany.mockResolvedValue([
      { tripId: 't1', batch: { companyId: 'c1' }, sourceData: { truckRegistration: 'T970EMR', client: 'BENZECO' } },
    ]);
    const report = await buildLoadingReport({ companyId: 'c1' }, { search });
    expect(report.rows).toHaveLength(1);
    expect(report.summary.Records).toBe(1);
  });
  it('excludes nonmatching records and updates totals for search', async () => {
    const report = await buildLoadingReport({ companyId: 'c1' }, { search: 'not-present' });
    expect(report.rows).toEqual([]);
    expect(report.summary.Records).toBe(0);
  });
  it('filters recovered client labels without requiring a client master ID', async () => {
    prisma.cargoImportBatchRow.findMany.mockResolvedValue([
      { tripId: 't1', batch: { companyId: 'c1' }, sourceData: { client: 'RELOAD' } },
    ]);
    const report = await buildLoadingReport({ companyId: 'c1' }, { client: 'RELOAD' });
    expect(report.rows).toHaveLength(1);
    expect(report.clientNames).toEqual(['RELOAD']);
    expect((await buildLoadingReport({ companyId: 'c1' }, { client: 'OTHER' })).rows).toEqual([]);
  });
});
