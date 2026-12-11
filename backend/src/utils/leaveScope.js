import { ROLE_RANK } from '../middleware/rbac.js';
import { companyScopeWhere } from './companyScope.js';
import { managedDepartmentIds } from './hrScope.js';

/*
 * Row-level scoping for leave records, layered on the same company/department/
 * self model used across HR. Returns a Prisma `where` fragment for LeaveRequest
 * (and, via companyId, for any company-scoped leave model).
 *
 *   SUPER_ADMIN / allCompanies ... every company
 *   ICT_ADMIN / ICT_TECHNICIAN .... their accessible companies (HR view)
 *   DEPARTMENT_MANAGER ............ their departments + their own requests
 *   EMPLOYEE ...................... only their own requests
 *
 * Strict isolation: leave data with no company is never treated as shared.
 */
const strict = { includeShared: false };

export async function leaveRequestScopeWhere(user, actingCompanyId = null) {
  const company = await companyScopeWhere(user, 'companyId', actingCompanyId, strict);
  const rank = ROLE_RANK[user.role] || 0;

  if (rank >= ROLE_RANK.ICT_TECHNICIAN) return company;

  if (user.role === 'DEPARTMENT_MANAGER') {
    const deptIds = await managedDepartmentIds(user);
    const or = [{ employee: { userId: user.id } }];
    if (deptIds.length) or.push({ employee: { departmentId: { in: deptIds } } });
    const roleWhere = { OR: or };
    return Object.keys(company).length ? { AND: [company, roleWhere] } : roleWhere;
  }

  // Plain employee: only their own.
  return { employee: { userId: user.id } };
}

/** Company-only scope for company-scoped leave config/report models. */
export async function leaveCompanyScopeWhere(user, actingCompanyId = null) {
  return companyScopeWhere(user, 'companyId', actingCompanyId, strict);
}

/** True if the two [start,end] inclusive date ranges overlap. */
export function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return new Date(aStart) <= new Date(bEnd) && new Date(bStart) <= new Date(aEnd);
}

const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

/** The calendar day a leave date names: a "YYYY-MM-DD…" string as written, anything else on the EAT clock. */
export function leaveDay(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() + EAT_OFFSET_MS).toISOString().slice(0, 10);
}

/** Today's date in East Africa (UTC+3), "YYYY-MM-DD". */
export const todayEat = (now = new Date()) => new Date(now.getTime() + EAT_OFFSET_MS).toISOString().slice(0, 10);

/** Leave cannot be applied for days that have already passed (today is fine). */
export function startsInThePast(startDate, now = new Date()) {
  const day = leaveDay(startDate);
  return !!day && day < todayEat(now);
}

export const PAST_LEAVE_MESSAGE = 'Leave cannot be applied for days that have already passed. Choose today or a later date.';

export default { leaveRequestScopeWhere, leaveCompanyScopeWhere, rangesOverlap, leaveDay, todayEat, startsInThePast };
