import { describe, expect, it } from 'vitest';
import { mapDriverCargoRegisterRow } from '../src/services/fleet/driverCargoRegister.service.js';

const maps = {
  vehicleById: new Map([['v1', { registrationNumber: 'T991EPM' }]]),
  trailerById: new Map([['tr1', { registrationNumber: 'T797EPU' }]]),
  driverById: new Map([['d1', { operationalName: 'DRIVER ONE' }]]),
  clientById: new Map([['c1', { name: 'POSEIDON' }]]),
  cargoTypeById: new Map(),
};

const trip = {
  id: 't1',
  vehicleId: 'v1',
  trailerId: 'tr1',
  driverId: 'd1',
  clientId: 'c1',
  direction: 'NB',
  loadingPoint: 'OLIENTO',
  offloadingPoint: 'NDOLA, ZAMBIA',
  cargoDescription: 'SULPHUR',
  containerSize: 'LOOSE',
  allocationDate: '2026-09-28T00:00:00Z',
  rate: 210,
  subContractor: 'SUBCO',
  loadingRecords: [{ actualTonnage: 32, loadedAt: '2026-10-01T00:00:00Z', expectedRevenue: 6720 }],
  offloadingRecords: [{ offloadedTonnes: 31.5, offloadedDate: '2026-10-05T00:00:00Z', actualRevenue: 6615 }],
};

describe('driver cargo register rows', () => {
  it('maps loading stage to loading workbook fields', () => {
    const row = mapDriverCargoRegisterRow(trip, maps, 'loading');
    expect(row).toMatchObject({
      truck: 'T991EPM',
      tonnage: 32,
      loadingPoint: 'OLIENTO',
      destination: 'NDOLA, ZAMBIA',
      route: 'OLIENTO - NDOLA, ZAMBIA',
    });
    expect(row.loadingDate).toBeTruthy();
    expect(row.revenue).toBe(6720);
  });

  it('maps offloading stage to offloading workbook fields', () => {
    const row = mapDriverCargoRegisterRow(trip, maps, 'offloading');
    expect(row).toMatchObject({
      truck: 'T991EPM',
      tonnage: 31.5,
      offloadingPoint: 'NDOLA, ZAMBIA',
      revenue: 6615,
    });
    expect(row.offloadedDate).toBeTruthy();
  });
});
