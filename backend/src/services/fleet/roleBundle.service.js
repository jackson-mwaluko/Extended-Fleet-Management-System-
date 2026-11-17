import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { FLEET_ROLE_BUNDLES, ROLE_MATRIX_BUNDLES, FLEET_MANDATORY_ROLE_BUNDLES, ROLE_MATRIX_PERMISSIONS, isFleetPermission, hasFleetRoleBundle } from '../../config/fleetPermissions.js';
import { upsertFleetGrant, deactivateFleetGrant } from '../../utils/fleetGrant.js';
import { resolveFleetCompanyTargetsForUser } from '../../utils/fleetCompanyScope.js';
import { ALL_ROLES } from '../../middleware/rbac.js';

// The role's current Fleet permission bundle: admin overrides if the role has
// ever been edited in the Role Permission Matrix, otherwise the hardcoded
// FLEET_ROLE_BUNDLES default. This is the single source of truth used both to
// grant new users and to render the matrix.
export async function effectiveRoleBundle(role, includePlatform = false) {
  const rows = await prisma.fleetRolePermissionOverride.findMany({ where: { role }, select: { permission: true, enabled: true } });
  let permissions = rows.length ? rows.filter((r) => r.enabled).map((r) => r.permission) : (ROLE_MATRIX_BUNDLES[role] || []);
  if (['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(role)) {
    // Old executive snapshots predate cross-module and read-only cost keys.
    // Introduce the new defaults, but preserve every explicit enable/disable.
    const merged = new Set(ROLE_MATRIX_BUNDLES[role] || []);
    for (const row of rows) { if (row.enabled) merged.add(row.permission); else merged.delete(row.permission); }
    permissions = [...merged];
  }
  return includePlatform ? permissions : permissions.filter(isFleetPermission);
}

// The permission floor a "mandatory" role (TRANSPORT_COORDINATOR, DRIVER,
// GENERAL_MANAGER, GCEO, GCFO) gets with zero grant rows — DB-override-aware,
// unlike reading FLEET_ROLE_BUNDLES directly, so revoking one of these
// permissions in the Role Permission Matrix actually takes effect for these
// roles instead of being silently reinstated by the hardcoded default.
export async function mandatoryEffectivePermissionsForRole(role) {
  if (!FLEET_MANDATORY_ROLE_BUNDLES.has(role)) return [];
  const permissions = new Set((await effectiveRoleBundle(role)).filter(isFleetPermission));
  return [...permissions];
}

export async function roleMatrixSnapshot(roles) {
  const matrix = {};
  for (const role of roles) {
    // eslint-disable-next-line no-await-in-loop
    matrix[role] = await effectiveRoleBundle(role, true);
  }
  return matrix;
}

// Toggle one permission for a role. On a role's first-ever edit, its current
// default bundle is copied into override rows so the table becomes the full
// source of truth for that role from then on (not just a diff against code).
// Returns the previous enabled state alongside the row so callers can log a
// GRANT vs REVOKE distinctly instead of a generic "updated".
export async function setRolePermission(role, permission, enabled, actorId) {
  if (!hasFleetRoleBundle(role)) throw ApiError.badRequest('This role has no Fleet permission bundle');
  const definition = ROLE_MATRIX_PERMISSIONS.find((p) => p.key === permission);
  if (!definition || (definition.roles && !definition.roles.includes(role))) throw ApiError.badRequest('Unknown permission for this role');

  const existingCount = await prisma.fleetRolePermissionOverride.count({ where: { role } });
  if (existingCount === 0) {
    const defaults = ROLE_MATRIX_BUNDLES[role] || [];
    if (defaults.length) {
      await prisma.fleetRolePermissionOverride.createMany({
        data: defaults.map((key) => ({ role, permission: key, enabled: true, updatedById: actorId })),
        skipDuplicates: true,
      });
    }
  }

  const existingRow = await prisma.fleetRolePermissionOverride.findUnique({ where: { role_permission: { role, permission } } });
  const previousEnabled = existingRow ? existingRow.enabled : (ROLE_MATRIX_BUNDLES[role] || []).includes(permission);

  const row = await prisma.fleetRolePermissionOverride.upsert({
    where: { role_permission: { role, permission } },
    update: { enabled, updatedById: actorId },
    create: { role, permission, enabled, updatedById: actorId },
  });
  return { row, previousEnabled };
}

// What a sync would change right now, without changing anything — the bundle
// diff plus who it would actually touch. Shared by the preview (shown in the
// confirmation dialog before Sync is accepted) and the real sync below, so
// they can never disagree.
async function computeSyncPlan(role) {
  const bundle = (await effectiveRoleBundle(role)).filter(isFleetPermission);
  const bundleSet = new Set(bundle);

  const overrideRows = await prisma.fleetRolePermissionOverride.findMany({ where: { role }, select: { permission: true } });
  const everKnown = new Set([...(FLEET_ROLE_BUNDLES[role] || []), ...overrideRows.map((r) => r.permission)]);
  const toRevoke = Array.from(everKnown).filter((p) => isFleetPermission(p) && !bundleSet.has(p));
  const toGrant = Array.from(bundleSet);

  // `role` may be a bundle name that isn't an actual Role enum value at all
  // (WORKSHOP_MANAGER, CUSTOM_ASSIGNABLE, ...) — querying User.role with one
  // of those throws, so only look up real-role holders when it is one.
  const [roleUsers, bundleAssignments] = await Promise.all([
    ALL_ROLES.includes(role) ? prisma.user.findMany({
      where: { role, isActive: true },
      select: { id: true, role: true, email: true, companyId: true, allCompanies: true, companies: { select: { id: true } } },
    }) : [],
    prisma.fleetBundleAssignment.findMany({ where: { bundle: role }, select: { userId: true, companyId: true } }),
  ]);

  const NULL_SCOPE = Symbol('group-wide');
  const scopeByUser = new Map();
  const emailByUser = new Map(roleUsers.map((u) => [u.id, u.email]));
  const addScope = (userId, companyIds) => {
    if (!scopeByUser.has(userId)) scopeByUser.set(userId, new Set());
    const set = scopeByUser.get(userId);
    for (const c of companyIds) set.add(c === null ? NULL_SCOPE : c);
  };

  for (const user of roleUsers) {
    // eslint-disable-next-line no-await-in-loop
    const targets = await resolveFleetCompanyTargetsForUser(user);
    if (targets.mode === 'none') continue; // eslint-disable-line no-continue
    addScope(user.id, targets.mode === 'all' ? [null] : targets.ids);
  }
  for (const a of bundleAssignments) addScope(a.userId, [a.companyId]);

  const affectedUsers = [];
  for (const userId of scopeByUser.keys()) {
    let email = emailByUser.get(userId);
    if (!email) {
      // eslint-disable-next-line no-await-in-loop
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
      email = u?.email || userId;
    }
    affectedUsers.push({ id: userId, email });
  }

  return { toRevoke, toGrant, scopeByUser, affectedUsers, NULL_SCOPE };
}

// The reasons a grant carries when it came from the role (not from a person
// giving someone extra access on the Fleet Access screen).
export const roleGrantReasons = (role) => [`HR ${role} access bundle`, `Role matrix sync: ${role}`];

/**
 * Takes away access a person still holds from a role they no longer have
 * (granted with that role's bundle, or by a matrix sync of it). Access given to
 * them individually, and their current role's bundle, are kept. Returns how
 * many permissions were taken away.
 */
export async function revokeOtherRoleGrants(userId, currentRole) {
  const keep = new Set(roleGrantReasons(currentRole));
  const rows = await prisma.fleetAccessGrant.findMany({
    where: { userId, isActive: true, OR: [{ reason: { startsWith: 'HR ' } }, { reason: { startsWith: 'Role matrix sync: ' } }] },
    select: { id: true, reason: true },
  });
  const stale = rows
    .filter((r) => /^HR [A-Z_]+ access bundle$/.test(r.reason) || /^Role matrix sync: [A-Z_]+$/.test(r.reason))
    .filter((r) => !keep.has(r.reason))
    .map((r) => r.id);
  if (!stale.length) return 0;
  await prisma.fleetAccessGrant.updateMany({ where: { id: { in: stale } }, data: { isActive: false, effectiveTo: new Date() } });
  return stale.length;
}

/**
 * One tick in the matrix, applied straight away to everyone who holds the role
 * — so unticking really takes it away and ticking really gives it, without a
 * separate Sync. Taking away only touches grants that came from the role; extra
 * access given to one person on purpose stays until it is removed there.
 */
export async function applyRolePermissionToHolders(role, permission, enabled, actorId) {
  if (!isFleetPermission(permission)) return { usersUpdated: 0 };
  const { scopeByUser, NULL_SCOPE } = await computeSyncPlan(role);
  let usersUpdated = 0;
  for (const [userId, scopeSet] of scopeByUser) {
    if (enabled) {
      for (const scoped of scopeSet) {
        // eslint-disable-next-line no-await-in-loop
        await upsertFleetGrant(userId, scoped === NULL_SCOPE ? null : scoped, permission, actorId, `Role matrix sync: ${role}`);
      }
      usersUpdated += 1;
    } else {
      // eslint-disable-next-line no-await-in-loop
      const off = await prisma.fleetAccessGrant.updateMany({
        where: { userId, permission, isActive: true, reason: { in: roleGrantReasons(role) } },
        data: { isActive: false, effectiveTo: new Date() },
      });
      if (off.count) usersUpdated += 1;
    }
  }
  return { usersUpdated };
}

// Read-only: what Sync would do right now, for the confirmation dialog.
export async function previewRoleSync(role) {
  if (!hasFleetRoleBundle(role)) throw ApiError.badRequest('This role has no Fleet permission bundle');
  const { toRevoke, toGrant, affectedUsers } = await computeSyncPlan(role);
  return { toRevoke, toGrant, affectedUsers, usersAffected: affectedUsers.length };
}

// Applies the role/bundle's current permissions to everyone who currently
// holds it — grants everything now in the bundle, and revokes anything that
// used to be part of it (default or override) but isn't anymore. "Holds it"
// means either of two things, checked together: their actual User.role
// matches (the normal case for TRANSPORT_MANAGER etc.), or they were given
// this bundle by name via Fleet Access (FleetBundleAssignment) — the only way
// a bundle that isn't anyone's real role (WORKSHOP_MANAGER, a fully custom
// one) can ever be found and re-synced after an edit.
export async function syncRoleToExistingUsers(role, actorId) {
  if (!hasFleetRoleBundle(role)) throw ApiError.badRequest('This role has no Fleet permission bundle');

  const { toRevoke, toGrant, scopeByUser, affectedUsers, NULL_SCOPE } = await computeSyncPlan(role);
  const bundleSet = new Set(toGrant);

  // People who hold this as their actual role lose what their old roles gave them.
  const realHolders = ALL_ROLES.includes(role)
    ? await prisma.user.findMany({ where: { role, isActive: true }, select: { id: true } })
    : [];
  let staleRevoked = 0;
  for (const u of realHolders) {
    // eslint-disable-next-line no-await-in-loop
    staleRevoked += await revokeOtherRoleGrants(u.id, role);
  }

  for (const [userId, scopeSet] of scopeByUser) {
    for (const scoped of scopeSet) {
      const companyId = scoped === NULL_SCOPE ? null : scoped;
      for (const permission of bundleSet) {
        // eslint-disable-next-line no-await-in-loop
        await upsertFleetGrant(userId, companyId, permission, actorId, `Role matrix sync: ${role}`);
      }
      for (const permission of toRevoke) {
        // eslint-disable-next-line no-await-in-loop
        await deactivateFleetGrant(userId, companyId, permission);
      }
    }
  }
  return { usersUpdated: affectedUsers.length, revokedPermissions: toRevoke, grantedPermissions: toGrant, affectedUsers, staleRevoked };
}

export default { effectiveRoleBundle, mandatoryEffectivePermissionsForRole, roleMatrixSnapshot, setRolePermission, previewRoleSync, syncRoleToExistingUsers, applyRolePermissionToHolders, revokeOtherRoleGrants };
