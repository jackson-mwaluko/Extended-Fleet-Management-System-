import { describe, expect, it } from 'vitest';
import { evaluateTripRiskRows, impossibleDateRisks } from '../src/services/fleet/tripRisk.service.js';

const candidate = {
  id: 'new', companyId: 'c1', shipmentNumber: 'SHP-2', vehicleId: 'v1', trailerId: 'tr2', driverId: 'd2',
  allocationDate: '2026-09-10T08:00:00Z', expectedDeparture: '2026-09-10T10:00:00Z', expectedArrival: '2026-09-11T10:00:00Z',
};

describe('trip suspicious activity detection', () => {
  it('flags overlapping truck assignments, different drivers, and an unmatched prior load', () => {
    const risks = evaluateTripRiskRows(candidate, [{
      id: 't1', number: 'TRIP-1', shipmentNumber: 'SHP-1', status: 'IN_TRANSIT', vehicleId: 'v1', trailerId: 'tr1', driverId: 'd1',
      expectedDeparture: '2026-09-10T09:00:00Z', expectedArrival: '2026-09-12T09:00:00Z',
      loadingRecords: [{ id: 'load1' }], offloadingRecords: [],
    }]);
    expect(risks.map((item) => item.code)).toEqual(expect.arrayContaining(['TRUCK_TRIP_OVERLAP', 'TRUCK_DRIVER_CONFLICT', 'REPEATED_LOADING_WITHOUT_OFFLOAD']));
    expect(risks.filter((item) => item.code === 'TRUCK_TRIP_OVERLAP')[0].blocking).toBe(true);
  });

  it('flags duplicate shipment numbers and overlapping drivers', () => {
    const risks = evaluateTripRiskRows(candidate, [{
      id: 't2', number: 'TRIP-2', shipmentNumber: 'SHP-2', status: 'LOADING', vehicleId: 'v9', trailerId: 'tr9', driverId: 'd2',
      expectedDeparture: '2026-09-10T09:00:00Z', expectedArrival: '2026-09-10T18:00:00Z', loadingRecords: [], offloadingRecords: [],
    }]);
    expect(risks.map((item) => item.code)).toEqual(expect.arrayContaining(['DUPLICATE_SHIPMENT_NUMBER', 'DRIVER_TRIP_OVERLAP']));
  });

  it('blocks impossible movement dates and warns on large tonnage variance', () => {
    const risks = impossibleDateRisks({ allocationDate: '2026-09-12', expectedLoadingAt: '2026-09-11', loadedTonnes: 30, offloadedTonnes: 27 });
    expect(risks.find((item) => item.code === 'IMPOSSIBLE_MOVEMENT_DATES')?.blocking).toBe(true);
    expect(risks.find((item) => item.code === 'LARGE_TONNAGE_VARIANCE')?.blocking).toBe(false);
  });

  it('warns when a truck reaches the rolling frequent-trip threshold', () => {
    const rows = Array.from({ length: 5 }, (_, index) => ({
      id: `t${index}`, number: `TRIP-${index}`, status: 'COMPLETED', vehicleId: 'v1', driverId: `old-${index}`,
      allocationDate: `2026-09-${String(5 + index).padStart(2, '0')}T08:00:00Z`, loadingRecords: [], offloadingRecords: [{ id: `o${index}` }],
    }));
    expect(evaluateTripRiskRows(candidate, rows).some((item) => item.code === 'UNUSUALLY_FREQUENT_TRUCK')).toBe(true);
  });
});
