/*
 * Stations whose contract price changes every month.
 *
 * In Tanzania new pump prices take effect on the first Wednesday of each month.
 * For a station on a monthly price, the price per litre must be updated from
 * that Wednesday. Fuel can still be issued at the old price for 7 days of
 * grace; from the 8th day issuing at the station is refused until a new price
 * is entered. Only a contract longer than one month can be on a monthly price,
 * and only while it is in force.
 *
 * The station's choice is kept in the Setting table (fuel.station.pricing:<id>).
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

export const PRICE_MODES = ['FIXED', 'MONTHLY'];
export const GRACE_DAYS = 7;
// A price entered this many days before the first Wednesday counts for the new month
// (prices are announced a day or two before they apply).
const EARLY_DAYS = 2;
const EAT_OFFSET = 3 * 3600000; // East Africa Time, UTC+3
const DAY = 86400000;
const key = (id) => `fuel.station.pricing:${id}`;

/** 'YYYY-MM-DD' of a moment in East Africa Time. */
export const eatDay = (d) => new Date(new Date(d).getTime() + EAT_OFFSET).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const monthName = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const niceDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The first Wednesday of a month, 'YYYY-MM-DD' (month is 0–11). */
export function firstWednesday(year, month) {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay(); // 0 Sun … 3 Wed
  const day = 1 + ((3 - first + 7) % 7);
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

/**
 * The price month in force: it starts on the first Wednesday of this month, or
 * of last month when this month's first Wednesday has not come yet.
 */
export function priceCycle(now = new Date()) {
  const today = eatDay(now);
  const [y, m] = today.split('-').map(Number);
  let start = firstWednesday(y, m - 1);
  if (today < start) start = m === 1 ? firstWednesday(y - 1, 11) : firstWednesday(y, m - 2);
  return { today, start, blockFrom: addDays(start, GRACE_DAYS), lastGraceDay: addDays(start, GRACE_DAYS - 1), month: monthName(start), day: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY) };
}

/** True when the contract runs for more than one calendar month. */
export function longerThanMonth(start, end) {
  if (!start || !end) return false;
  const s = new Date(start);
  const plus = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, s.getUTCDate()));
  return new Date(end) > plus;
}

/** Whole days the contract runs (null without both dates). */
export function contractLengthDays(start, end) {
  if (!start || !end) return null;
  return Math.round((Date.parse(eatDay(end)) - Date.parse(eatDay(start))) / DAY);
}

export function cleanPriceMode(mode, station) {
  const m = String(mode || 'FIXED').toUpperCase();
  if (!PRICE_MODES.includes(m)) throw ApiError.badRequest('The fuel price is either fixed or changes every month');
  if (m === 'MONTHLY' && !longerThanMonth(station.contractStart, station.contractEnd)) throw ApiError.badRequest('A monthly fuel price needs a contract longer than one month');
  return m;
}

export async function pricingOf(stationIds) {
  const out = new Map();
  if (!stationIds.length) return out;
  const rows = await prisma.setting.findMany({ where: { key: { in: stationIds.map(key) } } }).catch(() => []);
  for (const r of rows) { try { out.set(r.key.slice(key('').length), JSON.parse(r.value)); } catch { /* skip */ } }
  return out;
}

export async function setPricing(stationId, priceMode, userId) {
  const value = JSON.stringify({ priceMode, updatedAt: new Date().toISOString(), updatedById: userId || null });
  await prisma.setting.upsert({ where: { key: key(stationId) }, create: { key: key(stationId), value }, update: { value } });
}

/** The monthly price applies: chosen, contract longer than a month and in force today. */
export function monthlyApplies(station, mode, now = new Date()) {
  if (mode !== 'MONTHLY' || !longerThanMonth(station.contractStart, station.contractEnd)) return false;
  const today = eatDay(now);
  if (station.contractStart && eatDay(station.contractStart) > today) return false;
  return eatDay(station.contractEnd) >= today;
}

/**
 * Price status of monthly stations: OK (updated this price month), DUE (in the
 * 7-day grace) or BLOCKED (grace over). Null for a station not on a monthly price.
 */
export async function priceStatuses(companyId, stations, now = new Date()) {
  const out = new Map();
  const modes = await pricingOf(stations.map((s) => s.id));
  const monthly = stations.filter((s) => monthlyApplies(s, modes.get(s.id)?.priceMode, now));
  for (const s of stations) if (!monthly.includes(s)) out.set(s.id, null);
  if (!monthly.length) return out;
  const c = priceCycle(now);
  const startAt = new Date(Date.parse(`${c.start}T00:00:00Z`) - EAT_OFFSET);
  const updated = await prisma.fuelPrice.findMany({
    where: { companyId, stationId: { in: monthly.map((s) => s.id) }, OR: [{ effectiveFrom: { gte: startAt } }, { createdAt: { gte: new Date(startAt.getTime() - EARLY_DAYS * DAY) } }] },
    select: { stationId: true },
  });
  const fresh = new Set(updated.map((p) => p.stationId));
  for (const s of monthly) {
    // A contract that only started this price month starts with the price agreed on it.
    const startedThisCycle = s.contractStart && eatDay(s.contractStart) >= c.start && s.createdAt && eatDay(s.createdAt) >= addDays(c.start, -EARLY_DAYS);
    const ok = fresh.has(s.id) || startedThisCycle;
    out.set(s.id, {
      mode: 'MONTHLY', month: c.month, cycleStart: c.start, lastGraceDay: c.lastGraceDay, blockFrom: c.blockFrom, day: c.day,
      state: ok ? 'OK' : c.today < c.blockFrom ? 'DUE' : 'BLOCKED',
    });
  }
  return out;
}

export async function priceStatusOf(station, now = new Date()) {
  return (await priceStatuses(station.companyId, [station], now)).get(station.id) || null;
}

/** Refuse fuel at a monthly-price station whose grace for the new price is over. */
export async function assertPriceCurrent(station, now = new Date()) {
  if (!station) return;
  const st = await priceStatusOf(station, now);
  if (st?.state === 'BLOCKED') {
    throw ApiError.badRequest(`The fuel price at ${station.name} has not been updated for ${st.month}. New prices started on ${niceDay(st.cycleStart)} and the ${GRACE_DAYS}-day grace ended on ${niceDay(st.lastGraceDay)}. Update the station's price per litre before issuing fuel there.`);
  }
}
