import prisma from '../config/prisma.js';
import { resolveCompanyAccess } from '../services/access/permissions.service.js';

// Resolves which company/companies a user's Fleet role bundle should be
// granted against: their allCompanies flag, else their primary companyId
// plus any companies relation, else (for legacy accounts) their Employee
// record's company. Returns { mode: 'all' } | { mode: 'ids', ids: [...] } |
// { mode: 'none' } — 'none' means there is nothing safe to scope a grant to.
export async function resolveFleetCompanyTargetsForUser(user) {
  if (user.role === 'GENERAL_MANAGER') {
    const access = await resolveCompanyAccess(user.id);
    return access.companyIds.length ? { mode: 'ids', ids: access.companyIds } : { mode: 'none' };
  }
  if (user.allCompanies) return { mode: 'all' };
  const ids = new Set();
  if (user.companyId) ids.add(user.companyId);
  for (const c of (user.companies || [])) ids.add(c.id);
  if (ids.size) return { mode: 'ids', ids: Array.from(ids) };
  const employee = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { companyId: true } });
  if (employee?.companyId) return { mode: 'ids', ids: [employee.companyId] };
  return { mode: 'none' };
}

export default { resolveFleetCompanyTargetsForUser };
