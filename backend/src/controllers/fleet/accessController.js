import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { FLEET_PERMISSIONS, ROLE_MATRIX_PERMISSIONS, FLEET_PERMISSION_KEYS, FLEET_ROLE_BUNDLES, isFleetPermission, hasFleetRoleBundle } from '../../config/fleetPermissions.js';
import { invalidateUserPermissions } from '../../services/access/permissions.service.js';
import { fleetPermissionsForUser } from '../../utils/fleetAccess.js';
import { heldBundleConflict, liveAssignments, revokeAssignment } from '../../services/fleet/bundleAssignment.service.js';
import {
  getGlobalTcCapacities, setGlobalTcCapacities, getCompanyTcCapacity,
  getComplianceReviewEnabled, setComplianceReviewEnabled,
} from '../../services/fleet/capacity.service.js';
import { roleMatrixSnapshot, setRolePermission, syncRoleToExistingUsers, previewRoleSync, effectiveRoleBundle, applyRolePermissionToHolders } from '../../services/fleet/roleBundle.service.js';

const delegationStatus = (row, at = new Date()) => {
  if (row.revokedAt) return 'REVOKED';
  if (new Date(row.effectiveFrom) > at) return 'SCHEDULED';
  if (new Date(row.effectiveTo) < at) return 'EXPIRED';
  return 'ACTIVE';
};

const actorMap = async (rows) => {
  const ids = [...new Set(rows.flatMap((row) => [row.grantedById, row.revokedById, ...(row.history || []).map((h) => h.actorId)]).filter(Boolean))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  return new Map(users.map((user) => [user.id, user]));
};

// Bundles reflect current Role Permission Matrix overrides, not just the
// hardcoded defaults — otherwise assigning "Custom Assignable" (or any
// edited bundle) here would show stale contents from before the edit.
export const permissionCatalog = asyncHandler(async (_req, res) => {
  const snapshot = await roleMatrixSnapshot(Object.keys(FLEET_ROLE_BUNDLES));
  const bundles = Object.fromEntries(Object.entries(snapshot).map(([role, permissions]) => [role, permissions.filter(isFleetPermission)]));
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
  // Who holds each grant and for which company, so the list reads as people rather than ids.
  const userIds = [...new Set(grants.map((g) => g.userId).filter(Boolean))];
  const companyIds = [...new Set(grants.map((g) => g.companyId).filter(Boolean))];
  const [users, companies] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true, role: true } }).catch(() => []) : [],
    companyIds.length ? prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }).catch(() => []) : [],
  ]);
  const userBy = new Map(users.map((u) => [u.id, u]));
  const companyBy = new Map(companies.map((c) => [c.id, c.name]));
  res.json({
    success: true,
    data: grants.map((g) => ({ ...g, user: userBy.get(g.userId) || null, companyName: g.companyId ? companyBy.get(g.companyId) || null : null })),
  });
});

