import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const { buildExchanges, isFormerDriver, releaseDriverFromTruck } = await import('../src/services/fleet/driverExchange.service.js');

const t = (h) => new Date(Date.UTC(2026, 10, 1, h)).toISOString();
const trucks = new Map([['T1', 'T 100 AAA'], ['T2', 'T 200 BBB']]);
const people = new Map([
  ['A', { name: 'Ali', opStatus: 'AVAILABLE', category: 'GENERAL', assignedVehicleId: 'T2' }],
  ['B', { name: 'Baraka', opStatus: 'ASSIGNED', category: 'GENERAL', assignedVehicleId: 'T1' }],
  ['C', { name: 'Chausiku', opStatus: 'TERMINATED', category: 'GENERAL', assignedVehicleId: null, formerAt: t(9) }],
  ['R', { name: 'Rama', opStatus: 'AVAILABLE', category: 'RESERVE', assignedVehicleId: null }],
]);

describe('driver exchange history', () => {
  it('pairs the driver who came off with the one who went on, and says where each went', () => {
    const rows = [
      { id: 'r1', vehicleId: 'T1', driverId: 'A', assignedAt: t(1), unassignedAt: t(5), reason: 'Rotation', assignedById: 'u1' },
      { id: 'r2', vehicleId: 'T1', driverId: 'B', assignedAt: t(5), unassignedAt: null, reason: 'Ali moved to T2', assignedById: 'u1' },
      { id: 'r3', vehicleId: 'T2', driverId: 'A', assignedAt: t(5), unassignedAt: null, reason: 'Ali moved to T2', assignedById: 'u1' },
    ];
    const events = buildExchanges(rows, { people, trucks, users: new Map([['u1', 'Neema TC']]) });
    const swap = events.find((e) => e.type === 'EXCHANGE' && e.truck === 'T 100 AAA');
    expect(swap.incoming.name).toBe('Baraka');
    expect(swap.outgoing.name).toBe('Ali');
    expect(swap.outgoing.wentTo).toMatchObject({ kind: 'TRUCK', label: 'Truck T 200 BBB' });
    expect(swap.by).toBe('Neema TC');
    const onT2 = events.find((e) => e.truck === 'T 200 BBB');
    expect(onT2.incoming.from).toMatchObject({ kind: 'TRUCK', label: 'Truck T 100 AAA' });
  });

  it('a driver taken off with nobody in their place: terminated, reserve pool, or no truck yet', () => {
    const rows = [
      { id: 'c1', vehicleId: 'T1', driverId: 'C', assignedAt: t(1), unassignedAt: t(9), reason: 'Driver terminated' },
      { id: 'p1', vehicleId: 'T2', driverId: 'R', assignedAt: t(1), unassignedAt: t(3), reason: 'Back to pool' },
    ];
    const events = buildExchanges(rows, { people, trucks });
    const removed = events.filter((e) => e.type === 'REMOVED');
    expect(removed.find((e) => e.outgoing.name === 'Chausiku').outgoing.wentTo).toMatchObject({ kind: 'FORMER', label: 'Terminated' });
    expect(removed.find((e) => e.outgoing.name === 'Rama').outgoing.wentTo).toMatchObject({ kind: 'POOL', label: 'Reserve pool' });
    expect(events[0].at).toBe(t(9)); // newest first
  });

  it('only the trucks in view', () => {
    const rows = [
      { id: 'r1', vehicleId: 'T1', driverId: 'B', assignedAt: t(1), unassignedAt: null },
      { id: 'r2', vehicleId: 'T2', driverId: 'A', assignedAt: t(1), unassignedAt: null },
    ];
    const events = buildExchanges(rows, { people, trucks, inView: new Set(['T1']) });
    expect(events.map((e) => e.truck)).toEqual(['T 100 AAA']);
    expect(events[0].incoming.from.kind).toBe('NEW');
  });
});

describe('former drivers', () => {
  it('terminated, inactive or removed are former; others are not', () => {
    expect(isFormerDriver({ opStatus: 'TERMINATED' })).toBe(true);
    expect(isFormerDriver({ opStatus: 'INACTIVE' })).toBe(true);
    expect(isFormerDriver({ opStatus: 'AVAILABLE', isActive: false })).toBe(true);
    expect(isFormerDriver({ opStatus: 'AVAILABLE', deletedAt: new Date() })).toBe(true);
    expect(isFormerDriver({ opStatus: 'SUSPENDED' })).toBe(false);
  });

  it('come off their truck with the history row closed', async () => {
    const tx = { vehicleDriverAssignment: { updateMany: vi.fn() }, vehicle: { updateMany: vi.fn() }, driverProfile: { update: vi.fn() } };
    const out = await releaseDriverFromTruck(tx, { id: 'C', assignedVehicleId: 'T1' }, 'Driver terminated', 'u9');
    expect(out).toBe('T1');
    expect(tx.vehicleDriverAssignment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { driverId: 'C', unassignedAt: null }, data: expect.objectContaining({ endReason: 'Driver terminated', endedById: 'u9' }) }));
    expect(tx.vehicle.updateMany).toHaveBeenCalledWith({ where: { id: 'T1', assignedDriverId: 'C' }, data: { assignedDriverId: null } });
    expect(await releaseDriverFromTruck(tx, { id: 'X', assignedVehicleId: null }, 'x')).toBeNull();
  });
});
