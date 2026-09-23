import { it, expect, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {
  vehicle: { findMany: vi.fn() }, trip: { count: vi.fn().mockResolvedValue(1), findMany: vi.fn() },
} }));
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetScopeWhere: vi.fn().mockResolvedValue({ companyId: 'c1' }),
  fleetPermissionScopeWhere: vi.fn().mockResolvedValue({ companyId: 'c1' }), canAccessFleetCompany: vi.fn(), hasFleetPermission: vi.fn() }));
import prisma from '../src/config/prisma.js';
import { listShipments } from '../src/controllers/fleet/cargoController.js';
import { cargoListQuerySchema } from '../src/validators/cargoSchemas.js';
it('filters registration numbers before pagination and returns the actual registration', async () => {
  prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T970EMR' }]);
  prisma.trip.findMany.mockResolvedValue([{ id: 't1', companyId: 'c1', vehicleId: 'v1', shipmentNumber: 'SHP-1' }]);
  const query = cargoListQuerySchema.query.parse({ truckNumber: ' T970 ', limit: 100 });
  const res = { json: vi.fn() }, next = vi.fn();
  await listShipments({ user: { id: 'u1' }, query }, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(prisma.vehicle.findMany.mock.calls[0][0].where).toEqual({ companyId: 'c1', registrationNumber: { contains: 'T970', mode: 'insensitive' } });
  expect(prisma.trip.findMany.mock.calls[0][0].where.AND[0]).toMatchObject({ companyId: 'c1', vehicleId: { in: ['v1'] } });
  expect(res.json.mock.calls[0][0].data[0]).toMatchObject({ truckNumber: 'T970EMR', shipmentNumber: 'SHP-1' });
});