// Assign a bundle or a single permission to a user (optionally company-scoped).
// Assigning a bundle also remembers the assignment (FleetBundleAssignment) so
// that editing the bundle's permissions later — in the Role Permission Matrix
// — can find this person again and re-sync them, even though a bundle like
// WORKSHOP_MANAGER or a custom one is not their actual User.role.
export const createGrant = asyncHandler(async (req, res) => {
  const { userId, permission, bundle, reason } = req.body;
  // No company chosen means every company (group-wide): stored as null.
  const companyId = req.body.companyId || null;
  if (!userId) throw ApiError.badRequest('userId is required');
  let keys = [];
  if (bundle) { if (!hasFleetRoleBundle(bundle)) throw ApiError.badRequest('Unknown bundle'); keys = await effectiveRoleBundle(bundle); }
  else if (permission) { if (!isFleetPermission(permission)) throw ApiError.badRequest('Unknown permission'); keys = [permission]; }
  else throw ApiError.badRequest('Provide a permission or a bundle');

  // Lock the person's user row for the whole check-and-write, so two grants at
  // once cannot both pass the "one role, once" check or both create a grant.
  // The check runs after the lock, so it sees anything a competing grant committed.
  const created = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    // One role, once: a person never gets the same role twice.
    if (bundle) {
      const held = await liveAssignments({ userId, bundle });
      const ids = [...new Set([companyId, ...held.map((a) => a.companyId)].filter(Boolean))];
      const companies = ids.length ? await prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }).catch(() => []) : [];
      const names = new Map(companies.map((c) => [c.id, c.name]));
      const why = heldBundleConflict(held, companyId, (id) => names.get(id) || 'that company');
      if (why) {
        const who = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } }).catch(() => null);
        const name = [who?.firstName, who?.lastName].filter(Boolean).join(' ') || 'This person';
        throw ApiError.conflict(`${name} ${why}.`);
      }
    }

    const rows = [];
    for (const key of keys) {
      // eslint-disable-next-line no-await-in-loop
      // Find then update or create: an upsert on the (user, permission, company)
      // key cannot match a group-wide grant, whose company is null.
      const existing = await tx.fleetAccessGrant.findFirst({ where: { userId, permission: key, companyId } });
      const g = existing
        ? await tx.fleetAccessGrant.update({ where: { id: existing.id }, data: { isActive: true, reason: reason || null, grantedById: req.user.id, effectiveTo: null } })
        : await tx.fleetAccessGrant.create({ data: { userId, companyId, permission: key, grantedById: req.user.id, reason: reason || null } });
      rows.push(g);
    }
    if (bundle) {
      const assigned = await tx.fleetBundleAssignment.findFirst({ where: { userId, bundle, companyId } });
      if (assigned) await tx.fleetBundleAssignment.update({ where: { id: assigned.id }, data: { assignedById: req.user.id } });
      else await tx.fleetBundleAssignment.create({ data: { userId, companyId, bundle, assignedById: req.user.id } });
    }
    return rows;
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FleetAccessGrant', entityId: userId, metadata: { count: created.length, bundle: bundle || null }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: created });
});

export const revokeGrant = asyncHandler(async (req, res) => {
  const g = await prisma.fleetAccessGrant.findUnique({ where: { id: req.params.id } });
  if (!g) throw ApiError.notFound('Grant not found');
  await prisma.fleetAccessGrant.update({ where: { id: g.id }, data: { isActive: false, effectiveTo: new Date() } });
  invalidateUserPermissions();
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'FleetAccessGrant', entityId: g.id, metadata: { permission: g.permission, reason: req.body?.reason || null }, ipAddress: req.ip });
  res.json({ success: true, data: { id: g.id, revoked: true } });
});

export const listDelegations = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.userId) where.userId = req.query.userId;
  if (req.query.companyId) where.companyId = req.query.companyId;
  const rows = await prisma.fleetAccessDelegation.findMany({ where, include: { history: { orderBy: { createdAt: 'desc' } } }, orderBy: { createdAt: 'desc' }, take: 500 });
  const actors = await actorMap(rows);
  res.json({ success: true, data: rows.map((row) => {
    const status = delegationStatus(row);
    const history = row.history.map((entry) => ({ ...entry, actor: actors.get(entry.actorId) || null }));
    if (status === 'EXPIRED' && !history.some((entry) => entry.action === 'EXPIRED')) history.unshift({ id: `expired-${row.id}`, delegationId: row.id, action: 'EXPIRED', actorId: null, actor: null, reason: 'Scheduled access period ended', createdAt: row.effectiveTo });
    return { ...row, status, grantedBy: actors.get(row.grantedById) || null, revokedBy: actors.get(row.revokedById) || null, history };
  }) });
});

export const listDelegationBranches = asyncHandler(async (req, res) => {
  if (!req.query.companyId) return res.json({ success: true, data: [] });
  const rows = await prisma.branch.findMany({ where: { companyId: req.query.companyId, isActive: true, deletedAt: null }, select: { id: true, name: true, code: true, companyId: true }, orderBy: { name: 'asc' } });
  res.json({ success: true, data: rows });
});

