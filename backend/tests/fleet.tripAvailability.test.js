import { describe, expect, it, vi } from 'vitest';
import { assertTruckAvailable, OPEN_TRIP_STATUSES, CLOSED_TRIP_STATUSES } from '../src/services/fleet/tripAvailability.service.js';

describe('one open trip per truck', () => {
  it.each(OPEN_TRIP_STATUSES)('blocks a truck in %s and names its trip', async status => {
    const tx = { $executeRaw: vi.fn().mockResolvedValue(1), trip: { findFirst: vi.fn().mockResolvedValue({ id: 't1', number: 'ABC', vehicleId: 'v1', status }) } };
    await expect(assertTruckAvailable(tx, { vehicleId: 'v1' })).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('still in trip ABC') });
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.trip.findFirst.mock.invocationCallOrder[0]);
    expect(tx.trip.findFirst.mock.calls[0][0].where).toEqual({ vehicleId: 'v1', deletedAt: null, status: { notIn: CLOSED_TRIP_STATUSES } });
  });

  it('excludes the current trip when updating its assignment', async () => {
    const tx = { $executeRaw: vi.fn(), trip: { findFirst: vi.fn().mockResolvedValue(null) } };
    await assertTruckAvailable(tx, { vehicleId: 'v1', excludeTripId: 't1' });
    expect(tx.trip.findFirst.mock.calls[0][0].where.id).toEqual({ not: 't1' });
  });

  it('serializes simultaneous creation attempts and permits reuse only after closure', async () => {
    let release, queue = Promise.resolve();
    const trips = [];
    const create = async number => {
      const previous = queue;
      queue = new Promise(resolve => { release = resolve; });
      const unlock = release;
      const tx = {
        $executeRaw: () => previous,
        trip: { findFirst: async () => trips.find(t => !CLOSED_TRIP_STATUSES.includes(t.status)) || null },
      };
      try {
        await assertTruckAvailable(tx, { vehicleId: 'v1' });
        trips.push({ number, status: 'LOADED' });
      } finally { unlock(); }
    };
    const results = await Promise.allSettled([create('ABC'), create('DEF')]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(trips).toHaveLength(1);
    trips[0].status = 'OFFLOADED';
    await expect(create('DEF')).rejects.toThrow('ABC');
    trips[0].status = 'CLOSED';
    await create('DEF');
    expect(trips).toHaveLength(2);
  });
});
