import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    driverProfile: { findMany: vi.fn() },
    vehicle: { findMany: vi.fn() },
    employee: { findMany: vi.fn() },
    trailer: { findMany: vi.fn() },
  },
}));

import prisma from '../src/config/prisma.js';
import { fleetSummaries, licenceStatus } from '../src/services/hr/employeeFleet.service.js';

const now = new Date('2026-12-09T08:00:00Z');

beforeEach(() => {
  vi.clearAllMocks();
  prisma.employee.findMany.mockResolvedValue([{ id: 'coord1', firstName: 'Neema', lastName: 'Joseph' }]);
  prisma.trailer.findMany.mockResolvedValue([{ id: 't1', registrationNumber: 'T 100 TRL', assignedVehicleId: 'v1' }]);
});

describe('licenceStatus', () => {
  it('classifies missing, expired, expiring and valid licences', () => {
    expect(licenceStatus(null, now)).toBe('MISSING');
    expect(licenceStatus('2026-12-01', now)).toBe('EXPIRED');
    expect(licenceStatus('2026-12-30', now)).toBe('EXPIRING');
    expect(licenceStatus('2027-06-01', now)).toBe('VALID');
  });
});

describe('fleetSummaries', () => {
  it('returns nothing (and reads nothing more) when no employee is a driver', async () => {
    prisma.driverProfile.findMany.mockResolvedValue([]);
    const out = await fleetSummaries(['e1', 'e2'], now);
    expect(out.size).toBe(0);
    expect(prisma.vehicle.findMany).not.toHaveBeenCalled();
  });

  it('joins driver, truck (truck side wins), trailer, coordinator and licence with a fixed number of reads', async () => {
    prisma.driverProfile.findMany.mockResolvedValue([
      { id: 'dp1', employeeId: 'e1', driverCode: 'DRV-0001', opStatus: 'ASSIGNED', category: 'LONG_HAUL', isActive: true, licenceNumber: 'L1', licenceClass: 'E', licenceExpiry: new Date('2026-12-20'), assignedVehicleId: 'v9', assignedCoordinatorId: 'coord1' },
      { id: 'dp2', employeeId: 'e2', driverCode: 'DRV-0002', opStatus: 'AVAILABLE', category: 'LOCAL', isActive: true, licenceNumber: null, licenceClass: null, licenceExpiry: null, assignedVehicleId: 'v2', assignedCoordinatorId: null },
    ]);
    prisma.vehicle.findMany.mockResolvedValue([
      { id: 'v1', registrationNumber: 'T 123 ABC', status: 'IN_TRANSIT', assignedDriverId: 'dp1' },
      { id: 'v9', registrationNumber: 'T 999 OLD', status: 'AVAILABLE', assignedDriverId: null },
      { id: 'v2', registrationNumber: 'T 222 XYZ', status: 'AVAILABLE', assignedDriverId: null },
    ]);
    const out = await fleetSummaries(['e1', 'e2', 'e3'], now);

    expect(out.get('e1')).toMatchObject({
      driverCode: 'DRV-0001',
      truck: { id: 'v1', registrationNumber: 'T 123 ABC' },
      trailer: { id: 't1', registrationNumber: 'T 100 TRL' },
      coordinator: { id: 'coord1', name: 'Neema Joseph' },
      licence: { status: 'EXPIRING' },
    });
    expect(out.get('e2')).toMatchObject({ truck: { id: 'v2' }, trailer: null, coordinator: null, licence: { status: 'MISSING' } });
    expect(out.has('e3')).toBe(false);
    for (const m of ['driverProfile', 'vehicle', 'employee', 'trailer']) expect(prisma[m].findMany).toHaveBeenCalledTimes(1);
  });
});
