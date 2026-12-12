/*
 * Petrol stations the company works with: payment terms, credit, contacts,
 * and how much credit is in use.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { D, round2 } from '../finance/money.js';
import { converterFor } from '../finance/ledger.service.js';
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
  const [groups, stations] = await Promise.all([
    prisma.fuelTransaction.groupBy({
      by: ['stationId', 'currency'],
      where: { companyId, stationId: { in: stationIds }, paymentMethod: 'ACCOUNT', reconciled: false },
      _sum: { totalAmount: true, litres: true },
      _count: { _all: true },
    }),
    prisma.fuelStation.findMany({ where: { id: { in: stationIds } }, select: { id: true, currency: true } }).catch(() => []),
  ]);
  const ccyOf = new Map((stations || []).map((s) => [s.id, String(s.currency || 'TZS').toUpperCase()]));
  const toCcy = moneyConverter(companyId);
  const out = new Map();
  for (const g of groups) {
    const target = ccyOf.get(g.stationId) || String(g.currency || 'TZS').toUpperCase();
    const from = String(g.currency || target).toUpperCase();
    const amount = Number(g._sum.totalAmount || 0);
    const pos = out.get(g.stationId) || { used: 0, litres: 0, fills: 0, currency: target, unconverted: {} };
    // Fills in another currency count against the credit at Finance's latest rate.
    const value = from === target ? amount : await toCcy(target).then((c) => c(amount, from));
    if (value == null) pos.unconverted[from] = round2(D(pos.unconverted[from] || 0).plus(amount));
    else pos.used = round2(D(pos.used).plus(value));
    pos.litres = round2(D(pos.litres).plus(g._sum.litres || 0));
    pos.fills += g._count._all;
    out.set(g.stationId, pos);
  }
  return out;
}

/**
 * Converters into any currency with the company's Finance rates, made once per
 * target. `c(amount, from, date)` gives null when a rate is missing.
 */