export const createDelegation = asyncHandler(async (req, res) => {
  const { userId, companyId, branchId = null, canLoad = false, canOffload = false, effectiveFrom, effectiveTo, reason } = req.body || {};
  if (!userId || !companyId) throw ApiError.badRequest('User and company are required');
  if (!canLoad && !canOffload) throw ApiError.badRequest('Select loading, offloading, or both');
  if (!String(reason || '').trim()) throw ApiError.badRequest('Reason for access is required');
  const starts = new Date(effectiveFrom); const ends = new Date(effectiveTo);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime())) throw ApiError.badRequest('Valid start and expiry dates are required');
  if (ends <= starts) throw ApiError.badRequest('Expiry must be after the start date');
  const [target, company, branch] = await Promise.all([
    prisma.user.findFirst({ where: { id: userId, isActive: true }, select: { id: true } }),
    prisma.company.findFirst({ where: { id: companyId, isActive: true }, select: { id: true } }),
    branchId ? prisma.branch.findFirst({ where: { id: branchId, companyId, isActive: true, deletedAt: null }, select: { id: true } }) : null,
  ]);
  if (!target) throw ApiError.notFound('Active user not found');
  if (!company) throw ApiError.notFound('Active company not found');
  if (branchId && !branch) throw ApiError.badRequest('The selected branch does not belong to that company');
  const data = { userId, companyId, branchId: branchId || null, canLoad: !!canLoad, canOffload: !!canOffload, effectiveFrom: starts, effectiveTo: ends, reason: String(reason).trim(), grantedById: req.user.id };
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.fleetAccessDelegation.create({ data });
    await tx.fleetAccessDelegationHistory.create({ data: { delegationId: created.id, action: 'GRANTED', actorId: req.user.id, reason: created.reason, snapshot: { ...data, effectiveFrom: starts.toISOString(), effectiveTo: ends.toISOString() } } });
    return created;
  });
  await logActivity({ userId: req.user.id, action: 'GRANT', entity: 'FleetAccessDelegation', entityId: row.id, metadata: { userId, companyId, branchId, canLoad, canOffload, effectiveFrom: starts, effectiveTo: ends }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { ...row, status: delegationStatus(row) } });
});

export const revokeDelegation = asyncHandler(async (req, res) => {
  const current = await prisma.fleetAccessDelegation.findUnique({ where: { id: req.params.id } });
  if (!current) throw ApiError.notFound('Delegated access not found');
  if (current.revokedAt) throw ApiError.badRequest('This delegated access is already revoked');
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('Revocation reason is required');
  const revokedAt = new Date();
  const row = await prisma.$transaction(async (tx) => {
    // Conditional update: only a delegation not yet revoked is revoked (once).
    const result = await tx.fleetAccessDelegation.updateMany({ where: { id: current.id, revokedAt: null }, data: { revokedAt, revokedById: req.user.id, revocationReason: reason } });
    if (result.count !== 1) throw ApiError.conflict('This delegated access is already revoked');
    const updated = await tx.fleetAccessDelegation.findUnique({ where: { id: current.id } });
    await tx.fleetAccessDelegationHistory.create({ data: { delegationId: current.id, action: 'REVOKED', actorId: req.user.id, reason, snapshot: { revokedAt: revokedAt.toISOString(), previousExpiry: current.effectiveTo.toISOString() } } });
    return updated;
  });
  await logActivity({ userId: req.user.id, action: 'REVOKE', entity: 'FleetAccessDelegation', entityId: row.id, metadata: { reason }, ipAddress: req.ip });
  res.json({ success: true, data: { ...row, status: 'REVOKED' } });
});

