import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const d = {
    driverStatusHistory: { findMany: vi.fn(), update: vi.fn(async (x) => x), updateMany: vi.fn(async () => ({ count: 1 })), create: vi.fn(async (x) => x) },
    driverProfile: { findUnique: vi.fn(), update: vi.fn(async (x) => x), updateMany: vi.fn(async () => ({ count: 1 })) },
    employee: { findUnique: vi.fn(async () => ({ userId: 'tcUser' })) },
  };
  d.$transaction = vi.fn(async (fn) => fn(d));
  return d;
});
const notify = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/notification.service.js', () => ({ notify, default: { notify } }));

const { statusPeriod, endExpiredStatusPeriods } = await import('../src/services/fleet/driverStatusPeriods.service.js');
const NOW = new Date('2026-11-20T10:00:00Z');

describe('driver status periods', () => {
  it('how long: days left, no end date, permanent', () => {
    expect(statusPeriod({ newStatus: 'ON_LEAVE', effectiveFrom: '2026-11-18', effectiveTo: '2026-11-25T10:00:00Z' }, NOW)).toMatchObject({ status: 'ON_LEAVE', daysLeft: 5, permanent: false, overdue: false });
    expect(statusPeriod({ newStatus: 'SUSPENDED', effectiveTo: null }, NOW)).toMatchObject({ until: null, daysLeft: null, permanent: false });
    expect(statusPeriod({ newStatus: 'TERMINATED' }, NOW)).toMatchObject({ permanent: true });
  });
});

describe('when leave or a suspension ends', () => {
  beforeEach(() => vi.clearAllMocks());

  it('the driver is Available again, the history says so, and their TC is told', async () => {
    db.driverStatusHistory.findMany.mockResolvedValue([{ id: 'h1', companyId: 'c1', driverId: 'd1', newStatus: 'ON_LEAVE', effectiveTo: new Date('2026-11-19'), createdById: 'u1' }]);
    db.driverProfile.findUnique.mockResolvedValue({ id: 'd1', opStatus: 'ON_LEAVE', assignedCoordinatorId: 'tc1', operationalName: 'Ali' });
    expect(await endExpiredStatusPeriods(NOW)).toBe(1);
    expect(db.driverStatusHistory.updateMany).toHaveBeenCalledWith({ where: { id: 'h1', resolvedAt: null }, data: { resolvedAt: NOW } });
    expect(db.driverProfile.updateMany).toHaveBeenCalledWith({ where: { id: 'd1', opStatus: 'ON_LEAVE' }, data: { opStatus: 'AVAILABLE' } });
    expect(db.driverStatusHistory.create.mock.calls[0][0].data).toMatchObject({ newStatus: 'AVAILABLE', actionType: 'REINSTATEMENT' });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'tcUser', title: 'Driver available again' })));
    // Only temporary, Fleet-set statuses whose end date has passed.
    expect(db.driverStatusHistory.findMany.mock.calls[0][0].where).toMatchObject({ resolvedAt: null, hrLocked: false, newStatus: { in: ['ON_LEAVE', 'SUSPENDED', 'MEDICAL_RESTRICTION'] } });
  });

  it('a driver whose status already changed is only closed off, not reset', async () => {
    db.driverStatusHistory.findMany.mockResolvedValue([{ id: 'h2', driverId: 'd2', newStatus: 'SUSPENDED', effectiveTo: new Date('2026-11-19') }]);
    db.driverProfile.findUnique.mockResolvedValue({ id: 'd2', opStatus: 'TERMINATED' });
    expect(await endExpiredStatusPeriods(NOW)).toBe(0);
    expect(db.driverProfile.update).not.toHaveBeenCalled();
    expect(db.driverProfile.updateMany).not.toHaveBeenCalled();
    expect(db.driverStatusHistory.update).toHaveBeenCalledWith({ where: { id: 'h2' }, data: { resolvedAt: NOW } });
  });
});
