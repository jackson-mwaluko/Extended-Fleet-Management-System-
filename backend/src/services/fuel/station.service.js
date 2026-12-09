/*
 * Petrol stations the company works with: payment terms, credit, contacts,
 * and how much credit is in use.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { D, round2 } from '../finance/money.js';
import { FUEL_KINDS, PAYMENT_TERMS } from './constants.js';

const text = (v, max = 200) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));
const num = (v) => (v == null || v === '' ? null : Number(v));
const date = (v) => (v ? new Date(v) : null);

/** Clean station input. `partial` allows an update that leaves fields out. */
export function stationData(b, { partial = false } = {}) {
  const out = {};
  const has = (k) => b[k] !== undefined;
  if (!partial || has('name')) {
    out.name = text(b.name, 120);
    if (!out.name) throw ApiError.badRequest('Station name is required');
  }
  for (const k of ['brand', 'vendorId', 'country', 'region', 'town', 'accountNumber', 'contractRef', 'paymentDetails']) if (!partial || has(k)) out[k] = text(b[k]);
  for (const k of ['address', 'notes']) if (!partial || has(k)) out[k] = text(b[k], 1000);
  if (!partial || has('paymentTerms')) {
    const terms = [...new Set((Array.isArray(b.paymentTerms) ? b.paymentTerms : [b.paymentTerms || 'CASH']).map((t) => String(t).toUpperCase()))];
    const bad = terms.filter((t) => !PAYMENT_TERMS.includes(t));
    if (bad.length || !terms.length) throw ApiError.badRequest(`Payment terms must be from: ${PAYMENT_TERMS.join(', ')}`);
    out.paymentTerms = terms;
  }
  if (!partial || has('defaultPaymentTerm')) {
    const def = String(b.defaultPaymentTerm || out.paymentTerms?.[0] || 'CASH').toUpperCase();
    if (!PAYMENT_TERMS.includes(def)) throw ApiError.badRequest('Unknown default payment term');
    out.defaultPaymentTerm = def;
  }
  if (out.paymentTerms && out.defaultPaymentTerm && !out.paymentTerms.includes(out.defaultPaymentTerm)) throw ApiError.badRequest('The default payment term must be one the station accepts');
  if (!partial || has('fuelTypes')) {
    const kinds = [...new Set((Array.isArray(b.fuelTypes) && b.fuelTypes.length ? b.fuelTypes : ['DIESEL']).map((t) => String(t).toUpperCase()))];
    if (kinds.some((k) => !FUEL_KINDS.includes(k))) throw ApiError.badRequest(`Fuel types must be from: ${FUEL_KINDS.join(', ')}`);
    out.fuelTypes = kinds;
  }
  if (!partial || has('creditLimit')) {
    out.creditLimit = num(b.creditLimit);
    if (out.creditLimit != null && !(out.creditLimit >= 0)) throw ApiError.badRequest('Credit limit must be zero or more');
  }
  if (!partial || has('creditDays')) {
    out.creditDays = num(b.creditDays);
    if (out.creditDays != null && !(Number.isInteger(out.creditDays) && out.creditDays >= 0)) throw ApiError.badRequest('Credit days must be a whole number');
  }
  if (out.paymentTerms?.includes('CREDIT') && !partial && out.creditLimit == null) throw ApiError.badRequest('A credit station needs a credit limit');
  for (const k of ['gpsLat', 'gpsLng']) if (!partial || has(k)) out[k] = num(b[k]);
  if (out.gpsLat != null && !(out.gpsLat >= -90 && out.gpsLat <= 90)) throw ApiError.badRequest('Latitude must be between -90 and 90');
  if (out.gpsLng != null && !(out.gpsLng >= -180 && out.gpsLng <= 180)) throw ApiError.badRequest('Longitude must be between -180 and 180');
  for (const k of ['contractStart', 'contractEnd']) if (!partial || has(k)) out[k] = date(b[k]);
  if (out.contractStart && out.contractEnd && out.contractEnd < out.contractStart) throw ApiError.badRequest('The contract cannot end before it starts');
  if (!partial || has('currency')) out.currency = String(b.currency || 'TZS').toUpperCase().slice(0, 3);
  if (!partial || has('rating')) {
    out.rating = num(b.rating);
    if (out.rating != null && !(Number.isInteger(out.rating) && out.rating >= 1 && out.rating <= 5)) throw ApiError.badRequest('Rating is 1 to 5');
  }
  if (!partial || has('contacts')) {
    const list = Array.isArray(b.contacts) ? b.contacts : [];
    out.contacts = list.map((c) => ({ name: text(c?.name, 80), phone: text(c?.phone, 40), role: text(c?.role, 60), email: text(c?.email, 120) })).filter((c) => c.name || c.phone);
  }
  if (has('isActive')) out.isActive = !!b.isActive;
  return out;
}

/**
 * Credit in use per station: fuel taken on the station account (ACCOUNT) that
 * Finance has not yet reconciled against a statement or bill.
 */
export async function creditPositions(companyId, stationIds) {
  if (!stationIds.length) return new Map();
  const groups = await prisma.fuelTransaction.groupBy({
    by: ['stationId'],
    where: { companyId, stationId: { in: stationIds }, paymentMethod: 'ACCOUNT', reconciled: false },
    _sum: { totalAmount: true, litres: true },
    _count: { _all: true },
  });
  return new Map(groups.map((g) => [g.stationId, { used: round2(g._sum.totalAmount || 0), litres: round2(g._sum.litres || 0), fills: g._count._all }]));
}

/** Station list with credit used / available and the alert level. */
export function withCredit(station, position, alertPercent = 80) {
  const used = position?.used || 0;
  const limit = station.creditLimit == null ? null : Number(station.creditLimit);
  const pct = limit > 0 ? round2(D(used).div(D(limit)).mul(100)) : null;
  return {
    ...station,
    creditLimit: limit,
    creditUsed: used,
    creditAvailable: limit == null ? null : round2(D(limit).minus(D(used))),
    creditUsedPct: pct,
    unreconciledFills: position?.fills || 0,
    creditAlert: pct == null ? null : pct >= 100 ? 'OVER' : pct >= alertPercent ? 'NEAR' : null,
    contractExpired: station.contractEnd ? new Date(station.contractEnd) < new Date() : false,
  };
}

/** Find a station for a typed name (case and spaces ignored), for linking older records. */
export async function stationByName(companyId, name) {
  const n = text(name, 120);
  if (!n) return null;
  return prisma.fuelStation.findFirst({ where: { companyId, name: { equals: n, mode: 'insensitive' } } }).catch(() => null);
}