// Preview uses the same effective role bundle and active grants as production
// authorization, then translates those keys into understandable UI and row scope.
export const simulatePermissions = asyncHandler(async (req, res) => {
  const { userId, role, companyId = null, branchId = null } = req.body || {};
  if (!userId) throw ApiError.badRequest('userId is required');
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, firstName: true, lastName: true, email: true, role: true, companyId: true } });
  if (!user) throw ApiError.notFound('User not found');
  const proposedRole = role || user.role;
  const [roleKeys, grants, delegations] = await Promise.all([
    proposedRole === 'SUPER_ADMIN' ? Array.from(FLEET_PERMISSION_KEYS) : effectiveRoleBundle(proposedRole).catch(() => []),
    prisma.fleetAccessGrant.findMany({ where: { userId, isActive: true, effectiveFrom: { lte: new Date() }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }] } }),
    prisma.fleetAccessDelegation.findMany({ where: { userId, revokedAt: null, effectiveFrom: { lte: new Date() }, effectiveTo: { gte: new Date() } } }),
  ]);
  const keys = new Set(roleKeys);
  for (const grant of grants) if (!companyId || grant.companyId == null || grant.companyId === companyId) keys.add(grant.permission);
  for (const delegation of delegations) {
    if (companyId && delegation.companyId !== companyId) continue;
    if (branchId && delegation.branchId && delegation.branchId !== branchId) continue;
    if (delegation.canLoad) keys.add('fleet.cargo.loading.all');
    if (delegation.canOffload) keys.add('fleet.cargo.offloading.all');
  }
  const permissions = FLEET_PERMISSIONS.filter((item) => keys.has(item.key));
  const moduleGroups = [...new Set(permissions.map((item) => item.category))];
  const groupWide = proposedRole === 'SUPER_ADMIN' || grants.some((grant) => grant.companyId == null);
  const allCompanyRows = !companyId && groupWide ? await prisma.company.findMany({ where: { isActive: true, deletedAt: null }, select: { id: true } }) : [];
  const scopedCompanyIds = companyId ? [companyId] : [...new Set([
    user.companyId, ...allCompanyRows.map((company) => company.id), ...grants.map((g) => g.companyId), ...delegations.map((d) => d.companyId),
  ].filter(Boolean))];
  const rowScope = { companyId: { in: scopedCompanyIds.length ? scopedCompanyIds : ['__none__'] }, ...(branchId ? { branchId } : {}) };
  const [companies, branches, truckCount, truckSamples, tripCount, cargoCount] = await Promise.all([
    prisma.company.findMany({ where: { id: { in: scopedCompanyIds } }, select: { id: true, name: true } }),
    prisma.branch.findMany({ where: { companyId: { in: scopedCompanyIds.length ? scopedCompanyIds : ['__none__'] }, ...(branchId ? { id: branchId } : {}), isActive: true, deletedAt: null }, select: { id: true, name: true, companyId: true } }),
    prisma.vehicle.count({ where: { companyId: rowScope.companyId, deletedAt: null, isActive: true } }),
    prisma.vehicle.findMany({ where: { companyId: rowScope.companyId, deletedAt: null, isActive: true }, select: { id: true, registrationNumber: true, status: true, companyId: true }, orderBy: { registrationNumber: 'asc' }, take: 8 }),
    keys.has('fleet.trip.view') ? prisma.trip.count({ where: { ...rowScope, deletedAt: null } }) : 0,
    [...keys].some((key) => key.startsWith('fleet.cargo.')) ? prisma.trip.count({ where: { ...rowScope, tripKind: 'CARGO_MOVEMENT', deletedAt: null } }) : 0,
  ]);
  res.json({ success: true, data: {
    user, proposedRole, permissions, modules: moduleGroups,
    buttons: permissions.filter((p) => !p.key.endsWith('.view') && !p.key.endsWith('.all')).map((p) => ({ key: p.key, label: p.description, module: p.category })),
    scope: { companies, branches, trucks: { count: keys.has('fleet.vehicle.view') || keys.has('fleet.myfleet.view') ? truckCount : 0, samples: keys.has('fleet.vehicle.view') || keys.has('fleet.myfleet.view') ? truckSamples : [] }, records: { trips: tripCount, cargoMovements: cargoCount } },
    activeDelegations: delegations.map((d) => ({ ...d, status: delegationStatus(d) })),
  } });
});

export const getConfiguration = asyncHandler(async (req, res) => {
  const companyId = req.query.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId required');
  // One statement: two first visits at once cannot both try to create the row.
  const setting = await prisma.fleetSetting.upsert({ where: { companyId }, update: {}, create: { companyId } });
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
  if ('reservePickMode' in b) {
    if (!['PICK', 'REQUEST'].includes(b.reservePickMode)) throw ApiError.badRequest('Reserve pool mode must be PICK or REQUEST');
    data.reservePickMode = b.reservePickMode;
  }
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
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FleetSetting', entityId: setting.id, metadata: { maxTrucksPerCoordinator: data.maxTrucksPerCoordinator, maxHandoverTrucksPerCoordinator: data.maxHandoverTrucksPerCoordinator, reservePickMode: data.reservePickMode }, ipAddress: req.ip });
  res.json({ success: true, data: { ...setting, tcCapacity: capacity } });
});

// GET /fleet/permissions/role-matrix — current effective bundle per role
// (admin overrides merged with the hardcoded defaults), for the Role
// Permission Matrix admin screen.
export const getRoleMatrix = asyncHandler(async (req, res) => {
  const roles = Object.keys(FLEET_ROLE_BUNDLES);
  const matrix = await roleMatrixSnapshot(roles);
  res.json({ success: true, data: { permissions: ROLE_MATRIX_PERMISSIONS, roles, matrix } });
});

