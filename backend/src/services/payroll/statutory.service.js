import prisma from '../../config/prisma.js';

const effWindow = (date) => ({ effectiveFrom: { lte: date }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] });

/** Resolve the PAYE tax rule (with ordered bands) for a company at a date. */
export async function resolveTaxRule(companyId, jurisdiction, date = new Date()) {
  const rules = await prisma.payrollTaxRule.findMany({
    where: { isActive: true, jurisdiction, OR: [{ companyId }, { companyId: null }], ...effWindow(date) },
    include: { bands: { orderBy: { sequence: 'asc' } } },
    orderBy: [{ effectiveFrom: 'desc' }],
  });
  // Prefer a company-specific rule over the global template.
  return rules.find((r) => r.companyId === companyId) || rules[0] || null;
}

/** Resolve a statutory rule (NSSF/SDL/WCF/HESLB/…) for a company at a date. */
export async function resolveStatutoryRule(companyId, type, date = new Date(), employeeCategory = null) {
  const rules = await prisma.payrollStatutoryRule.findMany({
    where: { type, isActive: true, OR: [{ companyId }, { companyId: null }], ...effWindow(date) },
    orderBy: [{ effectiveFrom: 'desc' }],
  });
  const catMatch = employeeCategory
    ? rules.find((r) => r.companyId === companyId && r.employeeCategory === employeeCategory)
      || rules.find((r) => r.companyId === null && r.employeeCategory === employeeCategory)
    : null;
  return catMatch || rules.find((r) => r.companyId === companyId) || rules.find((r) => r.employeeCategory == null) || rules[0] || null;
}

/** Resolve the common statutory set at once. */
export async function resolveStatutorySet(companyId, date, employeeCategory) {
  const [tax, nssf, sdl, wcf, heslb] = await Promise.all([
    resolveTaxRule(companyId, 'TZ-MAINLAND', date),
    resolveStatutoryRule(companyId, 'NSSF', date, employeeCategory),
    resolveStatutoryRule(companyId, 'SDL', date),
    resolveStatutoryRule(companyId, 'WCF', date),
    resolveStatutoryRule(companyId, 'HESLB', date, employeeCategory),
  ]);
  return { tax, nssf, sdl, wcf, heslb };
}

export default { resolveTaxRule, resolveStatutoryRule, resolveStatutorySet };
