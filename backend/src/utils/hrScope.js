import prisma from '../config/prisma.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import { companyScopeWhere, accessibleCompanyIds } from './companyScope.js';

/*
 * HR access model (layered on top of the app's company scoping):
 *
 *   SUPER_ADMIN / allCompanies ....... every company.
 *   ICT_ADMIN (Company Admin) ........ employees in the companies they can access.
 *   DEPARTMENT_MANAGER ............... employees in departments they manage
 *                                      (within accessible companies), plus their own.
 *   EMPLOYEE ......................... only their own employment record.
 *
 * HR records are never treated as "shared to all companies" (includeShared:
 * false) — sensitive people-data must not leak to another tenant.
 */

const strict = { includeShared: false };

/** Department ids a manager is authorised over (managedDepts on the User). */
export async function managedDepartmentIds(user) {
  if (!user) return [];
  const full = await prisma.user.findUnique({
    where: { id: user.id },
    select: { managedDepts: { select: { id: true } }, departmentId: true },
  });
  const ids = (full?.managedDepts || []).map((d) => d.id);
  return Array.from(new Set(ids.filter(Boolean)));
}

/**
 * Build the Prisma `where` fragment that limits an Employee query for a user.
 * Combine it with any additional filters under AND.
 */
export async function employeeScopeWhere(user, actingCompanyId = null) {
  const company = await companyScopeWhere(user, 'companyId', actingCompanyId, strict);
  const rank = ROLE_RANK[user.role] || 0;

  // Finance/Treasury authority must not inherit HR visibility merely because its
  // organisational rank is high. Payroll has its own confidential grant layer;
  // ordinary HR records remain self-only for these finance personas.
  if (['FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'].includes(user.role)) return { userId: user.id };

  // Company Admin and above: company scope is the only constraint.
  if (rank >= ROLE_RANK.ICT_ADMIN) return company;

  // Department manager: their departments (within company scope) OR their own record.
  if (user.role === 'DEPARTMENT_MANAGER') {
    const deptIds = await managedDepartmentIds(user);
    const orParts = [{ userId: user.id }];
    if (deptIds.length) orParts.push({ departmentId: { in: deptIds } });
    const roleWhere = { OR: orParts };
    return Object.keys(company).length ? { AND: [company, roleWhere] } : roleWhere;
  }

  // Everyone else (technician acting as HR officer inherits company scope;
  // plain employees are pinned to their own record).
  if (rank >= ROLE_RANK.ICT_TECHNICIAN) return company;
  return { userId: user.id };
}

/** Whether a user may view/act on a specific already-loaded employee row. */
export async function canAccessEmployee(user, employee) {
  if (!user || !employee) return false;
  const rank = ROLE_RANK[user.role] || 0;

  // Finance/Treasury roles use payroll/treasury grants for confidential finance
  // data and do not receive general HR directory access through role rank.
  if (['FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'].includes(user.role)) {
    return !!employee.userId && employee.userId === user.id;
  }

  // Company gate first.
  const ids = await accessibleCompanyIds(user);
  const companyOk = ids === 'ALL' || !employee.companyId || ids.includes(employee.companyId);
  if (!companyOk && rank < ROLE_RANK.SUPER_ADMIN) return false;

  if (rank >= ROLE_RANK.ICT_ADMIN) return true;
  if (rank >= ROLE_RANK.ICT_TECHNICIAN) return companyOk;
  if (user.role === 'DEPARTMENT_MANAGER') {
    if (employee.userId && employee.userId === user.id) return true;
    const deptIds = await managedDepartmentIds(user);
    return !!employee.departmentId && deptIds.includes(employee.departmentId);
  }
  // Plain employee: only self.
  return !!employee.userId && employee.userId === user.id;
}

/** Company-scope for HR organizational config models (branches, positions, …). */
export async function hrCompanyScopeWhere(user, actingCompanyId = null) {
  return companyScopeWhere(user, 'companyId', actingCompanyId, strict);
}

export default { employeeScopeWhere, canAccessEmployee, hrCompanyScopeWhere, managedDepartmentIds };
