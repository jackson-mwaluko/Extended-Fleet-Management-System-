/*
 * How payroll pages are shown for a company: which names appear beside each
 * person (payroll name, registered document name, account name), which
 * dashboard cards and sections are on, the default population (all, drivers,
 * staff) and how many months the trend covers. Kept in the Setting table.
 */
import prisma from '../../config/prisma.js';

export const DEFAULT_DISPLAY = {
  names: { payroll: true, registered: true, account: true },
  cards: { personnel: true, gross: true, net: true, review: true },
  sections: { trend: true, personnel: true, movement: true, runs: true, discrepancies: true, actions: true },
  population: 'ALL',
  months: 6,
};

export const displayKey = (companyId) => `payroll.display.${companyId || 'GLOBAL'}`;

const pickBools = (defaults, value) => Object.fromEntries(Object.keys(defaults).map((k) => [k, typeof value?.[k] === 'boolean' ? value[k] : defaults[k]]));

/** A clean settings object: unknown keys dropped, missing ones defaulted. */
export function cleanDisplay(value = {}) {
  const names = pickBools(DEFAULT_DISPLAY.names, value.names);
  return {
    // At least one name stays on, or nobody could be told apart.
    names: Object.values(names).some(Boolean) ? names : { ...names, payroll: true },
    cards: pickBools(DEFAULT_DISPLAY.cards, value.cards),
    sections: pickBools(DEFAULT_DISPLAY.sections, value.sections),
    population: ['ALL', 'DRIVERS', 'STAFF'].includes(value.population) ? value.population : DEFAULT_DISPLAY.population,
    months: [3, 6, 12].includes(Number(value.months)) ? Number(value.months) : DEFAULT_DISPLAY.months,
  };
}

export async function getDisplaySettings(companyId) {
  const row = await prisma.setting.findUnique({ where: { key: displayKey(companyId) } });
  let saved = {};
  try { saved = row?.value ? JSON.parse(row.value) : {}; } catch { saved = {}; }
  return cleanDisplay(saved);
}

export async function saveDisplaySettings(companyId, value) {
  const clean = cleanDisplay(value);
  await prisma.setting.upsert({ where: { key: displayKey(companyId) }, update: { value: JSON.stringify(clean) }, create: { key: displayKey(companyId), value: JSON.stringify(clean) } });
  return clean;
}