export function moneyConverter(companyId) {
  const made = new Map();
  return (target) => {
    const t = String(target || 'TZS').toUpperCase();
    if (!made.has(t)) made.set(t, converterFor(companyId, t).then((r) => r.convert).catch(() => (amount, from) => (String(from || t).toUpperCase() === t ? Number(amount) : null)));
    return made.get(t);
  };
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
    creditUnconverted: position?.unconverted && Object.keys(position.unconverted).length ? position.unconverted : null,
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

/* ── Agreed prices ─────────────────────────────────────────────────────────
 * The price per litre agreed in the station contract, per fuel type. Kept as
 * FuelPrice rows with source CONTRACT, so route costing, fuel prep and issuing
 * pick it up like any other station price.
 */

/** The latest agreed (CONTRACT) price per fuel type for each station. */
export async function agreedPricesOf(companyId, stationIds) {
  const out = new Map();
  if (!stationIds.length) return out;
  const rows = await prisma.fuelPrice.findMany({
    where: { companyId, stationId: { in: stationIds }, source: 'CONTRACT' },
    orderBy: { effectiveFrom: 'desc' },
    select: { stationId: true, fuelType: true, pricePerLitre: true, currency: true, effectiveFrom: true },
  });
  for (const r of rows) {
    const m = out.get(r.stationId) || {};
    if (!m[r.fuelType]) m[r.fuelType] = { pricePerLitre: Number(r.pricePerLitre), currency: r.currency, effectiveFrom: r.effectiveFrom };
    out.set(r.stationId, m);
  }
  return out;
}

/** Clean { DIESEL: 3200, PETROL: '' } into [[fuelType, price]] with only real prices. */
export function cleanAgreedPrices(input) {
  if (!input || typeof input !== 'object') return [];
  const out = [];
  for (const [k, v] of Object.entries(input)) {
    const kind = String(k).toUpperCase();
    if (!FUEL_KINDS.includes(kind)) throw ApiError.badRequest(`Unknown fuel type ${k}`);
    if (v == null || v === '') continue;
    const n = Number(v);
    if (!(n > 0)) throw ApiError.badRequest('An agreed price must be more than zero');
    out.push([kind, round2(n)]);
  }
  return out;
}

/**
 * Save the agreed prices. A price that differs from the current agreed price
 * starts from today (or the contract start, when that is later, for a new
 * contract); an unchanged price adds nothing.
 */
export async function saveAgreedPrices(station, input, userId, { always = false } = {}) {
  const list = cleanAgreedPrices(input);
  if (!list.length) return 0;
  const current = (await agreedPricesOf(station.companyId, [station.id])).get(station.id) || {};
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const start = station.contractStart && new Date(station.contractStart) > today ? new Date(station.contractStart) : always ? new Date() : today;
  let added = 0;
  for (const [fuelType, price] of list) {
    const was = current[fuelType];
    // A monthly price due for renewal is recorded even when it did not change.
    if (!always && was && was.pricePerLitre === price && was.currency === station.currency) continue;
    // eslint-disable-next-line no-await-in-loop
    await prisma.fuelPrice.create({ data: {
      companyId: station.companyId, stationId: station.id, fuelType, pricePerLitre: price, currency: station.currency || 'TZS',
      effectiveFrom: start, source: 'CONTRACT', note: station.contractRef ? `Agreed in contract ${station.contractRef}` : 'Agreed price', enteredById: userId || null,
    } });
    added += 1;
  }
  return added;
}

/* ── Signed contract file ──────────────────────────────────────────────────
 * Kept in the private fuel-contract bucket and read only through the station
 * endpoint. Its details live in the Setting table (fuel.station.contract:<id>).
 */
const contractKey = (id) => `fuel.station.contract:${id}`;

export async function contractFileOf(stationId) {
  const row = await prisma.setting.findUnique({ where: { key: contractKey(stationId) } }).catch(() => null);
  try { return row ? JSON.parse(row.value) : null; } catch { return null; }
}

export async function contractFilesOf(stationIds) {
  if (!stationIds.length) return new Map();
  const rows = await prisma.setting.findMany({ where: { key: { in: stationIds.map(contractKey) } } }).catch(() => []);
  const out = new Map();
  for (const r of rows) { try { out.set(r.key.slice(contractKey('').length), JSON.parse(r.value)); } catch { /* skip */ } }
  return out;
}

export async function setContractFile(stationId, file) {
  if (!file) { await prisma.setting.deleteMany({ where: { key: contractKey(stationId) } }); return null; }
  const value = JSON.stringify(file);
  await prisma.setting.upsert({ where: { key: contractKey(stationId) }, create: { key: contractKey(stationId), value }, update: { value } });
  return file;
}

/** Public view of the stored file: no storage key. */
export const contractFileView = (f) => (f ? { fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, uploadedAt: f.uploadedAt } : null);

/** Credit left at a station (null when it has no limit). */
export async function creditLeft(station) {
  if (station?.creditLimit == null) return null;
  const pos = (await creditPositions(station.companyId, [station.id])).get(station.id);
  return round2(D(station.creditLimit).minus(D(pos?.used || 0)));
}

/**
 * One station list for Fleet and the Fuel module: a refuel point with a typed
 * station name that matches a station in the list (case and spaces ignored) is
 * linked to it, and a linked point takes the station's own name. A name that
 * is not in the list stays as typed, so a route can still name a new station.
 */
export async function linkPointStations(companyId, points) {
  if (!points?.length) return points || [];
  const stations = await prisma.fuelStation.findMany({ where: { companyId }, select: { id: true, name: true, region: true, country: true, town: true } }).catch(() => []);
  const byId = new Map(stations.map((s) => [s.id, s]));
  const key = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const byName = new Map(stations.map((s) => [key(s.name), s]));
  return points.map((p) => {
    const s = (p.stationId && byId.get(p.stationId)) || (p.stationName ? byName.get(key(p.stationName)) : null);
    const out = { ...p, stationId: s?.id || null, stationName: s?.name || text(p.stationName, 200) };
    // The place defaults to the station's town, then its name.
    if (!text(out.locationName)) out.locationName = s?.town || s?.region || out.stationName || '';
    if (!out.region && s?.region) out.region = s.region;
    if (!out.country && s?.country) out.country = s.country;
    return out;
  });
}
