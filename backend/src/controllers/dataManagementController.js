import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';

// Super Admin only. All deletes are soft (sets deletedAt).

function superAdminOnly(req) {
  if (req.user?.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Super Admin only');
}

// GET /data-management/counts?companyId=...
export const getCounts = asyncHandler(async (req, res) => {
  superAdminOnly(req);
  const companyId = req.query.companyId || null;
  const scope = companyId ? { companyId } : {};

  const [vehicles, trailers, drivers, users, complianceDocs] = await Promise.all([
    prisma.vehicle.count({ where: { ...scope, deletedAt: null } }),
    prisma.trailer.count({ where: { ...scope, deletedAt: null } }),
    prisma.driverProfile.count({ where: { ...scope, deletedAt: null } }),
    companyId ? Promise.resolve(null) : prisma.user.count({ where: { deletedAt: null } }),
    prisma.complianceDocument.count({ where: { ...scope } }),
  ]);

  res.json({ success: true, data: { vehicles, trailers, drivers, users, complianceDocs } });
});

// GET /data-management/list/:entity?companyId=...
export const listEntities = asyncHandler(async (req, res) => {
  superAdminOnly(req);
  const { entity } = req.params;
  const companyId = req.query.companyId || null;
  const scope = companyId ? { companyId } : {};

  const take = 500;
  let rows = [];

  if (entity === 'vehicles') {
    rows = await prisma.vehicle.findMany({
      where: { ...scope, deletedAt: null },
      select: { id: true, registrationNumber: true, make: true, model: true, status: true, companyId: true },
      orderBy: { registrationNumber: 'asc' }, take,
    });
  } else if (entity === 'trailers') {
    rows = await prisma.trailer.findMany({
      where: { ...scope, deletedAt: null },
      select: { id: true, registrationNumber: true, make: true, trailerType: true, companyId: true },
      orderBy: { registrationNumber: 'asc' }, take,
    });
  } else if (entity === 'drivers') {
    rows = await prisma.driverProfile.findMany({
      where: { ...scope, deletedAt: null },
      select: { id: true, operationalName: true, externalName: true, opStatus: true, companyId: true },
      orderBy: { operationalName: 'asc' }, take,
    });
  } else if (entity === 'users') {
    rows = await prisma.user.findMany({
      where: { deletedAt: null },
      select: { id: true, firstName: true, lastName: true, email: true, role: true, isActive: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], take,
    });
  } else if (entity === 'compliance') {
    rows = await prisma.complianceDocument.findMany({
      where: { ...scope },
      select: { id: true, ownerType: true, kind: true, typeCode: true, expiryDate: true, companyId: true },
      orderBy: { createdAt: 'desc' }, take,
    });
  } else {
    throw ApiError.badRequest('Unknown entity type');
  }

  res.json({ success: true, data: rows });
});

// POST /data-management/delete — bulk soft-delete selected ids for an entity
export const bulkDelete = asyncHandler(async (req, res) => {
  superAdminOnly(req);
  const { entity, ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) throw ApiError.badRequest('ids must be a non-empty array');
  if (ids.length > 500) throw ApiError.badRequest('Maximum 500 records per request');

  const now = new Date();
  let count = 0;

  if (entity === 'vehicles') {
    const result = await prisma.vehicle.updateMany({ where: { id: { in: ids }, deletedAt: null }, data: { deletedAt: now } });
    count = result.count;
  } else if (entity === 'trailers') {
    const result = await prisma.trailer.updateMany({ where: { id: { in: ids }, deletedAt: null }, data: { deletedAt: now } });
    count = result.count;
  } else if (entity === 'drivers') {
    const result = await prisma.driverProfile.updateMany({ where: { id: { in: ids }, deletedAt: null }, data: { deletedAt: now } });
    count = result.count;
  } else if (entity === 'users') {
    // Prevent self-deletion
    const safeIds = ids.filter((id) => id !== req.user.id);
    if (safeIds.length === 0) throw ApiError.badRequest('Cannot delete your own account');
    const result = await prisma.user.updateMany({ where: { id: { in: safeIds }, role: { not: 'SUPER_ADMIN' } }, data: { deletedAt: now, isActive: false } });
    count = result.count;
  } else if (entity === 'compliance') {
    const result = await prisma.complianceDocument.deleteMany({ where: { id: { in: ids } } });
    count = result.count;
  } else {
    throw ApiError.badRequest('Unknown entity type');
  }

  await logActivity({
    userId: req.user.id,
    action: 'BULK_DELETE',
    entity: entity.toUpperCase(),
    metadata: { count, ids: ids.slice(0, 20) },
    ipAddress: req.ip,
  });

  res.json({ success: true, data: { deleted: count } });
});
