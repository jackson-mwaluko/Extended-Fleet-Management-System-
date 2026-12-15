import prisma from '../../config/prisma.js';
import { LEGACY_ROLE_MAP, ROLES, PERMISSIONS } from '../../config/accessModel.js';
import { baseRoleOf, restrictionOf } from '../../config/roleLadder.js';
import { cached, invalidate, TTL } from '../../utils/ttlCache.js';
import { effectiveRoleBundle } from '../fleet/roleBundle.service.js';

// A department/module manager must be able to reach EVERYTHING inside their own
// module — never blocked from part of it. Each manager role listed here is
// granted every permission whose code sits under the given module prefix(es),
// so new permissions added to a module are inherited automatically. Only the
// role's own module is expanded; cross-module and admin/system permissions are
// never granted this way.
const MODULE_MANAGER_PREFIXES = {
  SHEQ_MANAGER: ['sheq.'],
  HR_MANAGER: ['hr.'],
  FINANCE_MANAGER: ['finance.'],
  ICT_ADMIN: ['ict.'],
};

// Expand a set of effective role codes into the module-wide permissions their
// managers should always hold, and add them to `granted`.
function applyModuleManagerGrants(granted, roleCodes) {
  for (const code of roleCodes) {
    const prefixes = MODULE_MANAGER_PREFIXES[code];
    if (!prefixes) continue;
    for (const perm of PERMISSIONS) {
      if (prefixes.some((p) => perm.code.startsWith(p))) granted.add(perm.code);
    }
  }
}

// Resolve the effective permission codes for a user in a given company context.
//
// Union of permissions from every active, in-window UserRole whose scope matches
// (global roles, or roles scoped to `companyId`), plus AccessTemplate-granted
// permissions, then apply UserPermissionOverride (DENY beats ALLOW).
//
// Legacy bridge: a user whose dynamic roles are not yet seeded still receives
// the matching static role permissions. SUPER_ADMIN resolves to the navigation
// wildcard only; approval authority is handled separately and never bypassed.
// Permission resolution costs up to 6 queries and runs on EVERY permission-gated
// route — several times per page. Behind a short TTL it collapses to one query
// set per user per company context; role changes take effect within the TTL, and
// anything that must be immediate can call invalidateUserPermissions().
export async function resolveUserPermissions(userId, companyId = null) {
  return cached(`perm:${userId}:${companyId || 'GLOBAL'}`, TTL.PERMISSIONS, () => computeUserPermissions(userId, companyId));
}

/** Drop cached permissions for one user (all company contexts), or for everyone. */
export function invalidateUserPermissions(userId = null) {
  invalidate(userId ? `perm:${userId}:` : 'perm:');
  invalidate(userId ? `companyaccess:${userId}` : 'companyaccess:');
}

