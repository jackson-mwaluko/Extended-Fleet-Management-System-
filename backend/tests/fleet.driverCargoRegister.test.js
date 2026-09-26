import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {
  trip: { count: vi.fn(), findMany: vi.fn() }, vehicle: { findMany: vi.fn() }, tripDailyUpdate: { groupBy: vi.fn() },
} }));
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetPermissionScopeWhere: vi.fn() }));
import prisma from '../src/config/prisma.js';
import { fleetPermissionScopeWhere } from '../src/utils/fleetAccess.js';
import { listDriverCargoRecords } from '../src/controllers/fleet/driverCargoController.js';

beforeEach(() => {
  vi.clearAllMocks();
  fleetPermissionScopeWhere.mockResolvedValue({ companyId: { in: ['c1'] } });
  prisma.trip.count.mockResolvedValue(1);
  prisma.trip.findMany.mockResolvedValue([{ id: 't1', vehicleId: 'v1', number: 'TRIP1', loadedTonnes: 30,
    loadingRecords: [{ actualTonnage: 30 }], offloadingRecords: [{ offloadedTonnes: 29.4, offloadedDate: '2026-09-25T06:00:00Z' }] }]);
  prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T123ABC' }]);
  prisma.tripDailyUpdate.groupBy.mockResolvedValue([{ tripId: 't1', _min: { createdAt: '2026-09-24T06:00:00Z' } }]);
});
it.each(['loading', 'offloading'])('scopes the %s register by cargo duty and returns computed driver values', async (stage) => {
  const req = { user: { id: 'u1' }, actingCompanyId: 'c1', query: { stage, page: 2 } };
  const res = { json: vi.fn() }, next = vi.fn();
  await listDriverCargoRecords(req, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(fleetPermissionScopeWhere).toHaveBeenCalledWith(req.user, `fleet.cargo.${stage}.all`, 'c1', 'companyId', 'branchId');
  expect(prisma.trip.findMany.mock.calls[0][0]).toMatchObject({ where: { companyId: { in: ['c1'] }, tripKind: 'DISPATCH', deletedAt: null, [`${stage}Records`]: { some: {} } }, skip: 25, take: 25 });
  expect(res.json.mock.calls[0][0].data[0]).toMatchObject({ truck: 'T123ABC', varianceTonnage: 0.6, variancePercent: 2, tatHours: 24 });
});
it('rejects invalid register stages', async () => {
  const next = vi.fn();
  await listDriverCargoRecords({ query: { stage: 'anything' } }, {}, next);
  expect(next).toHaveBeenCalled();
  expect(prisma.trip.findMany).not.toHaveBeenCalled();
});
