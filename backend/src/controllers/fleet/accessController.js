import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { FLEET_PERMISSIONS, FLEET_ROLE_BUNDLES, isFleetPermission } from '../../config/fleetPermissions.js';
import { fleetPermissionsForUser } from '../../utils/fleetAccess.js';
import {
  getGlobalTcCapacities, setGlobalTcCapacities, getCompanyTcCapacity,
} from '../../services/fleet/capacity.service.js';

export const permissionCatalog = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: { permissions: FLEET_PERMISSIONS, bundles: FLEET_ROLE_BUNDLES } });
});

export const myPermissions = asyncHandler(async (req, res) => {
  const perms = await fleetPermissionsForUser(req.user, req.actingCompanyId || null);
  res.json({ success: true, data: perms });
});

export const listGrants = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.userId) where.userId = req.query.userId;
  if (req.query.companyId) where.companyId = req.query.companyId;
  const grants = await prisma.fleetAccessGrant.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
  res.json({ success: true, data: grants });
});

// Assign a bundle or a single permission to a user (optionally company-scoped).
export const createGrant = asyncHandler(async (req, res) => {
  const { userId, companyId = null, permission, bundle, reason } = req.body;
  if (!userId) throw ApiError.badRequest('userId is required');
  let keys = [];
  if (bundle) { keys = FLEET_ROLE_BUNDLES[bundle] || []; if (!keys.length) throw ApiError.badRequest('Unknown bundle'); }
  else if (permission) { if (!isFleetPermission(permission)) throw ApiError.badRequest('Unknown permission'); keys = [permission]; }
  else throw ApiError.badRequest('Provide a permission or a bundle');

  const created = [];
  for (const key of keys) {
    // eslint-disable-next-line no-await-in-loop
    const g = await prisma.fleetAccessGrant.upsert({
      where: { userId_permission_companyId: { userId, permission: key, companyId } },
      update: { isActive: true, reason: reason || null, grantedById: req.user.id, effectiveTo: null },
      create: { userId, companyId, permission: key, grantedById: req.user.id, reason: reason || null },
    });
    created.push(g);
  }
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FleetAccessGrant', entityId: userId, metadata: { count: created.length, bundle: bundle || null }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: created });
});

export const revokeGrant = asyncHandler(async (req, res) => {
  const g = await prisma.fleetAccessGrant.findUnique({ where: { id: req.params.id } });
  if (!g) throw ApiError.notFound('Grant not found');
  await prisma.fleetAccessGrant.update({ where: { id: g.id }, data: { isActive: false, effectiveTo: new Date() } });
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'FleetAccessGrant', entityId: g.id, ipAddress: req.ip });
  res.json({ success: true, data: { id: g.id, revoked: true } });
});

export const getConfiguration = asyncHandler(async (req, res) => {
  const companyId = req.query.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId required');
  let setting = await prisma.fleetSetting.findUnique({ where: { companyId } });
  if (!setting) setting = await prisma.fleetSetting.create({ data: { companyId } });
  const capacity = await getCompanyTcCapacity(companyId);
  res.json({ success: true, data: { ...setting, tcCapacity: capacity } });
});

export const updateConfiguration = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId required');
  const b = req.body;
  if (req.user.role !== 'SUPER_ADMIN' && ('maxTrucksPerCoordinator' in b || 'maxHandoverTrucksPerCoordinator' in b)) {
    throw ApiError.forbidden('Only the Super Administrator can change TC truck or handover capacity limits');
  }
  const data = {};
  for (const k of ['allowExternalDrivers', 'driverPaymentMode', 'fuelReservePercent', 'complianceAlertDays', 'requireSafetyBeforeDeparture']) if (k in b) data[k] = b[k];
  const parseOptionalLimit = (value, label) => {
    if (value == null || value === '' || Number(value) === 0) return null;
    const max = Number(value);
    if (!Number.isFinite(max) || max < 1 || max > 9999) throw ApiError.badRequest(`${label} must be between 1 and 9,999, or blank to inherit`);
    return Math.floor(max);
  };
  if ('maxTrucksPerCoordinator' in b) data.maxTrucksPerCoordinator = parseOptionalLimit(b.maxTrucksPerCoordinator, 'Company TC truck capacity');
  if ('maxHandoverTrucksPerCoordinator' in b) data.maxHandoverTrucksPerCoordinator = parseOptionalLimit(b.maxHandoverTrucksPerCoordinator, 'Company TC handover capacity');
  const setting = await prisma.fleetSetting.upsert({ where: { companyId }, update: data, create: { companyId, ...data } });
  const capacity = await getCompanyTcCapacity(companyId);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FleetSetting', entityId: setting.id, metadata: { maxTrucksPerCoordinator: data.maxTrucksPerCoordinator, maxHandoverTrucksPerCoordinator: data.maxHandoverTrucksPerCoordinator }, ipAddress: req.ip });
  res.json({ success: true, data: { ...setting, tcCapacity: capacity } });
});

export const getGlobalConfiguration = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await getGlobalTcCapacities() });
});

export const updateGlobalConfiguration = asyncHandler(async (req, res) => {
  if (req.user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the Super Administrator can change global Fleet capacity defaults');
  const data = await setGlobalTcCapacities(req.body || {});
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: 'fleet.capacity.defaults', metadata: data, ipAddress: req.ip });
  res.json({ success: true, data });
});
