import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { FLEET_ROLE_BUNDLES, isFleetPermission, hasFleetRoleBundle } from '../../config/fleetPermissions.js';
import { upsertFleetGrant, deactivateFleetGrant } from '../../utils/fleetGrant.js';
import { resolveFleetCompanyTargetsForUser } from '../../utils/fleetCompanyScope.js';

// The role's current Fleet permission bundle: admin overrides if the role has
// ever been edited in the Role Permission Matrix, otherwise the hardcoded
// FLEET_ROLE_BUNDLES default. This is the single source of truth used both to
// grant new users and to render the matrix.
export async function effectiveRoleBundle(role) {
  const rows = await prisma.fleetRolePermissionOverride.findMany({ where: { role }, select: { permission: true, enabled: true } });
  if (!rows.length) return FLEET_ROLE_BUNDLES[role] || [];
  return rows.filter((r) => r.enabled).map((r) => r.permission);
}

export async function roleMatrixSnapshot(roles) {
  const matrix = {};
  for (const role of roles) {
    // eslint-disable-next-line no-await-in-loop
    matrix[role] = await effectiveRoleBundle(role);
  }
  return matrix;
}

// Toggle one permission for a role. On a role's first-ever edit, its current
// default bundle is copied into override rows so the table becomes the full
// source of truth for that role from then on (not just a diff against code).
export async function setRolePermission(role, permission, enabled, actorId) {
  if (!hasFleetRoleBundle(role)) throw ApiError.badRequest('This role has no Fleet permission bundle');
  if (!isFleetPermission(permission)) throw ApiError.badRequest('Unknown permission');

  const existingCount = await prisma.fleetRolePermissionOverride.count({ where: { role } });
  if (existingCount === 0) {
    const defaults = FLEET_ROLE_BUNDLES[role] || [];
    if (defaults.length) {
      await prisma.fleetRolePermissionOverride.createMany({
        data: defaults.map((key) => ({ role, permission: key, enabled: true, updatedById: actorId })),
        skipDuplicates: true,
      });
    }
  }

  return prisma.fleetRolePermissionOverride.upsert({
    where: { role_permission: { role, permission } },
    update: { enabled, updatedById: actorId },
    create: { role, permission, enabled, updatedById: actorId },
  });
}

// Applies the role's current bundle to every existing active user with that
// role: grants everything now in the bundle, and revokes anything that used
// to be part of this role's bundle (default or override) but isn't anymore.
export async function syncRoleToExistingUsers(role, actorId) {
  if (!hasFleetRoleBundle(role)) throw ApiError.badRequest('This role has no Fleet permission bundle');

  const bundle = await effectiveRoleBundle(role);
  const bundleSet = new Set(bundle);

  const overrideRows = await prisma.fleetRolePermissionOverride.findMany({ where: { role }, select: { permission: true } });
  const everKnown = new Set([...(FLEET_ROLE_BUNDLES[role] || []), ...overrideRows.map((r) => r.permission)]);
  const toRevoke = Array.from(everKnown).filter((p) => !bundleSet.has(p));

  const users = await prisma.user.findMany({
    where: { role, isActive: true },
    select: { id: true, companyId: true, allCompanies: true, companies: { select: { id: true } } },
  });

  let usersUpdated = 0;
  for (const user of users) {
    // eslint-disable-next-line no-await-in-loop
    const targets = await resolveFleetCompanyTargetsForUser(user);
    if (targets.mode === 'none') continue; // eslint-disable-line no-continue
    const companyIds = targets.mode === 'all' ? [null] : targets.ids;
    for (const companyId of companyIds) {
      for (const permission of bundleSet) {
        // eslint-disable-next-line no-await-in-loop
        await upsertFleetGrant(user.id, companyId, permission, actorId, `Role matrix sync: ${role}`);
      }
      for (const permission of toRevoke) {
        // eslint-disable-next-line no-await-in-loop
        await deactivateFleetGrant(user.id, companyId, permission);
      }
    }
    usersUpdated += 1;
  }
  return usersUpdated;
}

export default { effectiveRoleBundle, roleMatrixSnapshot, setRolePermission, syncRoleToExistingUsers };
