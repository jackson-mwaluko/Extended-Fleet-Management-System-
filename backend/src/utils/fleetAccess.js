import prisma from '../config/prisma.js';
import { isFleetPermission, FLEET_PERMISSION_KEYS } from '../config/fleetPermissions.js';
import { mandatoryEffectivePermissionsForRole } from '../services/fleet/roleBundle.service.js';
import { activeCompanyIds } from './companyScope.js';
import { resolveCompanyAccess } from '../services/access/permissions.service.js';
import { cached, TTL } from './ttlCache.js';

/*
 * A user's Fleet grants and delegations. Every Fleet request and dashboard
 * works out its scope from these, so they are read once per user for 30s, like
 * permissions; a write to either table clears them at once (services/cacheWatch.js).
 */
export const FLEET_ACCESS_KEY = 'fleetaccess:';
function grantsAndDelegations(userId) {
  return cached(`${FLEET_ACCESS_KEY}${userId}`, TTL.PERMISSIONS, async () => {
    const [grants, delegations] = await Promise.all([
      prisma.fleetAccessGrant.findMany({
        where: { userId, isActive: true, effectiveFrom: { lte: now() }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }] },
        select: { companyId: true, effectiveTo: true },
      }),
      prisma.fleetAccessDelegation.findMany({
        where: { userId, revokedAt: null, effectiveFrom: { lte: now() }, effectiveTo: { gte: now() } },
        select: { companyId: true, effectiveTo: true },
      }),
    ]);
    return { grants, delegations };
  });
}

const now = () => new Date();

// Platform-owner requirement: SUPER_ADMIN sees everything. Every other role —
// including ICT_ADMIN — gets NO fleet access without an explicit FleetAccessGrant.
// This keeps technical administration separate from sensitive fleet data
// (driver bank details, live GPS, disciplinary/investigation records).
const isSuper = (user) => user?.role === 'SUPER_ADMIN';
const isLegacyExecutiveBundleGrant = (user, grant) => ['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role)
  && [ `HR ${user.role} access bundle`, `Role matrix sync: ${user.role}` ].includes(grant.reason);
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

const delegationCapability = (permission) => permission === 'fleet.cargo.loading.all'
  ? 'canLoad'
  : permission === 'fleet.cargo.offloading.all' ? 'canOffload' : null;

const activeDelegationWhere = (userId, permission) => {
  const capability = delegationCapability(permission);
  if (!capability) return null;
  return {
    userId, [capability]: true, revokedAt: null,
    effectiveFrom: { lte: now() }, effectiveTo: { gte: now() },
  };
};

export async function hasFleetPermission(user, permission, companyId = null) {
  if (!user || !isFleetPermission(permission)) return false;
  if (isSuper(user)) return true;
  if (companyId && ['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user.role)) {
    const companies = await accessibleFleetCompanyIds(user);
    if (companies !== 'ALL' && !companies.includes(companyId)) return false;
  }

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
    select: { companyId: true, reason: true },
  });
  const delegationWhere = activeDelegationWhere(user.id, permission);
  const delegations = delegationWhere ? await prisma.fleetAccessDelegation.findMany({
    where: delegationWhere, select: { companyId: true },
  }) : [];
  const effectiveGrants = grants.filter((grant) => !isLegacyExecutiveBundleGrant(user, grant));
  if (!effectiveGrants.length && !delegations.length) return false;
  if (companyId == null) return true;
  return effectiveGrants.some((g) => g.companyId == null || g.companyId === companyId)
    || delegations.some((g) => g.companyId === companyId);
}

export async function fleetPermissionsForUser(user, companyId = null) {
  if (!user) return [];
  if (isSuper(user)) return Array.from(FLEET_PERMISSION_KEYS);
  const grants = await prisma.fleetAccessGrant.findMany({
    where: { userId: user.id, isActive: true, effectiveFrom: { lte: now() }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }] },
    select: { permission: true, companyId: true, reason: true },
  });
  const delegations = await prisma.fleetAccessDelegation.findMany({
    where: { userId: user.id, revokedAt: null, effectiveFrom: { lte: now() }, effectiveTo: { gte: now() }, ...(companyId ? { companyId } : {}) },
    select: { canLoad: true, canOffload: true },
  });
  const allowedCompanies = companyId ? await accessibleFleetCompanyIds(user) : null;
  if (companyId && allowedCompanies !== 'ALL' && !allowedCompanies.includes(companyId)) return [];
  const keys = new Set(await mandatoryEffectivePermissionsForRole(user.role));
  for (const g of grants) if (!isLegacyExecutiveBundleGrant(user, g) && (companyId == null || g.companyId == null || g.companyId === companyId)) keys.add(g.permission);
  if (delegations.some((d) => d.canLoad)) keys.add('fleet.cargo.loading.all');
  if (delegations.some((d) => d.canOffload)) keys.add('fleet.cargo.offloading.all');
  if (LEGACY_CARGO_MANAGER_ROLES.has(user.role)) {
    if (keys.has('fleet.cargo.load')) keys.add('fleet.cargo.loading.all');
    if (keys.has('fleet.cargo.offload')) keys.add('fleet.cargo.offloading.all');
  }
  return Array.from(keys);
}

