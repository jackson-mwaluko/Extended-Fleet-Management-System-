import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { fleetPermissionScopeWhere } from '../../utils/fleetAccess.js';
import { displayCurrencyFor } from '../../utils/displayCurrency.js';
import { CARGO_KIND, CARGO_RECORD_SOURCE } from '../../services/fleet/cargoMovement.service.js';
import { loadDriverCargoRegisterMaps, mapDriverCargoRegisterRow } from '../../services/fleet/driverCargoRegister.service.js';

export const listDriverCargoRecords = asyncHandler(async (req, res) => {
  const stage = req.query.stage;
  if (!['loading', 'offloading'].includes(stage)) throw ApiError.badRequest('Choose loading or offloading');
  const scope = await fleetPermissionScopeWhere(req.user, `fleet.cargo.${stage}.all`, req.actingCompanyId, 'companyId', 'branchId');
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const limit = 25;
  const relation = stage === 'loading' ? 'loadingRecords' : 'offloadingRecords';
  const where = {
    ...scope,
    deletedAt: null,
    tripKind: { in: ['DISPATCH', CARGO_KIND] },
    [relation]: { some: { recordSource: CARGO_RECORD_SOURCE } },
  };
  const recordInclude = { where: { recordSource: CARGO_RECORD_SOURCE }, orderBy: { createdAt: 'desc' }, take: 1 };
  const [total, trips] = await Promise.all([
    prisma.trip.count({ where }),
    prisma.trip.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        loadingRecords: recordInclude,
        offloadingRecords: recordInclude,
      },
    }),
  ]);
  const [maps, display] = await Promise.all([loadDriverCargoRegisterMaps(prisma, trips), displayCurrencyFor(req.user)]);
  const data = trips.map((trip) => mapDriverCargoRegisterRow(trip, maps, stage, display));
  res.json({ success: true, data, total, page, limit });
});
