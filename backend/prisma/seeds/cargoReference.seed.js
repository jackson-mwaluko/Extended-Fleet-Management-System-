/**
 * Reference seed structure for the Cargo Movement module.
 * Run explicitly per company after master clients exist, or from a future admin UI.
 *
 * Usage (example):
 *   node -e "import('./prisma/seeds/cargoReference.seed.js').then(m => m.seedCargoReference({ companyId: '...' }))"
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/** Normalized alias key for import matching (uppercase, collapsed whitespace). */
export function normalizeAlias(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

/** Default per-company cargo settings when none exist. */
export async function ensureFleetCargoSettings(companyId, updatedById = null) {
  const { ensureFleetCargoSettings: ensure } = await import('../../src/services/fleet/cargoSettings.service.js');
  return ensure(companyId, updatedById);
}

/**
 * Seed starter master data from common historical spreadsheet values.
 * Does not create Trips — master data only.
 */
export async function seedCargoReference({ companyId, createdById = null }) {
  if (!companyId) throw new Error('companyId is required');

  await ensureFleetCargoSettings(companyId, createdById);

  const cargoNames = [
    'COAL',
    'COOPER CONCENTRATE',
    'LOOSE BITUMEN',
    'LOOSE',
  ];

  const locations = [
    { name: 'NDOLA, ZAMBIA', country: 'Zambia', type: 'LOADING_POINT' },
    { name: 'DAR ES SALAAM', country: 'Tanzania', type: 'OFFLOADING_POINT' },
    { name: 'TANGA PORT', country: 'Tanzania', type: 'LOADING_POINT' },
    { name: 'CHINGOLA, ZAMBIA', country: 'Zambia', type: 'OFFLOADING_POINT' },
    { name: 'SONGEA', country: 'Tanzania', type: 'LOADING_POINT' },
    { name: 'MOMOTO', country: 'DRC', type: 'OFFLOADING_POINT' },
  ];

  for (const name of cargoNames) {
    await prisma.cargoType.upsert({
      where: { companyId_name: { companyId, name } },
      create: { companyId, name, createdById, isActive: true },
      update: { isActive: true },
    });
  }

  for (const loc of locations) {
    await prisma.location.upsert({
      where: { companyId_name_country: { companyId, name: loc.name, country: loc.country } },
      create: { companyId, ...loc, createdById, isActive: true },
      update: { isActive: true, type: loc.type },
    });
  }

  return { cargoTypes: cargoNames.length, locations: locations.length };
}

export default { seedCargoReference, ensureFleetCargoSettings, normalizeAlias };
