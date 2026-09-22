import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { FLEET_PERMISSIONS, FLEET_ROLE_BUNDLES, isFleetPermission, hasFleetRoleBundle } from '../../config/fleetPermissions.js';
import { fleetPermissionsForUser } from '../../utils/fleetAccess.js';
import {
  getGlobalTcCapacities, setGlobalTcCapacities, getCompanyTcCapacity,
  getComplianceReviewEnabled, setComplianceReviewEnabled,
} from '../../services/fleet/capacity.service.js';
import { roleMatrixSnapshot, setRolePermission, syncRoleToExistingUsers, previewRoleSync, effectiveRoleBundle } from '../../services/fleet/roleBundle.service.js';

// Bundles reflect current Role Permission Matrix overrides, not just the
// hardcoded defaults — otherwise assigning "Custom Assignable" (or any
// edited bundle) here would show stale contents from before the edit.
export const permissionCatalog = asyncHandler(async (_req, res) => {
  const bundles = await roleMatrixSnapshot(Object.keys(FLEET_ROLE_BUNDLES));
  res.json({ success: true, data: { permissions: FLEET_PERMISSIONS, bundles } });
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
// Assigning a bundle also remembers the assignment (FleetBundleAssignment) so
// that editing the bundle's permissions later — in the Role Permission Matrix
// — can find this person again and re-sync them, even though a bundle like
// WORKSHOP_MANAGER or a custom one is not their actual User.role.
export const createGrant = asyncHandler(async (req, res) => {
  const { userId, companyId = null, permission, bundle, reason } = req.body;
  if (!userId) throw ApiError.badRequest('userId is required');
  let keys = [];
  if (bundle) { if (!hasFleetRoleBundle(bundle)) throw ApiError.badRequest('Unknown bundle'); keys = await effectiveRoleBundle(bundle); }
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
  if (bundle) {
    await prisma.fleetBundleAssignment.upsert({
      where: { userId_bundle_companyId: { userId, bundle, companyId } },
      update: { assignedById: req.user.id },
      create: { userId, companyId, bundle, assignedById: req.user.id },
    });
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

// GET /fleet/permissions/role-matrix — current effective bundle per role
// (admin overrides merged with the hardcoded defaults), for the Role
// Permission Matrix admin screen.
export const getRoleMatrix = asyncHandler(async (req, res) => {
  const roles = Object.keys(FLEET_ROLE_BUNDLES);
  const matrix = await roleMatrixSnapshot(roles);
  res.json({ success: true, data: { permissions: FLEET_PERMISSIONS, roles, matrix } });
});

// PUT /fleet/permissions/role-matrix — toggle one permission for one role.
// Logged as GRANT or REVOKE (not a generic UPDATE) with the before/after value,
// so the audit trail actually says what changed instead of just the new state.
export const updateRoleMatrix = asyncHandler(async (req, res) => {
  const { role, permission, enabled } = req.body;
  if (!role || !(role in FLEET_ROLE_BUNDLES)) throw ApiError.badRequest('Unknown role');
  if (!permission) throw ApiError.badRequest('permission is required');
  const { row, previousEnabled } = await setRolePermission(role, permission, !!enabled, req.user.id);
  await logActivity({
    userId: req.user.id, action: enabled ? 'GRANT' : 'REVOKE', entity: 'FleetRolePermissionOverride', entityId: row.id,
    metadata: { role, permission, from: previousEnabled, to: !!enabled }, ipAddress: req.ip,
  });
  res.json({ success: true, data: row });
});

// GET /fleet/permissions/role-matrix/:role/sync-preview — read-only: what
// Sync would change right now (who it would touch, what it would revoke and
// grant), for the confirmation dialog shown before Sync is actually run.
export const previewSyncRoleMatrix = asyncHandler(async (req, res) => {
  const { role } = req.params;
  if (!role || !(role in FLEET_ROLE_BUNDLES)) throw ApiError.badRequest('Unknown role');
  const plan = await previewRoleSync(role);
  res.json({ success: true, data: { role, ...plan } });
});

// POST /fleet/permissions/role-matrix/:role/sync — apply the role's current
// bundle to every existing active user holding that role. Logs exactly which
// permissions were revoked/granted and which users were touched, not just a
// count, so a sync's audit trail is actually reviewable after the fact.
export const syncRoleMatrix = asyncHandler(async (req, res) => {
  const { role } = req.params;
  if (!role || !(role in FLEET_ROLE_BUNDLES)) throw ApiError.badRequest('Unknown role');
  const result = await syncRoleToExistingUsers(role, req.user.id);
  await logActivity({
    userId: req.user.id, action: 'SYNC', entity: 'FleetRolePermissionOverride', entityId: role,
    metadata: {
      role, usersUpdated: result.usersUpdated, revokedPermissions: result.revokedPermissions,
      grantedPermissions: result.grantedPermissions, affectedUsers: result.affectedUsers.map((u) => u.email),
    },
    ipAddress: req.ip,
  });
  res.json({ success: true, data: { role, ...result } });
});

export const getGlobalConfiguration = asyncHandler(async (req, res) => {
  const [capacities, complianceReviewEnabled] = await Promise.all([getGlobalTcCapacities(), getComplianceReviewEnabled()]);
  res.json({ success: true, data: { ...capacities, complianceReviewEnabled } });
});

export const updateGlobalConfiguration = asyncHandler(async (req, res) => {
  if (req.user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the Super Administrator can change global Fleet defaults');
  const data = await setGlobalTcCapacities(req.body || {});
  if ('complianceReviewEnabled' in req.body) {
    data.complianceReviewEnabled = await setComplianceReviewEnabled(!!req.body.complianceReviewEnabled);
  } else {
    data.complianceReviewEnabled = await getComplianceReviewEnabled();
  }
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: 'fleet.capacity.defaults', metadata: data, ipAddress: req.ip });
  res.json({ success: true, data });
});
