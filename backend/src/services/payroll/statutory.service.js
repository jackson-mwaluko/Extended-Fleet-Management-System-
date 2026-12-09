import prisma from '../../config/prisma.js';

const effWindow = (date) => ({ effectiveFrom: { lte: date }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] });

/** Resolve the PAYE tax rule (with ordered bands) for a company at a date. */
export async function resolveTaxRule(companyId, jurisdiction, date = new Date()) {
  const rules = await prisma.payrollTaxRule.findMany({
    where: { isActive: true, jurisdiction, AND: [{ OR: [{ companyId }, { companyId: null }] }, effWindow(date)] },
    include: { bands: { orderBy: { sequence: 'asc' } } },
    orderBy: [{ effectiveFrom: 'desc' }],
  });
  // Prefer a company-specific rule over the global template.
  return rules.find((r) => r.companyId === companyId) || rules[0] || null;
}

/**
 * Resolve a statutory rule (NSSF/SDL/WCF/HESLB/…) for a company at a date.
 * variant picks a flavour of the type (PAYE NON_RESIDENT, NHIF scheme); rules
 * without a variant are the plain ones.
 */
export async function resolveStatutoryRule(companyId, type, date = new Date(), employeeCategory = null, variant = null) {
  const rules = await prisma.payrollStatutoryRule.findMany({
    where: { type, isActive: true, variant, AND: [{ OR: [{ companyId }, { companyId: null }] }, effWindow(date)] },
    orderBy: [{ effectiveFrom: 'desc' }],
  });
  const catMatch = employeeCategory
    ? rules.find((r) => r.companyId === companyId && r.employeeCategory === employeeCategory)
      || rules.find((r) => r.companyId === null && r.employeeCategory === employeeCategory)
    : null;
  return catMatch
    || rules.find((r) => r.companyId === companyId && r.employeeCategory == null)
    || rules.find((r) => r.employeeCategory == null)
    || null;
}

/** Resolve the common statutory set at once (per employee category). */
export async function resolveStatutorySet(companyId, date, employeeCategory, jurisdiction = 'TZ-MAINLAND') {
  const [tax, nssf, sdl, wcf, heslb, payeNonResident, payeSecondary] = await Promise.all([
    resolveTaxRule(companyId, jurisdiction, date),
    resolveStatutoryRule(companyId, 'NSSF', date, employeeCategory),
    resolveStatutoryRule(companyId, 'SDL', date),
    resolveStatutoryRule(companyId, 'WCF', date),
    resolveStatutoryRule(companyId, 'HESLB', date, employeeCategory),
    resolveStatutoryRule(companyId, 'PAYE', date, employeeCategory, 'NON_RESIDENT'),
    resolveStatutoryRule(companyId, 'PAYE', date, employeeCategory, 'SECONDARY'),
  ]);
  return { tax, nssf, sdl, wcf, heslb, payeNonResident, payeSecondary };
}

export default { resolveTaxRule, resolveStatutoryRule, resolveStatutorySet };
