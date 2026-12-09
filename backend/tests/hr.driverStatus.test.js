// HR employment status → Fleet driver status (suspend, off-board, reinstate).
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  const db = {
    employee: { findUnique: fn(), findMany: fn() },
    driverProfile: { findFirst: fn(), findMany: fn(), update: fn(), updateMany: fn() },
    driverStatusHistory: { findMany: fn(), updateMany: fn(), create: fn() },
    vehicleDriverAssignment: { updateMany: fn() },
    vehicle: { updateMany: fn() },
  };
  db.$transaction = vi.fn(async (cb) => cb(db));
  return { default: db };
});
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => ({})) }));

import prisma from '../src/config/prisma.js';
import { notify } from '../src/services/notification.service.js';
import { syncEmployeeDriverStatus, driverStatusForEmployee, syncAllEmployeeDriverStatuses } from '../src/services/hr/employeeDriverStatus.service.js';

const DRIVER = { id: 'd1', companyId: 'c1', opStatus: 'AVAILABLE', assignedVehicleId: 'v1', assignedCoordinatorId: 'tc1', operationalName: 'Test Driver', driverCode: 'DRV-1' };
const emp = (status) => ({ id: 'e1', status, firstName: 'Test', lastName: 'Driver', userId: 'u-driver' });

beforeEach(() => {
  vi.clearAllMocks();
  prisma.driverStatusHistory.findMany.mockResolvedValue([]);
  prisma.driverProfile.updateMany.mockResolvedValue({ count: 1 });
});

describe('employee status → driver status', () => {
  it('maps HR statuses', () => {
    expect(driverStatusForEmployee('SUSPENDED')).toBe('SUSPENDED');
    for (const s of ['RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED']) expect(driverStatusForEmployee(s)).toBe('TERMINATED');
    for (const s of ['ACTIVE', 'PROBATION', 'ON_LEAVE', 'DRAFT']) expect(driverStatusForEmployee(s)).toBeNull();
  });

  it('suspends the driver in Fleet, locked by HR, keeping the truck', async () => {
    prisma.employee.findUnique.mockImplementation(async ({ where }) => (where.id === 'e1' ? emp('SUSPENDED') : { userId: 'u-tc' }));
    prisma.driverProfile.findFirst.mockResolvedValue(DRIVER);
    const r = await syncEmployeeDriverStatus('e1', { reason: 'Disciplinary hearing', userId: 'hr1' });
    expect(r).toBe('restricted');
    const row = prisma.driverStatusHistory.create.mock.calls[0][0].data;
    expect(row).toMatchObject({ driverId: 'd1', previousStatus: 'AVAILABLE', newStatus: 'SUSPENDED', source: 'HR', hrLocked: true, reason: 'Disciplinary hearing', createdById: 'hr1' });
    expect(row.hrEventId).toMatch(/^employee:e1:/);
    expect(prisma.driverProfile.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: { opStatus: 'SUSPENDED' } });
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-driver' }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-tc', title: expect.stringContaining('suspended by HR') }));
  });

  it('off-boards a terminated driver and releases the truck', async () => {
    prisma.employee.findUnique.mockImplementation(async ({ where }) => (where.id === 'e1' ? emp('TERMINATED') : { userId: null }));
    prisma.driverProfile.findFirst.mockResolvedValue(DRIVER);
    await syncEmployeeDriverStatus('e1');
    expect(prisma.driverProfile.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: { opStatus: 'TERMINATED', isActive: false, assignedVehicleId: null } });
    expect(prisma.vehicleDriverAssignment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { driverId: 'd1', unassignedAt: null } }));
    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({ where: { id: 'v1', assignedDriverId: 'd1' }, data: { assignedDriverId: null } });
  });

  it('tells the coordinator when the driver is suspended mid-trip', async () => {
    prisma.employee.findUnique.mockImplementation(async ({ where }) => (where.id === 'e1' ? emp('SUSPENDED') : { userId: 'u-tc' }));
    prisma.driverProfile.findFirst.mockResolvedValue({ ...DRIVER, opStatus: 'ON_TRIP' });
    await syncEmployeeDriverStatus('e1');
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-tc', title: expect.stringContaining('while on a trip'), message: expect.stringContaining('hand-over') }));
  });

  it('does nothing twice', async () => {
    prisma.employee.findUnique.mockResolvedValue(emp('SUSPENDED'));
    prisma.driverProfile.findFirst.mockResolvedValue({ ...DRIVER, opStatus: 'SUSPENDED' });
    prisma.driverStatusHistory.findMany.mockResolvedValue([{ id: 'h1', newStatus: 'SUSPENDED' }]);
    expect(await syncEmployeeDriverStatus('e1')).toBeNull();
    expect(prisma.driverStatusHistory.create).not.toHaveBeenCalled();
  });

  it('reinstates the driver when HR sets the employee active again', async () => {
    prisma.employee.findUnique.mockImplementation(async ({ where }) => (where.id === 'e1' ? emp('ACTIVE') : { userId: 'u-tc' }));
    prisma.driverProfile.findFirst.mockResolvedValue({ ...DRIVER, opStatus: 'SUSPENDED' });
    prisma.driverStatusHistory.findMany.mockResolvedValue([{ id: 'h1', newStatus: 'SUSPENDED' }]);
    expect(await syncEmployeeDriverStatus('e1')).toBe('reinstated');
    expect(prisma.driverStatusHistory.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['h1'] }, resolvedAt: null } }));
    expect(prisma.driverProfile.updateMany).toHaveBeenCalledWith({ where: { id: 'd1', opStatus: { in: ['SUSPENDED'] } }, data: { opStatus: 'AVAILABLE', isActive: true } });
    expect(prisma.driverStatusHistory.create.mock.calls[0][0].data).toMatchObject({ newStatus: 'AVAILABLE', actionType: 'REINSTATEMENT', source: 'HR' });
  });

  it('never lifts a restriction HR did not raise', async () => {
    prisma.employee.findUnique.mockResolvedValue(emp('ACTIVE'));
    prisma.driverProfile.findFirst.mockResolvedValue({ ...DRIVER, opStatus: 'MEDICAL_RESTRICTION' });
    expect(await syncEmployeeDriverStatus('e1')).toBeNull();
    expect(prisma.driverProfile.updateMany).not.toHaveBeenCalled();
  });

  it('ignores employees who are not drivers', async () => {
    prisma.employee.findUnique.mockResolvedValue(emp('SUSPENDED'));
    prisma.driverProfile.findFirst.mockResolvedValue(null);
    expect(await syncEmployeeDriverStatus('e1')).toBeNull();
  });

  it('the hourly sweep catches up a suspension Fleet does not show yet', async () => {
    prisma.employee.findMany.mockResolvedValueOnce([{ id: 'e1', status: 'SUSPENDED' }]);
    prisma.driverStatusHistory.findMany.mockResolvedValueOnce([]).mockResolvedValue([]);
    prisma.driverProfile.findMany.mockResolvedValueOnce([{ employeeId: 'e1', opStatus: 'AVAILABLE' }]);
    prisma.employee.findUnique.mockImplementation(async ({ where }) => (where.id === 'e1' ? emp('SUSPENDED') : { userId: null }));
    prisma.driverProfile.findFirst.mockResolvedValue(DRIVER);
    expect(await syncAllEmployeeDriverStatuses()).toEqual({ restricted: 1, reinstated: 0 });
  });
});
