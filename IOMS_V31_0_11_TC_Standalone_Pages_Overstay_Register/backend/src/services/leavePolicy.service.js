import prisma from '../config/prisma.js';

/**
 * Resolve the policy that applies to an employee for a leave type. The most
 * specific active assignment wins (employee > grade/dept/type > company-wide),
 * tie-broken by explicit priority. Falls back to any active policy for the type.
 */
export async function resolvePolicy(employee, leaveTypeId) {
  const now = new Date();
  const policies = await prisma.leavePolicy.findMany({
    where: { leaveTypeId, deletedAt: null, isActive: true, companyId: employee.companyId ?? undefined },
    include: { assignments: { where: { isActive: true } } },
  });
  if (!policies.length) {
    // company-agnostic fallback
    const any = await prisma.leavePolicy.findFirst({ where: { leaveTypeId, deletedAt: null, isActive: true } });
    return any || null;
  }

  const withinWindow = (a) => (!a.effectiveFrom || a.effectiveFrom <= now) && (!a.effectiveTo || a.effectiveTo >= now);
  const score = (a) => {
    if (a.employeeId) return 100;
    if (a.jobGradeId) return 40;
    if (a.employmentTypeId) return 30;
    if (a.departmentId) return 20;
    return 10; // company-wide
  };
  const matches = (a) =>
    withinWindow(a) &&
    (!a.employeeId || a.employeeId === employee.id) &&
    (!a.jobGradeId || a.jobGradeId === employee.jobGradeId) &&
    (!a.employmentTypeId || a.employmentTypeId === employee.employmentTypeId) &&
    (!a.departmentId || a.departmentId === employee.departmentId);

  let best = null;
  let bestScore = -1;
  for (const p of policies) {
    for (const a of p.assignments) {
      if (!matches(a)) continue;
      const s = score(a) + (a.priority || 0);
      if (s > bestScore) { bestScore = s; best = p; }
    }
  }
  // No assignment matched → first policy for the type acts as the company default.
  return best || policies[0];
}

/** Static eligibility checks that don't depend on day counting. Returns an
 *  array of human-readable violation messages (empty = eligible). */
export function checkStaticEligibility({ employee, policy, startDate }) {
  const errors = [];
  if (employee.leaveEligible === false) errors.push('This employee is not eligible for leave.');
  if (!policy) return errors;

  if (policy.genderEligibility && employee.gender && employee.gender !== policy.genderEligibility) {
    errors.push(`This leave type is restricted to ${policy.genderEligibility.toLowerCase()} employees.`);
  }
  if (policy.probationRestricted && employee.probationEndDate && new Date(startDate) < new Date(employee.probationEndDate)) {
    errors.push('This leave type is not available during probation.');
  }
  if (policy.minNoticeDays && policy.minNoticeDays > 0) {
    const noticeDays = Math.floor((new Date(startDate) - new Date()) / 86400000);
    if (noticeDays < policy.minNoticeDays) errors.push(`This leave type requires at least ${policy.minNoticeDays} days notice.`);
  }
  return errors;
}

export default { resolvePolicy, checkStaticEligibility };
