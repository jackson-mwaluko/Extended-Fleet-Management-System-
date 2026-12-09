import { describe, it, expect, vi, beforeEach } from 'vitest';

// Every model method resolves like Prisma does, so `.catch()` chains work.
const db = vi.hoisted(() => {
  const fn = () => vi.fn(async () => null);
  return {
    serviceReport: { findMany: fn(), findUnique: fn(), findFirst: fn(), update: fn(), count: fn() },
    vehicle: { findUnique: fn(), update: fn() },
    trailer: { findFirst: fn(), findUnique: fn(), update: fn() },
    driverProfile: { findFirst: fn(), findUnique: fn(), update: fn() },
    driverStatusHistory: { create: fn(), findMany: fn(), updateMany: fn() },
    trip: { findUnique: fn() },
    $executeRaw: fn(), // asset row locks
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db }));

const { autoHoldScope, isCaseOpen, assertNoSheqHold, syncDispatchHold } = await import('../src/services/sheq/dispatchHold.service.js');

const base = { id: 'r1', reportNumber: 'SR-1', relatedVehicleId: 'v1', status: 'SUBMITTED', severity: 'MODERATE' };

describe('autoHoldScope', () => {
  it('holds truck, trailer and driver for road accidents', () => {
    expect(autoHoldScope({ ...base, categoryCode: 'ROAD_ACCIDENT', categoryLabel: 'Road accident' }))
      .toMatchObject({ trailer: true, driver: true });
  });
  it('holds truck and trailer but not the driver for breakdowns', () => {
    expect(autoHoldScope({ ...base, categoryCode: 'VEHICLE_BREAKDOWN' })).toMatchObject({ trailer: true, driver: false });
  });
  it('holds any serious or critical case on a truck', () => {
    expect(autoHoldScope({ ...base, categoryCode: 'CARGO_DAMAGE', severity: 'SERIOUS' })).toMatchObject({ driver: true });
  });
  it('does not hold minor cases, cases without a truck, or closed cases', () => {
    expect(autoHoldScope({ ...base, categoryCode: 'PPE_NOT_USED' })).toBeNull();
    expect(autoHoldScope({ ...base, relatedVehicleId: null, categoryCode: 'ROAD_ACCIDENT' })).toBeNull();
    expect(autoHoldScope({ ...base, status: 'CLOSED', categoryCode: 'ROAD_ACCIDENT' })).toBeNull();
  });
  it('treats resolved, closed, rejected, cancelled and transferred as released', () => {
    for (const status of ['RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED', 'TRANSFERRED', 'DRAFT']) expect(isCaseOpen({ status })).toBe(false);
    for (const status of ['SUBMITTED', 'IN_PROGRESS', 'REOPENED', 'UNDER_INVESTIGATION']) expect(isCaseOpen({ status })).toBe(true);
  });
});

describe('assertNoSheqHold', () => {
  beforeEach(() => vi.clearAllMocks());
  it('passes when nothing is held', async () => {
    db.serviceReport.findMany.mockResolvedValue([]);
    await expect(assertNoSheqHold(db, { vehicleId: 'v1' })).resolves.toBeUndefined();
  });
  it('refuses a held truck with the case number', async () => {
    db.serviceReport.findMany.mockResolvedValue([{ id: 'r1', reportNumber: 'SR-2026-000001', categoryLabel: 'Road accident', heldVehicleId: 'v1' }]);
    await expect(assertNoSheqHold(db, { vehicleId: 'v1', driverId: 'd1' })).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('Truck is on SHEQ hold (SR-2026-000001') });
  });
});

describe('syncDispatchHold', () => {
  beforeEach(() => vi.clearAllMocks());
  it('puts an accident truck on hold and marks it ACCIDENT', async () => {
    const report = { ...base, categoryCode: 'ROAD_ACCIDENT', categoryLabel: 'Road accident', dispatchHold: false, dispatchHoldManualRelease: false };
    db.serviceReport.findUnique.mockResolvedValue(report);
    db.trailer.findFirst.mockResolvedValue({ id: 't1' });
    db.vehicle.findUnique.mockResolvedValue({ status: 'AVAILABLE', assignedDriverId: 'd1' });
    db.trailer.findUnique.mockResolvedValue({ status: 'AVAILABLE' });
    db.driverProfile.findUnique.mockResolvedValue({ opStatus: 'AVAILABLE', companyId: 'c1' });
    db.serviceReport.update.mockImplementation(async ({ data }) => ({ ...report, ...data }));
    db.serviceReport.findMany.mockResolvedValue([{ ...report, dispatchHold: true }]);
    db.serviceReport.count.mockResolvedValue(1);

    const out = await syncDispatchHold('r1', 'u1', db);
    expect(out).toMatchObject({ dispatchHold: true, dispatchHoldMode: 'AUTO', heldVehicleId: 'v1', heldTrailerId: 't1', heldDriverId: 'd1', heldVehiclePrevStatus: 'AVAILABLE' });
    expect(db.vehicle.update).toHaveBeenCalledWith({ where: { id: 'v1' }, data: { status: 'ACCIDENT' } });
    expect(db.trailer.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { status: 'OUT_OF_SERVICE' } });
    expect(db.driverProfile.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: { opStatus: 'SUSPENDED' } });
  });
  it('releases the hold and restores the truck once the case is closed', async () => {
    const report = { ...base, status: 'CLOSED', categoryCode: 'ROAD_ACCIDENT', dispatchHold: true, heldVehicleId: 'v1', heldTrailerId: null, heldDriverId: null };
    db.serviceReport.findUnique.mockResolvedValue(report);
    db.serviceReport.update.mockImplementation(async ({ data }) => ({ ...report, ...data }));
    db.serviceReport.findMany.mockResolvedValue([]);
    db.vehicle.findUnique.mockResolvedValue({ status: 'ACCIDENT' });
    db.serviceReport.findFirst.mockResolvedValue({ heldVehiclePrevStatus: 'AVAILABLE' });

    const out = await syncDispatchHold('r1', 'u1', db);
    expect(out.dispatchHold).toBe(false);
    expect(db.vehicle.update).toHaveBeenCalledWith({ where: { id: 'v1' }, data: { status: 'AVAILABLE' } });
  });
  it('never re-holds a case SHEQ released early', async () => {
    db.serviceReport.findUnique.mockResolvedValue({ ...base, categoryCode: 'ROAD_ACCIDENT', dispatchHold: false, dispatchHoldManualRelease: true });
    await syncDispatchHold('r1', 'u1', db);
    expect(db.serviceReport.update).not.toHaveBeenCalled();
  });
});
