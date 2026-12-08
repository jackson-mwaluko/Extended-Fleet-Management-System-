/*
 * Configurable trip expense categories. Each category stores a base value of
 * the existing ExpenseCategory enum on TripExpense.category (so every Fleet
 * screen and report keeps working) plus its own code on categoryCode, and
 * rolls up into a Finance cost group. Companies can rename, add, retire or
 * reorder categories; the defaults below apply until they do.
 */
import prisma from '../../config/prisma.js';
import { EXPENSE_CATEGORY_GROUP } from './constants.js';

export const BASE_CATEGORIES = Object.keys(EXPENSE_CATEGORY_GROUP);

export const DEFAULT_EXPENSE_CATEGORIES = [
  ['FUEL', 'Fuel', 'FUEL', 'FUEL'],
  ['DRIVER_ALLOWANCE', 'Driver allowance', 'OTHER', 'DRIVER'],
  ['DRIVER_ADVANCE', 'Driver advance (against mileage)', 'OTHER', 'DRIVER'],
  ['MEALS', 'Meals', 'MEALS', 'DRIVER'],
  ['ACCOMMODATION', 'Accommodation', 'ACCOMMODATION', 'DRIVER'],
  ['TOLL', 'Road tolls', 'TOLL', 'BORDER'],
  ['TOLL_GATE', 'Toll gates', 'TOLL', 'BORDER'],
  ['BORDER_FEE', 'Border expenses', 'BORDER_FEE', 'BORDER'],
  ['CUSTOMS', 'Customs', 'CUSTOMS', 'BORDER'],
  ['FACILITATION', 'Clearing & facilitation', 'FACILITATION', 'BORDER'],
  ['ROAD_PERMIT', 'Permits', 'ROAD_PERMIT', 'BORDER'],
  ['POLICE_CHARGE', 'Police / authorised operational charges', 'OTHER', 'BORDER'],
  ['WEIGHBRIDGE', 'Weighbridge charges', 'WEIGHBRIDGE', 'BORDER'],
  ['LASHING', 'Lashing', 'OTHER', 'LOADING'],
  ['LOADING', 'Loading expenses', 'LOADING', 'LOADING'],
  ['OFFLOADING', 'Offloading expenses', 'OFFLOADING', 'LOADING'],
  ['PARKING', 'Parking', 'PARKING', 'DRIVER'],
  ['REPAIR', 'Vehicle repairs', 'REPAIR', 'WORKSHOP'],
  ['EMERGENCY_REPAIR', 'Emergency repairs', 'REPAIR', 'WORKSHOP'],
  ['TYRES', 'Tyres', 'TYRES', 'WORKSHOP'],
  ['OIL_LUBRICANTS', 'Oil & lubricants', 'SPARE_PARTS', 'WORKSHOP'],
  ['FILTERS', 'Filters', 'SPARE_PARTS', 'WORKSHOP'],
  ['SPARE_PARTS', 'Spare parts', 'SPARE_PARTS', 'WORKSHOP'],
  ['MAINTENANCE', 'Vehicle maintenance', 'REPAIR', 'WORKSHOP'],
  ['INSURANCE', 'Insurance-related trip expenses', 'OTHER', 'COMPLIANCE'],
  ['COMMUNICATION', 'Communication', 'COMMUNICATION', 'ADMINISTRATION'],
  ['OTHER', 'Other operational expenses', 'OTHER', 'OTHER'],
].map(([code, label, baseCategory, costGroup], i) => ({ code, label, baseCategory, costGroup, requiresReceipt: !['DRIVER_ALLOWANCE', 'DRIVER_ADVANCE', 'MEALS'].includes(code), isActive: true, sortOrder: (i + 1) * 10, builtIn: true }));

/** Merge defaults ← group-wide rows ← company rows (by code). */
export function mergeCategories(rows = [], companyId = null) {
  const by = new Map(DEFAULT_EXPENSE_CATEGORIES.map((c) => [c.code, { ...c }]));
  const apply = (r) => by.set(r.code, { ...(by.get(r.code) || {}), ...r, builtIn: by.get(r.code)?.builtIn || false });
  rows.filter((r) => r.companyId == null).forEach(apply);
  if (companyId) rows.filter((r) => r.companyId === companyId).forEach(apply);
  return [...by.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
}

export async function loadExpenseCategories(companyId = null) {
  let rows = [];
  try {
    rows = await prisma.expenseCategoryConfig.findMany({ where: { OR: [{ companyId: null }, ...(companyId ? [{ companyId }] : [])] } });
  } catch { /* table not migrated yet: defaults */ }
  return mergeCategories(rows, companyId);
}

/** Code → category for every company in a list (for ledger roll-ups). */
export async function categoryIndex(companyIds = []) {
  let rows = [];
  try {
    rows = await prisma.expenseCategoryConfig.findMany({ where: { OR: [{ companyId: null }, { companyId: { in: companyIds } }] } });
  } catch { /* defaults */ }
  const index = new Map();
  index.set(null, new Map(mergeCategories(rows, null).map((c) => [c.code, c])));
  for (const id of companyIds) index.set(id, new Map(mergeCategories(rows, id).map((c) => [c.code, c])));
  return (companyId, code) => (code ? (index.get(companyId) || index.get(null)).get(code) : null);
}

/**
 * Resolve the base enum and code for a new/edited expense: either a
 * configured code (categoryCode) or a legacy enum value (category).
 */
export function resolveCategory(categories, { categoryCode, category }) {
  if (categoryCode) {
    const c = categories.find((x) => x.code === categoryCode);
    if (!c || !c.isActive) return null;
    return { category: BASE_CATEGORIES.includes(c.baseCategory) ? c.baseCategory : 'OTHER', categoryCode: c.code, config: c };
  }
  const base = String(category || 'OTHER').toUpperCase();
  if (!BASE_CATEGORIES.includes(base)) return null;
  const c = categories.find((x) => x.code === base);
  return { category: base, categoryCode: c ? c.code : null, config: c || null };
}
