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

  const grants = await prisma.fleetAccessGrant.findMany({ where: activeGrantWhere(user.id, permission), select: { companyId: true } });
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
  fleetScopeWhere, canAccessFleetCompany, maskPhone, maskDoc,
};
