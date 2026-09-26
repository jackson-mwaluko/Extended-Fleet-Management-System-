import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { fleetPermissionScopeWhere } from '../../utils/fleetAccess.js';
import { driverCargoMetrics } from '../../services/fleet/driverCargoMetrics.js';

export const listDriverCargoRecords = asyncHandler(async (req, res) => {
  const stage = req.query.stage;
  if (!['loading', 'offloading'].includes(stage)) throw ApiError.badRequest('Choose loading or offloading');
  const scope = await fleetPermissionScopeWhere(req.user, `fleet.cargo.${stage}.all`, req.actingCompanyId, 'companyId', 'branchId');
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const limit = 25;
  const relation = stage === 'loading' ? 'loadingRecords' : 'offloadingRecords';
  const where = { ...scope, deletedAt: null, tripKind: 'DISPATCH', [relation]: { some: {} } };
  const [total, trips] = await Promise.all([
    prisma.trip.count({ where }),
    prisma.trip.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (page - 1) * limit, take: limit,
      include: { loadingRecords: { orderBy: { createdAt: 'desc' }, take: 1 }, offloadingRecords: { orderBy: { createdAt: 'desc' }, take: 1 } } }),
  ]);
  const [vehicles, starts] = trips.length ? await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: trips.map((t) => t.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }),
    prisma.tripDailyUpdate.groupBy({ by: ['tripId'], where: { tripId: { in: trips.map((t) => t.id) }, status: 'LOADING' }, _min: { createdAt: true } }),
  ]) : [[], []];
  const data = trips.map((trip) => ({
    id: trip.id, number: trip.number, status: trip.status,
    truck: vehicles.find((v) => v.id === trip.vehicleId)?.registrationNumber || '',
    origin: trip.origin, destination: trip.destination,
    loadedAt: trip.loadingRecords[0]?.loadedAt,
    ...driverCargoMetrics(trip, trip.loadingRecords[0], trip.offloadingRecords[0], starts.find((s) => s.tripId === trip.id)?._min.createdAt),
  }));
  res.json({ success: true, data, total, page, limit });
});
