import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { round2 } from '../finance/money.js';

export function normalizeRequestCharges(input) {
  if (!Array.isArray(input) || input.length > 200) throw ApiError.badRequest('Save up to 200 payment request charges.');
  const codes = new Set();
  return input.map((row) => {
    const code = String(row?.code || '').trim().toUpperCase();
    const label = String(row?.label || '').trim().slice(0, 120);
    const currency = String(row?.currency || '').trim().toUpperCase();
    const basis = row?.basis || 'ONCE';
    const rate = Number(row?.amount);
    const amount = Number.isFinite(rate) ? round2(rate) : 0;
    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code) || !label || !/^[A-Z]{3}$/.test(currency)
      || !['ONCE', 'PER_TRUCK', 'PER_TRAILER'].includes(basis) || !(amount > 0 && amount <= 1e12)) {
      throw ApiError.badRequest('Each charge needs a code, name, currency, valid basis and a positive amount.');
    }
    if (codes.has(code)) throw ApiError.badRequest(`The charge code ${code} is already used.`);
    codes.add(code);
    return { code, label, currency, basis, amount };
  });
}

export async function requestFleet(companyId, assets) {
  const where = { companyId, isActive: true, deletedAt: null };
  if (assets !== undefined && (!Array.isArray(assets) || assets.length > 100)) throw ApiError.badRequest('Choose up to 100 trucks or trailers.');
  if (assets?.some((asset) => !['TRUCK', 'TRAILER'].includes(asset?.type) || typeof asset.id !== 'string' || !asset.id)) {
    throw ApiError.badRequest('Choose trucks or trailers from the company register.');
  }
  const read = async (model, type) => {
    const ids = assets?.filter((asset) => asset.type === type).map((asset) => asset.id);
    if (ids && !ids.length) return [];
    const rows = await prisma[model].findMany({
      where: { ...where, ...(ids ? { id: { in: ids } } : {}) }, select: { id: true, registrationNumber: true }, orderBy: { registrationNumber: 'asc' },
    });
    if (ids && rows.length !== new Set(ids).size) throw ApiError.badRequest('One of the selected trucks or trailers is unavailable in this company.');
    return rows.map((row) => ({ ...row, type }));
  };
  const groups = await Promise.all([read('vehicle', 'TRUCK'), read('trailer', 'TRAILER')]);
  return groups.flat();
}

export function priceRequestLines(input, catalog, assets, currency) {
  const byCode = new Map(catalog.map((charge) => [charge.code, charge]));
  const counts = { ONCE: 1, PER_TRUCK: assets.filter((a) => a.type === 'TRUCK').length, PER_TRAILER: assets.filter((a) => a.type === 'TRAILER').length };
  const errors = [];
  const lines = (Array.isArray(input) ? input : []).map((raw, i) => {
    const codes = Array.isArray(raw?.chargeCodes) ? [...new Set(raw.chargeCodes.map((code) => String(code).trim().toUpperCase()).filter(Boolean))] : [];
    const fail = (message) => errors.push({ line: i + 1, field: 'charges', message });
    if (!codes.length || codes.length > 30) fail('Select between 1 and 30 saved charges.');
    const charges = [];
    for (const code of codes.slice(0, 30)) {
      const charge = byCode.get(code);
      if (!charge || charge.currency !== currency) { fail(`${code} is not available in ${currency} for this company.`); continue; }
      const quantity = counts[charge.basis];
      if (!quantity) { fail(`Attach a ${charge.basis === 'PER_TRUCK' ? 'truck' : 'trailer'} to use ${charge.label}.`); continue; }
      charges.push({ code, label: charge.label, unitAmount: charge.amount, quantity, amount: round2(charge.amount * quantity) });
    }
    return { ...raw, chargeCodes: codes, charges, amount: round2(charges.reduce((sum, charge) => sum + charge.amount, 0)) };
  });
  return { lines, errors };
}
