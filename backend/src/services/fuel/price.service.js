/*
 * Fuel prices with dates. The one place route costing, trip calibration,
 * fuel prep and loss amounts get a price per litre from.
 */
import prisma from '../../config/prisma.js';

const up = (s) => (s == null ? '' : String(s).trim().toUpperCase());

/**
 * The price in force for a station / depot / place on a date, from a list of
 * FuelPrice rows. A station's own price beats a depot, which beats a region in
 * the same country, a region, then a country. Within a level the newest
 * effectiveFrom on or before the date wins. Returns null when nothing applies.
 */
export function pickPrice(prices, { stationId = null, depotId = null, region = null, country = null, fuelType = 'DIESEL', date = new Date() } = {}) {
  const at = new Date(date).getTime();
  const live = (prices || []).filter((p) => up(p.fuelType || 'DIESEL') === up(fuelType || 'DIESEL')
    && new Date(p.effectiveFrom).getTime() <= at
    && (p.effectiveTo == null || new Date(p.effectiveTo).getTime() >= at));
  const generic = (p) => !p.stationId && !p.depotId;
  const levels = [
    stationId && ['STATION', (p) => p.stationId === stationId],
    depotId && ['DEPOT', (p) => p.depotId === depotId],
    region && country && ['REGION', (p) => generic(p) && up(p.region) === up(region) && up(p.country) === up(country)],
    region && ['REGION', (p) => generic(p) && up(p.region) === up(region) && !p.country],
    country && ['COUNTRY', (p) => generic(p) && !p.region && up(p.country) === up(country)],
  ].filter(Boolean);
  for (const [level, match] of levels) {
    const hits = live.filter(match).sort((a, b) => new Date(b.effectiveFrom) - new Date(a.effectiveFrom));
    if (hits.length) {
      const p = hits[0];
      return { pricePerLitre: Number(p.pricePerLitre), currency: p.currency, effectiveFrom: p.effectiveFrom, source: p.source, priceId: p.id, level };
    }
  }
  return null;
}

/** Percentage change from one price to the next (null when there is no earlier price). */
export const priceChangePct = (prev, next) => (prev > 0 && next > 0 ? Math.round(((next - prev) / prev) * 10000) / 100 : null);

/** Price for one place and date, read from the database. */
export async function getPrice(companyId, ctx = {}) {
  const or = [];
  if (ctx.stationId) or.push({ stationId: ctx.stationId });
  if (ctx.depotId) or.push({ depotId: ctx.depotId });
  if (ctx.region || ctx.country) or.push({ stationId: null, depotId: null });
  if (!or.length) return null;
  const prices = await prisma.fuelPrice.findMany({
    where: { companyId, fuelType: ctx.fuelType || 'DIESEL', effectiveFrom: { lte: ctx.date ? new Date(ctx.date) : new Date() }, OR: or },
    orderBy: { effectiveFrom: 'desc' },
    take: 200,
  });
  return pickPrice(prices, ctx);
}

/** The current price of every station (and region) of a company, with the change from the price before. */
export async function currentPrices(companyId, { fuelType = 'DIESEL' } = {}) {
  const rows = await prisma.fuelPrice.findMany({
    where: { companyId, fuelType, effectiveFrom: { lte: new Date() } },
    orderBy: { effectiveFrom: 'desc' },
    take: 3000,
  });
  const byKey = new Map();
  for (const p of rows) {
    if (p.effectiveTo && new Date(p.effectiveTo) < new Date()) continue;
    const key = p.stationId ? `s:${p.stationId}` : p.depotId ? `d:${p.depotId}` : `r:${up(p.region)}|${up(p.country)}`;
    const list = byKey.get(key) || [];
    if (list.length < 2) list.push(p);
    byKey.set(key, list);
  }
  return [...byKey.values()].map(([cur, prev]) => ({
    ...cur,
    pricePerLitre: Number(cur.pricePerLitre),
    previousPrice: prev ? Number(prev.pricePerLitre) : null,
    changePct: prev ? priceChangePct(Number(prev.pricePerLitre), Number(cur.pricePerLitre)) : null,
  }));
}
