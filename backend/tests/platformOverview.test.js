import { describe, expect, it } from 'vitest';
import {
  dailyActivity, describeUptime, fleetStatusMix, journeyBreakdown, moduleOfEntity, moduleUsage, tenantRows,
} from '../src/services/platformOverview.service.js';

describe('where the trucks are', () => {
  it('adds up to the fleet, with a truck never counted twice', () => {
    // v2 is under maintenance on paper but out on a trip: it is on a trip.
    const mix = fleetStatusMix({ total: 10, onTripVehicleIds: ['v1', 'v2', 'v2', null], maintenanceVehicleIds: ['v2', 'v3'] });
    const by = Object.fromEntries(mix.parts.map((p) => [p.key, p.value]));
    expect(by).toEqual({ IN_TRANSIT: 2, AVAILABLE: 7, MAINTENANCE: 1 });
    expect(mix.parts.reduce((sum, p) => sum + p.value, 0)).toBe(10);
  });

  it('reads zero, not NaN, for an empty fleet', () => {
    expect(fleetStatusMix().parts.map((p) => p.percent)).toEqual([0, 0, 0]);
  });
});

describe('how the journeys are doing', () => {
  it('separates a journey that can still be saved from one already late', () => {
    const result = journeyBreakdown([
      { late: false, currentStatus: 'IN_PROGRESS' },
      { late: false, currentStatus: 'APPROACHING' },
      { late: true, currentStatus: 'BREACHED' },
      { late: true, currentStatus: 'APPROACHING' },
    ], 4);
    const by = Object.fromEntries(result.parts.map((p) => [p.key, p.value]));
    expect(by).toEqual({ ON_SCHEDULE: 1, AT_RISK: 1, DELAYED: 2, COMPLETED: 4 });
    expect(result.open).toBe(4);
    expect(result.parts.find((p) => p.key === 'COMPLETED').percent).toBe(50);
  });
});

describe('which module an audit entry belongs to', () => {
  it('places the entities it knows and leaves out the ones it does not', () => {
    expect(moduleOfEntity('Vehicle')).toBe('Fleet Management');
    expect(moduleOfEntity('trip')).toBe('Transport Operations');
    expect(moduleOfEntity('Workshop_Job')).toBe('Maintenance');
    expect(moduleOfEntity('ComplianceDocument')).toBe('Compliance');
    expect(moduleOfEntity('User')).toBe('Administration');
    expect(moduleOfEntity('Banana')).toBeNull();
  });

  it('ranks modules by recorded work, each against the busiest', () => {
    expect(moduleUsage([
      { entity: 'Trip', count: 40 }, { entity: 'Cargo', count: 10 },
      { entity: 'Vehicle', count: 25 }, { entity: 'Banana', count: 999 },
    ])).toEqual([
      { module: 'Transport Operations', actions: 50, percent: 100 },
      { module: 'Fleet Management', actions: 25, percent: 50 },
    ]);
    expect(moduleUsage([])).toEqual([]);
  });
});

describe('activity day by day', () => {
  const now = new Date('2026-11-11T12:00:00Z');
  const rows = [
    { createdAt: '2026-11-11T08:00:00Z', action: 'LOGIN' },
    { createdAt: '2026-11-11T09:00:00Z', action: 'UPDATE' },
    { createdAt: '2026-11-09T09:00:00Z', action: 'CREATE' },
    { createdAt: '2026-10-01T09:00:00Z', action: 'CREATE' }, // outside the window
  ];

  it('keeps every day, so a quiet day is a zero and not a gap', () => {
    const days = dailyActivity(rows, now, 3);
    expect(days.map((d) => [d.date, d.actions, d.signIns])).toEqual([
      ['2026-11-09', 1, 0], ['2026-11-10', 0, 0], ['2026-11-11', 1, 1],
    ]);
    expect(dailyActivity([], now, 14)).toHaveLength(14);
  });
});

describe('the companies on the platform', () => {
  it('puts each count against its own company, biggest fleet first', () => {
    const group = (pairs) => pairs.map(([companyId, n]) => ({ companyId, _count: { _all: n } }));
    expect(tenantRows(
      [{ id: 'a', name: 'Alpha Ltd', shortName: 'Alpha' }, { id: 'b', name: 'Beta Ltd' }],
      { vehicles: group([['a', 5], ['b', 40]]), trailers: group([['b', 38]]), drivers: group([['a', 4]]), users: group([['a', 2]]), trips: group([['b', 7]]) },
    )).toEqual([
      { id: 'b', name: 'Beta Ltd', trucks: 40, trailers: 38, drivers: 0, users: 0, openJourneys: 7 },
      { id: 'a', name: 'Alpha', trucks: 5, trailers: 0, drivers: 4, users: 2, openJourneys: 0 },
    ]);
  });
});

describe('how long the server has been up', () => {
  it('reads in the largest sensible units', () => {
    expect(describeUptime(540)).toBe('9m');
    expect(describeUptime(5 * 3600 + 12 * 60)).toBe('5h 12m');
    expect(describeUptime(3 * 86400 + 4 * 3600 + 59)).toBe('3d 4h');
  });
});
