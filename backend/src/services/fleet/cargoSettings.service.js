import prisma from '../../config/prisma.js';

const DEFAULTS = {
  defaultCurrency: 'USD',
  varianceTonnageThreshold: 0.5,
  variancePercentThreshold: 2,
  transitWarningDays: 7,
};

export async function getFleetCargoSettings(companyId) {
  const row = await prisma.fleetCargoSettings.findUnique({ where: { companyId } });
  if (row) return row;
  return { companyId, ...DEFAULTS, monthlyBudget: null };
}

export async function ensureFleetCargoSettings(companyId, updatedById = null) {
  return prisma.fleetCargoSettings.upsert({
    where: { companyId },
    create: { companyId, ...DEFAULTS, updatedById },
    update: {},
  });
}
