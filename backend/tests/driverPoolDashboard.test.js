import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  driverProfile: { findMany: vi.fn(), count: vi.fn() },
  employee: { findMany: vi.fn() },
  vehicle: { findMany: vi.fn() },
  vehicleDriverAssignment: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const { driverPoolSummary } = await import('../src/services/fleet/driverPoolDashboard.service.js');

const NOW = new Date('2026-11-19T12:00:00Z');
describe('Driver Pool dashboard data', () => {
  it('counts the pool, no truck, no login and licences ending; lists the pool with each last truck', async () => {
    db.driverProfile.findMany.mockResolvedValue([
      { id: 'p1', operationalName: 'Rama', category: 'RESERVE', assignedVehicleId: null, opStatus: 'AVAILABLE', employeeId: 'e1', createdAt: new Date('2026-11-18') },
      { id: 'd2', operationalName: 'Ali', category: 'GENERAL', assignedVehicleId: 'v1', opStatus: 'ON_TRIP', employeeId: null, licenceExpiry: new Date('2026-12-01'), createdAt: new Date('2026-10-01') },
      { id: 'd3', operationalName: 'Baraka', category: 'GENERAL', assignedVehicleId: null, opStatus: 'AVAILABLE', employeeId: null, createdAt: new Date('2026-09-01') },
    ]);
    db.driverProfile.count.mockResolvedValue(2);
    db.employee.findMany.mockResolvedValue([{ id: 'e1', firstName: 'Rama', lastName: 'R', userId: 'u1' }]);
    db.vehicle.findMany.mockImplementation(async ({ where }) => (where.id.in.includes('v1') ? [{ id: 'v1', registrationNumber: 'T 100 AAA', primaryPhotoUrl: null }] : [{ id: 'v9', registrationNumber: 'T 900 ZZZ' }]));
    db.vehicleDriverAssignment.findMany.mockResolvedValue([{ driverId: 'p1', vehicleId: 'v9', unassignedAt: new Date('2026-11-10') }]);
    db.user.findMany.mockResolvedValue([{ id: 'u1', isActive: true }]);

    const r = await driverPoolSummary({ companyId: 'c1' }, { now: NOW });
    expect(r.totals).toMatchObject({ drivers: 3, inPool: 1, noTruck: 1, noLogin: 2, licenceExpiring: 1, onTrip: 1, former: 2 });
    expect(r.pool.map((d) => d.name)).toEqual(['Rama']);
    expect(r.pool[0].lastTruck.registrationNumber).toBe('T 900 ZZZ');
    expect(r.pool[0].hasLogin).toBe(true);
    expect(r.recent[0].name).toBe('Rama');
    // Former drivers are left out of the list.
    expect(db.driverProfile.findMany.mock.calls[0][0].where.opStatus).toEqual({ notIn: ['TERMINATED', 'INACTIVE'] });
  });
});
