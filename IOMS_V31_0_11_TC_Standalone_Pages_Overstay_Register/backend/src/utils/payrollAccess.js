import prisma from '../config/prisma.js';
import { isPayrollPermission, PAYROLL_PERMISSION_KEYS } from '../config/payrollPermissions.js';

const now = () => new Date();

// The owner explicitly requested that SUPER_ADMIN can see everything. SUPER_ADMIN
// therefore bypasses the confidential grant checks below. (Other roles still get
// no payroll access without an explicit PayrollAccessGrant.)
const isSuper = (user) => user?.role === 'SUPER_ADMIN';

const activeGrantWhere = (userId, permission) => ({
  userId,
  permission,
  isActive: true,
  effectiveFrom: { lte: now() },
  OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }],
});

/**
 * Does the user hold `permission`, optionally for `companyId`?
 * A grant with companyId === null is group-level and satisfies any company.
 * IMPORTANT: role and SUPER_ADMIN are intentionally ignored — payroll access is
 * only ever conferred by an explicit PayrollAccessGrant.
 */
export async function hasPayrollPermission(user, permission, companyId = null) {
  if (!user || !isPayrollPermission(permission)) return false;
  if (isSuper(user)) return true; // owner request: super admin sees everything
  const grants = await prisma.payrollAccessGrant.findMany({ where: activeGrantWhere(user.id, permission), select: { companyId: true } });
  if (!grants.length) return false;
  if (companyId == null) return true; // any grant is enough when not company-specific
  return grants.some((g) => g.companyId == null || g.companyId === companyId);
}

/** All permission keys the user currently holds (for the /me endpoint & UI gating). */
export async function payrollPermissionsForUser(user, companyId = null) {
  if (!user) return [];
  if (isSuper(user)) return Array.from(PAYROLL_PERMISSION_KEYS); // owner request
  const grants = await prisma.payrollAccessGrant.findMany({
    where: {
      userId: user.id, isActive: true,
      effectiveFrom: { lte: now() },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }],
    },
    select: { permission: true, companyId: true },
  });
  const keys = new Set();
  for (const g of grants) {
    if (companyId == null || g.companyId == null || g.companyId === companyId) keys.add(g.permission);
  }
  return Array.from(keys);
}

/**
 * The companies a user may access payroll for, based on their grants.
 * Returns 'ALL' if they hold any group-level (companyId === null) grant.
 */
export async function accessiblePayrollCompanyIds(user) {
  if (!user) return [];
  if (isSuper(user)) return 'ALL'; // owner request: super admin sees everything
  const grants = await prisma.payrollAccessGrant.findMany({
    where: {
      userId: user.id, isActive: true,
      effectiveFrom: { lte: now() },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }],
    },
    select: { companyId: true },
  });
  if (grants.some((g) => g.companyId == null)) return 'ALL';
  return Array.from(new Set(grants.map((g) => g.companyId).filter(Boolean)));
}

/**
 * Build a Prisma where-fragment on `companyId` limiting payroll rows to the
 * companies the user may access. An acting-company header can only NARROW.
 */
export async function payrollScopeWhere(user, actingCompanyId = null, field = 'companyId') {
  const ids = await accessiblePayrollCompanyIds(user);
  if (ids === 'ALL') {
    return actingCompanyId ? { [field]: actingCompanyId } : {};
  }
  let allowed = ids;
  if (actingCompanyId) allowed = ids.includes(actingCompanyId) ? [actingCompanyId] : ids; // acting cannot widen
  if (!allowed.length) return { [field]: '__none__' }; // matches nothing
  return { [field]: { in: allowed } };
}

export async function canAccessPayrollCompany(user, companyId) {
  const ids = await accessiblePayrollCompanyIds(user);
  return ids === 'ALL' || ids.includes(companyId);
}

export default { hasPayrollPermission, payrollPermissionsForUser, accessiblePayrollCompanyIds, payrollScopeWhere, canAccessPayrollCompany };
