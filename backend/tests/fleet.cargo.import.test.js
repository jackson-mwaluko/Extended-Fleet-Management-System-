import { describe, it, expect } from 'vitest';
import {
  CARGO_LOADING_IMPORT_SPEC,
  CARGO_OFFLOADING_IMPORT_SPEC,
  cargoImportSpec,
  inferHistoricalContainerSize,
  persistedCargoMatchStatus,
  normalizeLoadingImportRow,
  cargoImportTemplateSpec,
  filterOffloadingTripCandidates,
  matchOffloadingTripCandidates,
  importTextKey,
  directionImportKey,
  explainOffloadingTripMiss,
  resolveImportClient,
  resolveLoadingImportDates,
} from '../src/services/fleet/cargoImport.service.js';
import { normalizeAlias } from '../prisma/seeds/cargoReference.seed.js';

describe('cargo import specs', () => {
  it('defines loading and offloading column specs', () => {
    expect(cargoImportSpec('loading')).toBe(CARGO_LOADING_IMPORT_SPEC);
    expect(cargoImportSpec('offloading')).toBe(CARGO_OFFLOADING_IMPORT_SPEC);
    expect(CARGO_LOADING_IMPORT_SPEC[0]).toMatchObject({ key: 'truckRegistration', header: 'TRUCK', required: true });
    expect(CARGO_OFFLOADING_IMPORT_SPEC[0]).toMatchObject({ key: 'truckRegistration', required: true });
    expect(CARGO_OFFLOADING_IMPORT_SPEC[2]).toMatchObject({ key: 'driverName', header: 'Driver Name' });
    expect(CARGO_LOADING_IMPORT_SPEC.some((c) => c.key === 'client' && c.required)).toBe(false);
    expect(CARGO_LOADING_IMPORT_SPEC.some((c) => c.key === 'containerSize' && c.required)).toBe(false);
    expect(CARGO_OFFLOADING_IMPORT_SPEC.some((c) => c.key === 'shipmentNumber' && c.template === false)).toBe(true);
    expect(CARGO_LOADING_IMPORT_SPEC.map((c) => c.header)).toEqual([
      'TRUCK', 'TRAILER', 'DRIVER NAME', 'CLIENT NAME', 'ROUTE', 'DIRECTION',
      'LOADING POINT', 'DESTINATION', 'CARGO DESCRIPTION', 'CONTAINER NUMBER', 'CONTAINER SIZE',
      'ALLOCATION DATE', 'LOADING DATE', 'RATE', 'CURRENCY', 'TONNAGE', 'REVENUE', 'SUB-CON', 'COMMENT', '269',
    ]);
    expect(cargoImportTemplateSpec('loading').map((c) => c.header)).toEqual([
      'TRUCK', 'TRAILER', 'DRIVER NAME', 'CLIENT NAME', 'ROUTE', 'DIRECTION',
      'LOADING POINT', 'DESTINATION', 'CARGO DESCRIPTION', 'CONTAINER NUMBER', 'CONTAINER SIZE',
      'ALLOCATION DATE', 'LOADING DATE', 'RATE', 'CURRENCY', 'TONNAGE', 'REVENUE', 'SUB-CON', 'COMMENT',
    ]);
    expect(CARGO_OFFLOADING_IMPORT_SPEC.map((c) => c.header)).toEqual([
      'Horse No. (Truck)', 'Trailer No.', 'Driver Name', 'Client', 'Cargo Description', 'Loading Point',
      'Offloading Point / Destination', 'Direction', 'Offloaded Date', 'Capacity / Tonnage',
      'Rate / PMT', 'Currency', 'Delivered – Actual Revenue', 'Shipment Number', 'Project Number',
    ]);
    expect(cargoImportTemplateSpec('offloading').map((c) => c.header)).toEqual([
      'Horse No. (Truck)', 'Trailer No.', 'Driver Name', 'Client', 'Cargo Description', 'Loading Point',
      'Offloading Point / Destination', 'Direction', 'Offloaded Date', 'Capacity / Tonnage',
      'Rate / PMT', 'Currency', 'Delivered – Actual Revenue',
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

  it('queues new import clients once per normalized name during preview', async () => {
    const maps = { clientByName: new Map(), aliasByKey: new Map() };
    const session = { dryRun: true, pendingClients: new Map() };
    const actor = { id: 'u1' };
    const first = await resolveImportClient('Poseidon', maps, 'c1', actor, session);
    const second = await resolveImportClient(' POSEIDON ', maps, 'c1', actor, session);
    expect(first).toMatchObject({ willCreate: true, clientName: 'POSEIDON' });
    expect(second).toMatchObject({ willCreate: true, clientName: 'POSEIDON' });
    expect(session.pendingClients.size).toBe(1);
  });

  it('normalizes location and direction keys for offloading match', () => {
    expect(importTextKey('NDOLA, ZAMBIA')).toBe('NDOLA ZAMBIA');
    expect(directionImportKey('NORTH BOUND')).toBe('NB');
    const trips = [{
      id: 't1', status: 'LOADED', trailerId: 'tr1', loadingPoint: 'OLIENTO', offloadingPoint: 'NDOLA, ZAMBIA',
      destination: 'NDOLA, ZAMBIA', direction: 'NB', client: { name: 'POSEIDON' }, cargoType: { name: 'SULPHUR' }, offloadingRecords: [],
    }];
    const matched = matchOffloadingTripCandidates(trips, {
      loadingPoint: 'OLIENTO', offloadingPoint: 'NDOLA ZAMBIA', client: 'POSEIDON', cargoDescription: 'SULPHUR', direction: 'NORTH BOUND',
    });
    expect(matched.trip?.id).toBe('t1');
  });

  it('explains offloading miss when no loaded trips exist', () => {
    expect(explainOffloadingTripMiss(0, { client: 'A' }, 'T123')).toMatch(/Import historical loading first/i);
    expect(explainOffloadingTripMiss(2, { client: 'A' }, 'T123')).toMatch(/2 loaded shipment/);
  });

  it('narrows offloading trip candidates by truck route and client', () => {
    const trips = [
      {
        id: 't1', status: 'LOADED', trailerId: 'tr1', loadingPoint: 'OLIENTO', offloadingPoint: 'NDOLA, ZAMBIA',
        direction: 'NB', client: { name: 'POSEIDON' }, cargoType: { name: 'SULPHUR' }, offloadingRecords: [],
      },
      {
        id: 't2', status: 'LOADED', trailerId: 'tr2', loadingPoint: 'GALCO ICD', offloadingPoint: 'MOKAMBO,DRC',
        direction: 'NB', client: { name: 'INSIGHT FREIGHT' }, cargoType: { name: 'CONTAINER' }, offloadingRecords: [],
      },
    ];
    expect(filterOffloadingTripCandidates(trips, {
      loadingPoint: 'OLIENTO', offloadingPoint: 'NDOLA, ZAMBIA', client: 'POSEIDON', cargoDescription: 'SULPHUR', direction: 'NB',
    })).toHaveLength(1);
    expect(filterOffloadingTripCandidates(trips, {
      loadingPoint: 'OLIENTO', offloadingPoint: 'NDOLA, ZAMBIA', client: 'POSEIDON', cargoDescription: 'SULPHUR', direction: 'NB',
    }, { trailerId: 'tr1' })[0].id).toBe('t1');
  });

  it('infers loading and allocation dates when columns are blank', () => {
    const fromAllocation = resolveLoadingImportDates({ allocationDate: '2026-09-15', loadingDate: '' });
    expect(fromAllocation.loadingDate?.toISOString().slice(0, 10)).toBe('2026-09-15');
    expect(fromAllocation.warnings.some((w) => w.includes('Loading date missing'))).toBe(true);

    const bothMissing = resolveLoadingImportDates({});
    expect(bothMissing.loadingDate).toBeInstanceOf(Date);
    expect(bothMissing.allocationDate).toEqual(bothMissing.loadingDate);
    expect(bothMissing.warnings.length).toBeGreaterThan(0);
  });

  it('splits route text into loading point and destination when needed', () => {
    expect(normalizeLoadingImportRow({
      route: 'NDOLA - DAR ES SALAAM',
    })).toMatchObject({ loadingPoint: 'NDOLA', destination: 'DAR ES SALAAM' });
    expect(normalizeLoadingImportRow({
      loadingPoint: 'A', route: 'B - C',
    })).toEqual({ loadingPoint: 'A', route: 'B - C' });
  });

  it('persists warning rows using a valid database match status', () => {
    expect(persistedCargoMatchStatus(undefined, 'UNMATCHED', 'AUTO')).toBe('UNMATCHED');
    expect(persistedCargoMatchStatus('WARNING')).toBe('AUTO');
  });
});
