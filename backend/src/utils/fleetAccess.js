import prisma from '../config/prisma.js';
import { isFleetPermission, FLEET_PERMISSION_KEYS } from '../config/fleetPermissions.js';
import { mandatoryEffectivePermissionsForRole } from '../services/fleet/roleBundle.service.js';
import { activeCompanyIds } from './companyScope.js';

const now = () => new Date();

// Platform-owner requirement: SUPER_ADMIN sees everything. Every other role —
// including ICT_ADMIN — gets NO fleet access without an explicit FleetAccessGrant.
// This keeps technical administration separate from sensitive fleet data
// (driver bank details, live GPS, disciplinary/investigation records).
const isSuper = (user) => user?.role === 'SUPER_ADMIN';
const mandatoryFor = async (user) => new Set(await mandatoryEffectivePermissionsForRole(user?.role));
const CARGO_DUTY_LEGACY_PERMISSION = {
  'fleet.cargo.loading.all': 'fleet.cargo.load',
  'fleet.cargo.offloading.all': 'fleet.cargo.offload',
};
const LEGACY_CARGO_MANAGER_ROLES = new Set(['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER']);
const equivalentPermissions = (user, permission) => {
  const legacy = LEGACY_CARGO_MANAGER_ROLES.has(user?.role) ? CARGO_DUTY_LEGACY_PERMISSION[permission] : null;
  return legacy ? [permission, legacy] : [permission];
};

const activeGrantWhere = (userId, permission) => ({
  userId, permission, isActive: true,
  effectiveFrom: { lte: now() },
  OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }],
});

export async function hasFleetPermission(user, permission, companyId = null) {
  if (!user || !isFleetPermission(permission)) return false;
  if (isSuper(user)) return true;

  // Transport Coordinators and Drivers have a non-optional operational baseline.
  // This prevents legacy accounts from losing My Fleet / My Truck simply because
  // a newer permission key was added after the account was provisioned.
  if ((await mandatoryFor(user)).has(permission)) {
    if (companyId == null) return true;
    const ids = await accessibleFleetCompanyIds(user);
    return ids === 'ALL' || ids.includes(companyId);
  }

  const equivalents = equivalentPermissions(user, permission);
  const grants = await prisma.fleetAccessGrant.findMany({
    where: { ...activeGrantWhere(user.id, permission), permission: { in: equivalents } },
    select: { companyId: true },
  });
  if (!grants.length) return false;
  if (companyId == null) return true;
  return grants.some((g) => g.companyId == null || g.companyId === companyId);
}

export async function fleetPermissionsForUser(user, companyId = null) {
  if (!user) return [];
  if (isSuper(user)) return Array.from(FLEET_PERMISSION_KEYS);
  const grants = await prisma.fleetAccessGrant.findMany({
    where: { userId: user.id, isActive: true, effectiveFrom: { lte: now() }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }] },
    select: { permission: true, companyId: true },
  });
  const keys = new Set(await mandatoryEffectivePermissionsForRole(user.role));
  for (const g of grants) if (companyId == null || g.companyId == null || g.companyId === companyId) keys.add(g.permission);
  if (LEGACY_CARGO_MANAGER_ROLES.has(user.role)) {
    if (keys.has('fleet.cargo.load')) keys.add('fleet.cargo.loading.all');
    if (keys.has('fleet.cargo.offload')) keys.add('fleet.cargo.offloading.all');
  }
  return Array.from(keys);
}

export async function accessibleFleetCompanyIds(user) {
  if (!user) return [];
  if (isSuper(user)) return 'ALL';
  const grants = await prisma.fleetAccessGrant.findMany({
    where: { userId: user.id, isActive: true, effectiveFrom: { lte: now() }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }] },
    select: { companyId: true },
  });
  if (grants.some((g) => g.companyId == null)) return 'ALL';
  const ids = new Set(grants.map((g) => g.companyId).filter(Boolean));

  // Mandatory self-service Fleet roles must at least be able to reach their own
  // company even if the account was created before FleetAccessGrant existed.
  if ((await mandatoryEffectivePermissionsForRole(user.role)).length) {
    let ownCompanyId = user.companyId || null;
    if (!ownCompanyId) {
      const employee = await prisma.employee.findFirst({
        where: { userId: user.id, deletedAt: null, isActive: true },
        select: { companyId: true },
      });
      ownCompanyId = employee?.companyId || null;
    }
    if (!ownCompanyId) {
      const account = await prisma.user.findUnique({ where: { id: user.id }, select: { companyId: true } });
      ownCompanyId = account?.companyId || null;
    }
    if (ownCompanyId) ids.add(ownCompanyId);
  }
  return Array.from(ids);
}

// Prisma where-fragment limiting rows to the user's accessible companies. The
// acting-company header can only NARROW, never widen.
export async function fleetScopeWhere(user, actingCompanyId = null, field = 'companyId') {
  const ids = await accessibleFleetCompanyIds(user);
  if (actingCompanyId) {
    if (ids === 'ALL' || ids.includes(actingCompanyId)) return { [field]: actingCompanyId };
  }
  if (ids === 'ALL') {
    const active = await activeCompanyIds();
    if (!active.length) return { [field]: '__none__' };
    return { [field]: { in: active } };
  }
  let allowed = ids;
  if (actingCompanyId) allowed = ids.includes(actingCompanyId) ? [actingCompanyId] : ids;
  if (!allowed.length) return { [field]: '__none__' };
  return { [field]: { in: allowed } };
}

// Prisma where-fragment for the companies on which one particular permission
// is effective. This is intentionally narrower than fleetScopeWhere: a user may
// have unrelated Fleet access in company B but a loading duty only in company A.
export async function fleetPermissionScopeWhere(user, permission, actingCompanyId = null, field = 'companyId') {
  if (!user || !isFleetPermission(permission)) return { [field]: '__none__' };
  if (isSuper(user) || (await mandatoryFor(user)).has(permission)) {
    return fleetScopeWhere(user, actingCompanyId, field);
  }

  const grants = await prisma.fleetAccessGrant.findMany({
    where: { ...activeGrantWhere(user.id, permission), permission: { in: equivalentPermissions(user, permission) } },
    select: { companyId: true },
  });
  if (!grants.length) return { [field]: '__none__' };

  const groupWide = grants.some((grant) => grant.companyId == null);
  if (actingCompanyId) {
    const allowed = groupWide || grants.some((grant) => grant.companyId === actingCompanyId);
    return { [field]: allowed ? actingCompanyId : '__none__' };
  }
  if (groupWide) {
    const active = await activeCompanyIds();
    return { [field]: active.length ? { in: active } : '__none__' };
  }
  const ids = [...new Set(grants.map((grant) => grant.companyId).filter(Boolean))];
  return { [field]: ids.length ? { in: ids } : '__none__' };
}

export async function canAccessFleetCompany(user, companyId) {
  const ids = await accessibleFleetCompanyIds(user);
  return ids === 'ALL' || ids.includes(companyId);
}

// ── Field masking (public/roadside contexts) ─────────────────────────────────
export function maskPhone(value) {
  if (!value) return value;
  const s = String(value);
  if (s.length < 5) return '***';
  return `${s.slice(0, 3)}****${s.slice(-3)}`;
}
export function maskDoc(value) {
  if (!value) return value;
  const s = String(value);
  return s.length <= 4 ? '****' : `****${s.slice(-4)}`;
}

export default {
  hasFleetPermission, fleetPermissionsForUser, accessibleFleetCompanyIds,
  fleetScopeWhere, fleetPermissionScopeWhere, canAccessFleetCompany, maskPhone, maskDoc,
};
