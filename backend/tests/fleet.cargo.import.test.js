import { describe, it, expect } from 'vitest';
import {
  CARGO_LOADING_IMPORT_SPEC,
  CARGO_OFFLOADING_IMPORT_SPEC,
  cargoImportSpec,
  inferHistoricalContainerSize,
  persistedCargoMatchStatus,
} from '../src/services/fleet/cargoImport.service.js';
import { normalizeAlias } from '../prisma/seeds/cargoReference.seed.js';

describe('cargo import specs', () => {
  it('defines loading and offloading column specs', () => {
    expect(cargoImportSpec('loading')).toBe(CARGO_LOADING_IMPORT_SPEC);
    expect(cargoImportSpec('offloading')).toBe(CARGO_OFFLOADING_IMPORT_SPEC);
    expect(CARGO_LOADING_IMPORT_SPEC[0]).toMatchObject({ key: 'truckRegistration', header: 'Truck', required: true });
    expect(CARGO_OFFLOADING_IMPORT_SPEC[0]).toMatchObject({ key: 'truckRegistration', required: true });
    expect(CARGO_OFFLOADING_IMPORT_SPEC[2]).toMatchObject({ key: 'driverName', header: 'Driver Name' });
    expect(CARGO_LOADING_IMPORT_SPEC.some((c) => c.key === 'client' && c.required)).toBe(false);
    expect(CARGO_LOADING_IMPORT_SPEC.some((c) => c.key === 'containerSize' && c.required)).toBe(false);
    expect(CARGO_OFFLOADING_IMPORT_SPEC.some((c) => c.key === 'shipmentNumber' && c.required)).toBe(true);
    expect(CARGO_LOADING_IMPORT_SPEC.map((c) => c.header)).toEqual([
      'Truck', 'Trailer', 'Driver Name', 'Direction', 'Client', 'Cargo Description',
      'Loading Point', 'Destination', 'Container Number', 'Container Size',
      'Allocation Date', 'Loading Date', 'Tonnage (Ton)', 'Rate', 'Revenue', '269',
      'Sub-Contractor', 'Comment',
    ]);
    expect(CARGO_OFFLOADING_IMPORT_SPEC.map((c) => c.header)).toEqual([
      'Horse No. (Truck)', 'Trailer No.', 'Driver Name', 'Shipment Number', 'Project Number',
      'Client', 'Cargo Description', 'Loading Point', 'Offloading Point / Destination',
      'Direction', 'Offloaded Date', 'Capacity / Tonnage', 'Rate / PMT', 'Delivered – Actual Revenue',
    ]);
  });

  it('alias normalization supports client matching', () => {
    expect(normalizeAlias(' insight freight ')).toBe('INSIGHT FREIGHT');
  });

  it('infers recoverable historical container sizes as warnings', () => {
    expect(inferHistoricalContainerSize({ actualTonnage: 32 })).toMatchObject({ value: 'LOOSE' });
    expect(inferHistoricalContainerSize({ containerNumber: 'MSCU1234567' })).toMatchObject({ value: null });
    expect(inferHistoricalContainerSize({ containerSize: '20 FT' })).toEqual({ value: 'C20', warning: null });
  });

  it('persists warning rows using a valid database match status', () => {
    expect(persistedCargoMatchStatus(undefined, 'UNMATCHED', 'AUTO')).toBe('UNMATCHED');
    expect(persistedCargoMatchStatus('WARNING')).toBe('AUTO');
  });
});
