import { describe, it, expect } from 'vitest';
import {
  monthKey,
  monthBounds,
  getTruckMonthStats,
  buildRepeatWarningMessages,
  annotateImportPreview,
} from '../src/services/fleet/cargoTruckFrequency.service.js';

describe('cargo truck frequency', () => {
  it('derives calendar month keys', () => {
    expect(monthKey('2026-09-15')).toBe('2026-09');
    expect(monthBounds('2026-09').start.toISOString().slice(0, 10)).toBe('2026-09-01');
  });

  it('counts loads and offloads per truck per month', () => {
    const index = {
      byVehicle: new Map([
        ['v1', {
          registration: 'T123ABC',
          loads: new Map([['2026-09', [
            { tripId: 't1', shipmentNumber: 'SHP-1', clientName: 'ACME', status: 'OFFLOADED' },
            { tripId: 't2', shipmentNumber: 'SHP-2', clientName: 'BETA', status: 'IN_TRANSIT' },
          ]]]),
          offloads: new Map([['2026-09', [
            { tripId: 't1', shipmentNumber: 'SHP-1', clientName: 'ACME', status: 'OFFLOADED' },
          ]]]),
          trips: new Map(),
        }],
      ]),
    };

    const stats = getTruckMonthStats(index, 'v1', '2026-09');
    expect(stats.loadCount).toBe(2);
    expect(stats.offloadCount).toBe(1);
    expect(stats.customers).toEqual(expect.arrayContaining(['ACME', 'BETA']));
  });

  it('builds non-blocking warning messages', () => {
    const warnings = buildRepeatWarningMessages({
      stats: { loadCount: 1, offloadCount: 0 },
      eventType: 'load',
      clientName: 'ACME',
      registration: 'T123ABC',
      importAdds: 1,
    });
    expect(warnings.some((w) => w.includes('loaded 2 times'))).toBe(true);
  });

  it('annotates import preview with warning status but keeps include true', () => {
    const index = {
      byVehicle: new Map([
        ['v1', {
          registration: 'T123ABC',
          loads: new Map([['2026-09', [{ tripId: 't1', shipmentNumber: 'SHP-1', clientName: 'ACME', status: 'OFFLOADED' }]]]),
          offloads: new Map(),
          trips: new Map(),
        }],
      ]),
    };

    const preview = [
      {
        row: 2,
        status: 'ready',
        include: true,
        message: 'Will create historical loaded shipment',
        truckRegistration: 'T123ABC',
        client: 'BETA',
        resolved: { vehicleId: 'v1', loadingDate: new Date('2026-09-20') },
      },
    ];

    annotateImportPreview(preview, 'loading', index);
    expect(preview[0].status).toBe('warning');
    expect(preview[0].include).toBe(true);
    expect(preview[0].warnings?.length).toBeGreaterThan(0);
  });

  it('counts cross-month load and offload separately', () => {
    const index = {
      byVehicle: new Map([
        ['v1', {
          registration: 'T123ABC',
          loads: new Map([['2026-09', [{ tripId: 't1', clientName: 'ACME' }]]]),
          offloads: new Map([['2026-10', [{ tripId: 't1', clientName: 'ACME' }]]]),
          trips: new Map([['t1', { tripId: 't1', shipmentNumber: 'SHP-1', clientName: 'ACME', status: 'OFFLOADED' }]]),
        }],
      ]),
    };

    expect(getTruckMonthStats(index, 'v1', '2026-09').loadCount).toBe(1);
    expect(getTruckMonthStats(index, 'v1', '2026-09').offloadCount).toBe(0);
    expect(getTruckMonthStats(index, 'v1', '2026-10').offloadCount).toBe(1);
  });
});