// PUT /fleet/permissions/role-matrix — toggle one permission for one role.
// Logged as GRANT or REVOKE (not a generic UPDATE) with the before/after value,
// so the audit trail actually says what changed instead of just the new state.
export const updateRoleMatrix = asyncHandler(async (req, res) => {
  const { role, permission, enabled } = req.body;
  if (!role || !(role in FLEET_ROLE_BUNDLES)) throw ApiError.badRequest('Unknown role');
  if (!permission) throw ApiError.badRequest('permission is required');
  if (typeof enabled !== 'boolean') throw ApiError.badRequest('enabled must be a boolean');
  const { row, previousEnabled } = await setRolePermission(role, permission, !!enabled, req.user.id);
  // The change reaches the people who already hold this role, not only new ones.
  const { usersUpdated } = await applyRolePermissionToHolders(role, permission, !!enabled, req.user.id);
  invalidateUserPermissions();
  await logActivity({
    userId: req.user.id, action: enabled ? 'GRANT' : 'REVOKE', entity: 'FleetRolePermissionOverride', entityId: row.id,
    metadata: { role, permission, from: previousEnabled, to: !!enabled, usersUpdated }, ipAddress: req.ip,
  });
  res.json({ success: true, data: { ...row, usersUpdated } });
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

// GET /fleet/features — switches that change what people see (any signed-in user; read only).
export const getFleetFeatures = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: { complianceReviewEnabled: await getComplianceReviewEnabled() } });
});

const personName = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email : null);

// GET /fleet/bundle-assignments?userId= : the roles people hold, one row per role and scope.
export const listBundleAssignments = asyncHandler(async (req, res) => {
  const rows = await liveAssignments(req.query.userId ? { userId: req.query.userId } : {});
  const userIds = [...new Set(rows.flatMap((r) => [r.userId, r.assignedById]).filter(Boolean))];
  const companyIds = [...new Set(rows.map((r) => r.companyId).filter(Boolean))];
  const [users, companies] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true, role: true } }) : [],
    companyIds.length ? prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }) : [],
  ]);
  const userBy = new Map(users.map((u) => [u.id, u]));
  const companyBy = new Map(companies.map((c) => [c.id, c.name]));
  res.json({
    success: true,
    data: rows.map((r) => ({
      id: r.id, userId: r.userId, bundle: r.bundle, companyId: r.companyId,
      companyName: r.companyId ? companyBy.get(r.companyId) || null : null,
      user: userBy.get(r.userId) || null,
      assignedBy: personName(userBy.get(r.assignedById)),
      assignedAt: r.updatedAt || r.createdAt,
      permissionCount: r.permissionCount, activeCount: r.activeCount,
    })),
  });
});

// DELETE /fleet/bundle-assignments/:id { reason } : revoke a whole role at once.
export const revokeBundleAssignment = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) throw ApiError.badRequest('Say why this role is being revoked');
  const a = await prisma.fleetBundleAssignment.findUnique({ where: { id: req.params.id } });
  if (!a) throw ApiError.notFound('This role is no longer assigned');
  const result = await revokeAssignment(a);
  invalidateUserPermissions();
  await logActivity({ userId: req.user.id, action: 'REVOKE_ROLE', entity: 'FleetBundleAssignment', entityId: a.userId, metadata: { bundle: a.bundle, companyId: a.companyId, reason, ...result }, ipAddress: req.ip });
  res.json({ success: true, data: { id: a.id, bundle: a.bundle, ...result } });
});

// POST /fleet/grants/revoke-all { userId, reason } : take every extra fleet access off one person.
export const revokeAllGrants = asyncHandler(async (req, res) => {
  const { userId } = req.body || {};
  const reason = String(req.body?.reason || '').trim();
  if (!userId) throw ApiError.badRequest('userId is required');
  if (reason.length < 3) throw ApiError.badRequest('Say why all access is being revoked');
  const { count } = await prisma.fleetAccessGrant.updateMany({ where: { userId, isActive: true }, data: { isActive: false, effectiveTo: new Date() } });
  const roles = await prisma.fleetBundleAssignment.deleteMany({ where: { userId } });
  invalidateUserPermissions();
  await logActivity({ userId: req.user.id, action: 'REVOKE_ALL_FLEET_ACCESS', entity: 'FleetAccessGrant', entityId: userId, metadata: { permissions: count, roles: roles.count, reason }, ipAddress: req.ip });
  res.json({ success: true, data: { permissions: count, roles: roles.count } });
});
