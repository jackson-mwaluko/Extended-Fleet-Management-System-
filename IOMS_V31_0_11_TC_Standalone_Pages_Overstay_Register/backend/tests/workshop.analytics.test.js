import { describe, it, expect } from 'vitest';
import { jobDurationHours, mean, mttrHours, rollupByVehicle, totalCost } from '../src/services/workshop/analytics.service.js';

const now = new Date('2026-06-10T00:00:00Z');

describe('job duration', () => {
  it('released job = released − created', () => {
    expect(jobDurationHours({ createdAt: '2026-06-01T00:00:00Z', releasedAt: '2026-06-02T00:00:00Z' }, now)).toBe(24);
  });
  it('open job = now − created', () => {
    expect(jobDurationHours({ createdAt: '2026-06-09T00:00:00Z', releasedAt: null }, now)).toBe(24);
  });
});

describe('mean + MTTR', () => {
  it('mean ignores empty', () => {
    expect(mean([])).toBeNull();
    expect(mean([10, 20, 30])).toBe(20);
  });
  it('MTTR only counts released jobs', () => {
    const jobs = [
      { createdAt: '2026-06-01T00:00:00Z', releasedAt: '2026-06-01T12:00:00Z' }, // 12h
      { createdAt: '2026-06-01T00:00:00Z', releasedAt: '2026-06-02T12:00:00Z' }, // 36h
      { createdAt: '2026-06-05T00:00:00Z', releasedAt: null },                    // ignored
    ];
    expect(mttrHours(jobs, now)).toBe(24);
  });
});

describe('per-vehicle rollup + cost', () => {
  const jobs = [
    { vehicleId: 'v1', totalCost: 100000, createdAt: '2026-06-01T00:00:00Z', releasedAt: '2026-06-02T00:00:00Z' },
    { vehicleId: 'v1', totalCost: 50000, createdAt: '2026-06-03T00:00:00Z', releasedAt: '2026-06-03T12:00:00Z' },
    { vehicleId: 'v2', totalCost: 200000, createdAt: '2026-06-01T00:00:00Z', releasedAt: '2026-06-01T06:00:00Z' },
  ];
  it('sums cost + downtime per vehicle', () => {
    const r = rollupByVehicle(jobs, now);
    const v1 = r.find((x) => x.vehicleId === 'v1');
    expect(v1.jobs).toBe(2);
    expect(v1.cost).toBe(150000);
    expect(v1.downtimeDays).toBe(1.5); // 24h + 12h = 36h
  });
  it('total cost sums everything', () => {
    expect(totalCost(jobs)).toBe(350000);
  });
});
