import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {
  trip: { count: vi.fn(), findMany: vi.fn() },
  vehicle: { findMany: vi.fn() },
  trailer: { findMany: vi.fn() },
  driverProfile: { findMany: vi.fn() },
  client: { findMany: vi.fn() },
  cargoType: { findMany: vi.fn() },
} }));
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetPermissionScopeWhere: vi.fn() }));
import prisma from '../src/config/prisma.js';
import { fleetPermissionScopeWhere } from '../src/utils/fleetAccess.js';
import { listDriverCargoRecords } from '../src/controllers/fleet/driverCargoController.js';

beforeEach(() => {
  vi.clearAllMocks();
  fleetPermissionScopeWhere.mockResolvedValue({ companyId: { in: ['c1'] } });
  prisma.trip.count.mockResolvedValue(1);
  prisma.trip.findMany.mockResolvedValue([{
    id: 't1', vehicleId: 'v1', trailerId: 'tr1', driverId: 'd1', number: 'TRIP1', loadedTonnes: 30,
    loadingPoint: 'OLIENTO', offloadingPoint: 'NDOLA', direction: 'NB', rate: 210,
    clientId: 'c1',
    loadingRecords: [{ actualTonnage: 30, loadedAt: '2026-10-01T00:00:00Z' }],
    offloadingRecords: [{ offloadedTonnes: 29.4, offloadedDate: '2026-09-25T06:00:00Z', actualRevenue: 6720 }],
  }]);
  prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T123ABC' }]);
  prisma.trailer.findMany.mockResolvedValue([{ id: 'tr1', registrationNumber: 'T797EPU' }]);
  prisma.driverProfile.findMany.mockResolvedValue([{ id: 'd1', operationalName: 'JOHN MUSHI' }]);
  prisma.client.findMany.mockResolvedValue([{ id: 'c1', name: 'POSEIDON' }]);
  prisma.cargoType.findMany.mockResolvedValue([]);
});
it.each(['loading', 'offloading'])('scopes the %s register by cargo duty and returns template-shaped rows', async (stage) => {
  const req = { user: { id: 'u1' }, actingCompanyId: 'c1', query: { stage, page: 2 } };
  const res = { json: vi.fn() }, next = vi.fn();
  await listDriverCargoRecords(req, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(fleetPermissionScopeWhere).toHaveBeenCalledWith(req.user, `fleet.cargo.${stage}.all`, 'c1', 'companyId', 'branchId');
  expect(prisma.trip.findMany.mock.calls[0][0]).toMatchObject({
    where: {
      companyId: { in: ['c1'] },
      tripKind: { in: ['DISPATCH', 'CARGO_MOVEMENT'] },
      deletedAt: null,
      [`${stage}Records`]: { some: { recordSource: 'CARGO_MOVEMENT' } },
    },
    skip: 25,
    take: 25,
  });
  const row = res.json.mock.calls[0][0].data[0];
  expect(row).toMatchObject({ truck: 'T123ABC', trailer: 'T797EPU', clientName: 'POSEIDON', tonnage: stage === 'loading' ? 30 : 29.4 });
  if (stage === 'loading') expect(row).toMatchObject({ loadingPoint: 'OLIENTO', destination: 'NDOLA', rate: 210 });
  else expect(row).toMatchObject({ offloadingPoint: 'NDOLA', revenue: 6720 });
});
it('rejects invalid register stages', async () => {
  const next = vi.fn();
  await listDriverCargoRecords({ query: { stage: 'anything' } }, {}, next);
  expect(next).toHaveBeenCalled();
  expect(prisma.trip.findMany).not.toHaveBeenCalled();
});
