import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  trailer: { findFirst: vi.fn() },
  vehicle: { findFirst: vi.fn() },
  driverProfile: { findFirst: vi.fn() },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));

const { withTruck } = await import('../src/controllers/fleet/complianceController.js');

beforeEach(() => {
  vi.clearAllMocks();
  db.trailer.findFirst.mockResolvedValue({ id: 'tr1' });
  db.vehicle.findFirst.mockResolvedValue({ assignedDriverId: 'd1' });
  db.driverProfile.findFirst.mockResolvedValue({ id: 'd2' });
});

describe('dispatch readiness: the trailer and driver go with the truck', () => {
  it('takes the hooked trailer and the assigned driver when none are given', async () => {
    expect(await withTruck('c1', { vehicleId: 'v1' })).toEqual({ trailerId: 'tr1', driverId: 'd1' });
  });

  it("falls back to the driver whose record points at the truck", async () => {
    db.vehicle.findFirst.mockResolvedValue({ assignedDriverId: null });
    expect(await withTruck('c1', { vehicleId: 'v1' })).toEqual({ trailerId: 'tr1', driverId: 'd2' });
  });

  it('keeps a trailer and driver that were chosen', async () => {
    expect(await withTruck('c1', { vehicleId: 'v1', trailerId: 'trX', driverId: 'dX' })).toEqual({ trailerId: 'trX', driverId: 'dX' });
    expect(db.vehicle.findFirst).not.toHaveBeenCalled();
  });

  it('no truck, nothing to add', async () => {
    db.driverProfile.findFirst.mockResolvedValue(null);
    db.vehicle.findFirst.mockResolvedValue(null);
    db.trailer.findFirst.mockResolvedValue(null);
    expect(await withTruck('c1', { vehicleId: 'v9' })).toEqual({ trailerId: null, driverId: null });
  });
});
