import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

// The single source of truth for "may this user give final business approval?".
//
// CRITICAL: this must NEVER pass on the basis of SUPER_ADMIN / TECHNICAL_ADMIN /
// allCompanies / broad module access. Approval power comes ONLY from an active,
// in-window, company-specific AuthorityAssignment. This is what stops a technical
// administrator from approving payroll or treasury payments.
export async function hasActiveAuthority(userId, companyId, authorityType, onDate = new Date()) {
  if (!userId || !companyId || !authorityType) return false;
  const rows = await prisma.authorityAssignment.findMany({
    where: { userId, companyId, authorityType, assignmentStatus: 'ACTIVE', revokedAt: null },
  });
  return rows.some((a) => (!a.effectiveFrom || a.effectiveFrom <= onDate) && (!a.effectiveTo || a.effectiveTo >= onDate));
}

// Any-of: does the user hold at least one of the listed authorities for the company?
export async function hasAnyAuthority(userId, companyId, authorityTypes, onDate = new Date()) {
  for (const t of authorityTypes) if (await hasActiveAuthority(userId, companyId, t, onDate)) return true;
  return false;
}

// Throwing guard for controllers/services. `companyId` is the RECORD's company,
// never a browser-supplied value.
export async function assertApprovalAuthority(user, companyId, authorityTypes) {
  const types = Array.isArray(authorityTypes) ? authorityTypes : [authorityTypes];
  const ok = await hasAnyAuthority(user.id, companyId, types);
  if (!ok) throw ApiError.forbidden(`This action requires active approval authority (${types.join(' or ')}) for this company. Technical administrator access does not grant it.`);
  return true;
}

export async function listAuthorities({ userId, companyId }) {
  const where = {};
  if (userId) where.userId = userId;
  if (companyId) where.companyId = companyId;
  return prisma.authorityAssignment.findMany({ where, orderBy: { createdAt: 'desc' } });
}

export default { hasActiveAuthority, hasAnyAuthority, assertApprovalAuthority, listAuthorities };