async function computeUserPermissions(userId, companyId = null) {
  const now = new Date();
  const inWindow = (r) => (!r.effectiveFrom || r.effectiveFrom <= now) && (!r.effectiveTo || r.effectiveTo >= now);
  const scopeOk = (r) => r.companyId == null || companyId == null || r.companyId === companyId;

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } });
  if (!user || !user.isActive) return new Set();
  // Ladder roles: the department role's permissions, limited at the end.
  const restriction = restrictionOf(user.role);
  user.role = baseRoleOf(user.role);

  const userRoles = (await prisma.userRole.findMany({ where: { userId, isActive: true } })).filter((r) => inWindow(r) && scopeOk(r));
  const roleIds = [...new Set(userRoles.map((r) => r.roleId))];

  const granted = new Set();
  const effectiveRoleCodes = new Set();
  if (user.role) effectiveRoleCodes.add(user.role);

  if (roleIds.length) {
    const rps = await prisma.rolePermission.findMany({ where: { roleId: { in: roleIds } }, include: { permission: { select: { code: true, isActive: true } } } });
    for (const rp of rps) if (rp.permission?.isActive) granted.add(rp.permission.code);
    // A dynamic SUPER_ADMIN / TECHNICAL_ADMIN role grants navigation wildcard.
    const roles = await prisma.accessRole.findMany({ where: { id: { in: roleIds } }, select: { code: true } });
    for (const r of roles) effectiveRoleCodes.add(r.code);
    if (roles.some((r) => r.code === 'SUPER_ADMIN' || r.code === 'TECHNICAL_ADMIN')) granted.add('*');
  }

  // Legacy bridge for users not yet migrated to dynamic roles. This keeps
  // existing employee/ICT/HR/finance accounts usable while the dynamic RBAC
  // seed is rolled out, without granting approval authority.
  if (!roleIds.length) {
    const mappedCodes = LEGACY_ROLE_MAP[user.role] || [];
    for (const code of mappedCodes) {
      effectiveRoleCodes.add(code);
      const mappedRole = ROLES.find((role) => role.code === code);
      if (!mappedRole) continue;
      if (mappedRole.perms === '*') granted.add('*');
      else for (const permission of mappedRole.perms || []) granted.add(permission);
    }
  }

  // Module managers inherit their whole module (applied before overrides, so a
  // deliberate per-user DENY can still remove a specific permission).
  applyModuleManagerGrants(granted, effectiveRoleCodes);

  // Fleet's role matrix is authoritative for every role with a Fleet bundle.
  // Do not let legacy dynamic-role rows or the generic module-manager shortcut
  // silently restore unchecked Fleet permissions on routes using this service.
  const matrixFleetBundle = user.role ? await effectiveRoleBundle(user.role).catch(() => []) : [];
  if (matrixFleetBundle.length) {
    for (const permission of [...granted]) if (permission.startsWith('fleet.')) granted.delete(permission);
    for (const permission of matrixFleetBundle) granted.add(permission);
  }

  // Executive titles provide oversight, never inherited administrative power.
  // The matrix is authoritative even for accounts seeded with older manager roles.
  if (['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user.role)) {
    granted.clear();
    for (const permission of await effectiveRoleBundle(user.role, true)) {
      if (!permission.startsWith('fleet.')) granted.add(permission);
    }
  }

  // Overrides (DENY wins).
  const overrides = (await prisma.userPermissionOverride.findMany({ where: { userId } })).filter((o) => inWindow(o) && (o.companyId == null || companyId == null || o.companyId === companyId));
  if (overrides.length) {
    const perms = await prisma.permission.findMany({ where: { id: { in: overrides.map((o) => o.permissionId) } }, select: { id: true, code: true } });
    const byId = Object.fromEntries(perms.map((p) => [p.id, p.code]));
    for (const o of overrides) if (o.effect === 'ALLOW' && byId[o.permissionId]) granted.add(byId[o.permissionId]);
    for (const o of overrides) if (o.effect === 'DENY' && byId[o.permissionId]) granted.delete(byId[o.permissionId]);
  }

  return restriction ? new Set(limitPermissions([...granted], restriction)) : granted;
}

export function permHas(permSet, code) {
  return permSet.has('*') || permSet.has(code);
}

export async function hasPermission(userId, code, companyId = null) {
  return permHas(await resolveUserPermissions(userId, companyId), code);
}

// Resolve the companies a user can act in, and whether the switcher should show.
// Prefers UserCompanyAccess; falls back to legacy companies/allCompanies/company.
// Company access is read on every /auth/me and changes only when an
// administrator edits it, so it sits behind the same short TTL as permission
// resolution — its two-to-three round trips to a remote database were being
// paid again on every sign-in and profile load. invalidateUserPermissions()
// clears this alongside the permission set.
export async function resolveCompanyAccess(userId) {
  return cached(`companyaccess:${userId}`, TTL.PERMISSIONS, () => computeCompanyAccess(userId));
}

async function computeCompanyAccess(userId) {
  const account = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  const companyOnly = account?.role === 'GENERAL_MANAGER';
  const now = new Date();
  const rows = (await prisma.userCompanyAccess.findMany({ where: { userId, isActive: true } }))
    .filter((r) => (!r.effectiveFrom || r.effectiveFrom <= now) && (!r.effectiveTo || r.effectiveTo >= now));

  if (rows.length) {
    const group = !companyOnly && rows.some((r) => r.accessLevel === 'GROUP');
    const companyIds = [...new Set(rows.map((r) => r.companyId).filter(Boolean))];
    const primary = rows.find((r) => r.isPrimary)?.companyId || companyIds[0];
    return { companyIds, primaryCompanyId: primary, group, showSwitcher: group || rows.filter((r) => r.canSwitchToCompany).length > 1 };
  }

  // Legacy fallback.
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { companyId: true, allCompanies: true, companies: { select: { id: true } } } });
  if (!u) return { companyIds: [], primaryCompanyId: null, group: false, showSwitcher: false };
  const legacy = [...new Set([u.companyId, ...(u.companies || []).map((c) => c.id)].filter(Boolean))];
  return { companyIds: legacy, primaryCompanyId: u.companyId || legacy[0] || null, group: !companyOnly && !!u.allCompanies, showSwitcher: (!companyOnly && !!u.allCompanies) || legacy.length > 1 };
}

export default { resolveUserPermissions, invalidateUserPermissions, hasPermission, permHas, resolveCompanyAccess };