export async function accessibleFleetCompanyIds(user) {
  if (!user) return [];
  if (isSuper(user)) return 'ALL';
  if (['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user.role)) {
    const access = await resolveCompanyAccess(user.id);
    return access.group ? 'ALL' : access.companyIds;
  }
  const read = await grantsAndDelegations(user.id);
  // Read up to 30s ago: drop any that have ended since.
  const live = (row) => !row.effectiveTo || new Date(row.effectiveTo) >= now();
  const grants = read.grants.filter(live);
  if (grants.some((g) => g.companyId == null)) return 'ALL';
  const ids = new Set(grants.map((g) => g.companyId).filter(Boolean));
  for (const delegation of read.delegations.filter(live)) ids.add(delegation.companyId);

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
export async function fleetPermissionScopeWhere(user, permission, actingCompanyId = null, field = 'companyId', branchField = null) {
  if (!user || !isFleetPermission(permission)) return { [field]: '__none__' };
  if (isSuper(user) || (await mandatoryFor(user)).has(permission)) {
    return fleetScopeWhere(user, actingCompanyId, field);
  }

  const grants = (await prisma.fleetAccessGrant.findMany({
    where: { ...activeGrantWhere(user.id, permission), permission: { in: equivalentPermissions(user, permission) } },
    select: { companyId: true, reason: true },
  })).filter((grant) => !isLegacyExecutiveBundleGrant(user, grant));
  const delegationWhere = activeDelegationWhere(user.id, permission);
  const delegations = delegationWhere ? await prisma.fleetAccessDelegation.findMany({
    where: delegationWhere, select: { companyId: true, branchId: true },
  }) : [];
  if (!grants.length && !delegations.length) return { [field]: '__none__' };

  const groupWide = grants.some((grant) => grant.companyId == null);
  if (actingCompanyId) {
    if (groupWide || grants.some((grant) => grant.companyId === actingCompanyId)) return { [field]: actingCompanyId };
    const scoped = delegations.filter((d) => d.companyId === actingCompanyId);
    if (!scoped.length) return { [field]: '__none__' };
    if (!branchField || scoped.some((d) => !d.branchId)) return { [field]: actingCompanyId };
    return { AND: [{ [field]: actingCompanyId }, { [branchField]: { in: [...new Set(scoped.map((d) => d.branchId))] } }] };
  }
  if (groupWide) {
    const active = await activeCompanyIds();
    return { [field]: active.length ? { in: active } : '__none__' };
  }
  const companyWideIds = new Set(grants.map((grant) => grant.companyId).filter(Boolean));
  for (const d of delegations) if (!d.branchId || !branchField) companyWideIds.add(d.companyId);
  const branchScoped = delegations.filter((d) => d.branchId && branchField && !companyWideIds.has(d.companyId));
  const alternatives = [];
  if (companyWideIds.size) alternatives.push({ [field]: { in: [...companyWideIds] } });
  for (const companyId of new Set(branchScoped.map((d) => d.companyId))) {
    alternatives.push({ AND: [{ [field]: companyId }, { [branchField]: { in: branchScoped.filter((d) => d.companyId === companyId).map((d) => d.branchId) } }] });
  }
  if (!alternatives.length) return { [field]: '__none__' };
  return alternatives.length === 1 ? alternatives[0] : { OR: alternatives };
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


/**
 * Looks after the whole Fleet Register (the Fleet Asset Officer duty, or adding
 * trucks / trailers): may VIEW any truck or trailer in the company, even as a
 * Transport Coordinator. Changing one still needs it to be theirs.
 */
export async function seesWholeRegister(user, companyId = null) {
  return await hasFleetPermission(user, 'fleet.register.view', companyId)
    || await hasFleetPermission(user, 'fleet.vehicle.create', companyId)
    || hasFleetPermission(user, 'fleet.trailer.create', companyId);
}
