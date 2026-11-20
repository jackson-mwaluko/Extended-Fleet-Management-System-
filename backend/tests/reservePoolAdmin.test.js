import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  driverProfile: { findMany: vi.fn(), findFirst: vi.fn() },
  employee: { findMany: vi.fn() },
  vehicle: { findMany: vi.fn() },
  company: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/utils/companyScope.js', () => ({ companyScopeWhere: vi.fn(async () => ({ companyId: { in: ['c1'] } })) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
const provisioning = vi.hoisted(() => ({
  createLoginForDriver: vi.fn(async (driver) => ({ employee: { id: 'e9' }, profile: driver, user: { id: 'u9' }, loginIdentifier: 'rama.reserve', tempPassword: 'Temp-1234' })),
  assertStartingPassword: vi.fn((p) => p),
}));
vi.mock('../src/services/fleet/userProvisioning.service.js', () => provisioning);

const { listReservePool, createReservePoolLogin } = await import('../src/controllers/userController.js');

const run = async (handler, req) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let error = null;
  await handler({ user: { id: 'admin', role: 'ICT_ADMIN' }, query: {}, params: {}, body: {}, ...req }, res, (e) => { error = e; });
  if (error) throw error;
  return res;
};

describe('reserve drivers for admins (Users & Roles)', () => {
  it('lists every reserve driver, with or without a login, in the pool or on a truck', async () => {
    db.driverProfile.findMany.mockResolvedValue([
      { id: 'd1', companyId: 'c1', externalName: 'Rama Reserve', externalPhone: '0712', licenceNumber: 'L1', employeeId: null, assignedVehicleId: null, opStatus: 'AVAILABLE', createdAt: new Date('2026-11-18') },
      { id: 'd2', companyId: 'c1', employeeId: 'e2', assignedVehicleId: 'v2', opStatus: 'AVAILABLE', createdAt: new Date('2026-11-10') },
    ]);
    db.employee.findMany.mockResolvedValue([{ id: 'e2', firstName: 'Ali', lastName: 'Active', phone: '0713', userId: 'u2' }]);
    db.vehicle.findMany.mockResolvedValue([{ id: 'v2', registrationNumber: 'T 200 BBB' }]);
    db.company.findMany.mockResolvedValue([{ id: 'c1', name: 'Six', shortName: 'SCG' }]);
    db.user.findMany.mockResolvedValue([{ id: 'u2', email: 'ali@x', isActive: true, lastLoginAt: null }]);

    const res = await run(listReservePool, {});
    const where = db.driverProfile.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ category: 'RESERVE', deletedAt: null, isActive: true, companyId: { in: ['c1'] } });
    expect(where.opStatus.notIn).toEqual(['TERMINATED', 'INACTIVE']);
    const [rama, ali] = res.body.data;
    expect(rama).toMatchObject({ name: 'Rama Reserve', inPool: true, login: null, truck: null });
    expect(ali).toMatchObject({ name: 'Ali Active', inPool: false, truck: 'T 200 BBB', login: { email: 'ali@x' } });
    expect(res.body.meta).toEqual({ total: 2, withoutLogin: 1 });

    const searched = await run(listReservePool, { query: { search: 't 200' } });
    expect(searched.body.data.map((r) => r.id)).toEqual(['d2']);
  });

  it('creates a login only for a driver in the admin\'s companies', async () => {
    db.driverProfile.findFirst.mockResolvedValueOnce({ id: 'd1', companyId: 'c1' });
    const res = await run(createReservePoolLogin, { params: { driverId: 'd1' } });
    expect(db.driverProfile.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'd1', companyId: { in: ['c1'] }, deletedAt: null });
    expect(res.statusCode).toBe(201);
    expect(res.body.data).toMatchObject({ loginIdentifier: 'rama.reserve', temporaryPassword: 'Temp-1234' });

    db.driverProfile.findFirst.mockResolvedValueOnce(null);
    await expect(run(createReservePoolLogin, { params: { driverId: 'elsewhere' } })).rejects.toThrow('Driver not found');
  });
});
