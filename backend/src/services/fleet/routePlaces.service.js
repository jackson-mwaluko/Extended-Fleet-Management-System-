/*
 * Routes are built from places. A route's origin and destination are Location
 * records (the same list shipments and rates use), so each place is entered once.
 *
 * Names are matched the way the rest of cargo matches masters: trimmed, spaces
 * collapsed, upper case. "Dar es Salaam " and "DAR ES SALAAM" are one place.
 */
import prisma from '../../config/prisma.js';
import { masterTextKey, normalizeMasterText } from './cargoNormalize.js';

/** The company's places, keyed by name (first one wins when a name exists in two countries). */
export async function placesByName(companyId, db = prisma) {
  const rows = await db.location.findMany({ where: { companyId, deletedAt: null }, select: { id: true, name: true, country: true }, orderBy: { createdAt: 'asc' } });
  const map = new Map();
  for (const r of rows) if (!map.has(masterTextKey(r.name))) map.set(masterTextKey(r.name), r);
  return map;
}

/**
 * A known place for a name. Shipments and the routes made from them write a place
 * as "NAME, COUNTRY", so when the whole text is not a place, the part before the
 * last comma is tried.
 */
export function findPlace(known, text) {
  const key = masterTextKey(text);
  if (!key) return null;
  if (known.has(key)) return known.get(key);
  const cut = key.lastIndexOf(', ');
  return cut > 0 ? known.get(key.slice(0, cut)) || null : null;
}

/**
 * The place for a name, created when the company does not have it yet. Used when
 * someone saves a route: typing a new town there is a deliberate act.
 */
export async function placeFor(companyId, name, { userId = null, known = null, db = prisma } = {}) {
  const clean = normalizeMasterText(name);
  if (!clean) return null;
  const map = known || await placesByName(companyId, db);
  const hit = findPlace(map, clean);
  if (hit) return hit;
  // Create under the company's row lock, looking again first: two saves typing
  // the same new town at once make one place. `db` may already be a transaction.
  const createLocked = async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`;
    const fresh = findPlace(await placesByName(companyId, tx), clean);
    if (fresh) return fresh;
    return tx.location.create({ data: { companyId, name: clean, type: 'BOTH', createdById: userId }, select: { id: true, name: true, country: true } });
  };
  const created = typeof db.$transaction === 'function' ? await db.$transaction(createLocked) : await createLocked(db);
  map.set(masterTextKey(clean), created);
  return created;
}

/** origin/destination names → { origin, destination, originLocationId, destinationLocationId } for a route write. */
export async function routeEnds(companyId, { origin, destination }, { userId = null, db = prisma } = {}) {
  const known = await placesByName(companyId, db);
  const from = origin ? await placeFor(companyId, origin, { userId, known, db }) : null;
  const to = destination ? await placeFor(companyId, destination, { userId, known, db }) : null;
  return {
    origin: from?.name ?? (origin === undefined ? undefined : null),
    destination: to?.name ?? (destination === undefined ? undefined : null),
    originLocationId: from?.id ?? (origin === undefined ? undefined : null),
    destinationLocationId: to?.id ?? (destination === undefined ? undefined : null),
  };
}

const bareName = (text) => { const key = masterTextKey(text); const cut = key.lastIndexOf(', '); return cut > 0 ? key.slice(0, cut) : key; };
/** Two ends are the same place when their names agree, with or without ", COUNTRY". */
export const sameEnd = (a, b) => !!masterTextKey(a) && (masterTextKey(a) === masterTextKey(b) || bareName(a) === bareName(b));

/** The route between two places, if the company has one (by place link, then by name). */
export async function routeBetween(companyId, { loadingLocationId, destinationLocationId, loadingPoint, offloadingPoint }, db = prisma) {
  if (loadingLocationId && destinationLocationId) {
    const linked = await db.route.findFirst({ where: { companyId, isActive: true, originLocationId: loadingLocationId, destinationLocationId }, orderBy: { createdAt: 'asc' } });
    if (linked) return linked;
  }
  if (!masterTextKey(loadingPoint) || !masterTextKey(offloadingPoint)) return null;
  const candidates = await db.route.findMany({ where: { companyId, isActive: true, origin: { not: null }, destination: { not: null } }, orderBy: { createdAt: 'asc' } });
  return candidates.find((r) => sameEnd(r.origin, loadingPoint) && sameEnd(r.destination, offloadingPoint)) || null;
}

/**
 * The one-off matching of existing routes to places. Each route without a place
 * link is matched by name. With `apply`, matches are saved; with `createMissing`,
 * names no place has yet become new places (otherwise they are only reported).
 */
export async function linkRoutesToPlaces({ companyId = null, apply = false, createMissing = false, db = prisma } = {}) {
  const routes = await db.route.findMany({
    where: { ...(companyId ? { companyId } : {}), OR: [{ originLocationId: null, origin: { not: null } }, { destinationLocationId: null, destination: { not: null } }] },
    select: { id: true, companyId: true, name: true, origin: true, destination: true, originLocationId: true, destinationLocationId: true },
    orderBy: [{ companyId: 'asc' }, { name: 'asc' }],
  });
  const byCompany = new Map();
  const report = { routes: routes.length, linked: [], missing: [], created: [] };
  for (const r of routes) {
    if (!byCompany.has(r.companyId)) byCompany.set(r.companyId, await placesByName(r.companyId, db));
    const known = byCompany.get(r.companyId);
    const data = {};
    for (const [nameKey, idKey] of [['origin', 'originLocationId'], ['destination', 'destinationLocationId']]) {
      if (r[idKey] || !r[nameKey]) continue;
      let place = findPlace(known, r[nameKey]);
      if (!place && createMissing && apply) {
        place = await placeFor(r.companyId, r[nameKey], { known, db }); // now in `known`, so made once
        report.created.push({ companyId: r.companyId, name: place.name });
      }
      if (place) data[idKey] = place.id;
      else report.missing.push({ routeId: r.id, route: r.name, end: nameKey, name: r[nameKey] });
    }
    if (Object.keys(data).length) {
      report.linked.push({ routeId: r.id, route: r.name, ...data });
      if (apply) await db.route.update({ where: { id: r.id }, data });
    }
  }
  return report;
}
