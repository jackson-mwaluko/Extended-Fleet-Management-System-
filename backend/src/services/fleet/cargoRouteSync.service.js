import prisma from '../../config/prisma.js';
import { CARGO_KIND } from './cargoMovement.service.js';

const key = (companyId, origin, destination) => `${companyId}|${origin.toUpperCase()}|${destination.toUpperCase()}`;

/**
 * Make sure every loading point → destination pair used by cargo shipments has
 * a Route record, and link the shipments to it. Idempotent: only shipments with
 * no routeId are looked at, so once synced the query returns nothing.
 *
 * Class defaults to LOCAL, or CROSS_BORDER when both location masters carry
 * different countries. Return legs (LUSAKA → DAR) are separate routes because
 * origin and destination differ.
 */
export async function syncCargoRoutes(scope = {}, userId = null) {
  const trips = await prisma.trip.findMany({
    where: {
      ...scope,
      tripKind: CARGO_KIND,
      deletedAt: null,
      routeId: null,
      loadingPoint: { not: null },
      offloadingPoint: { not: null },
    },
    select: { id: true, companyId: true, loadingPoint: true, offloadingPoint: true, loadingLocationId: true, destinationLocationId: true },
  });
  if (!trips.length) return { created: 0, linked: 0 };

  const groups = new Map();
  for (const trip of trips) {
    const origin = trip.loadingPoint.trim();
    const destination = trip.offloadingPoint.trim();
    if (!origin || !destination) continue;
    const k = key(trip.companyId, origin, destination);
    if (!groups.has(k)) groups.set(k, { companyId: trip.companyId, origin, destination, tripIds: [], locationIds: new Set() });
    const g = groups.get(k);
    g.tripIds.push(trip.id);
    if (trip.loadingLocationId) g.loadingLocationId ??= trip.loadingLocationId;
    if (trip.destinationLocationId) g.destinationLocationId ??= trip.destinationLocationId;
  }

  const companyIds = [...new Set([...groups.values()].map((g) => g.companyId))];
  const locationIds = [...new Set([...groups.values()].flatMap((g) => [g.loadingLocationId, g.destinationLocationId]).filter(Boolean))];
  const [existing, locations] = await Promise.all([
    prisma.route.findMany({ where: { companyId: { in: companyIds } }, select: { id: true, companyId: true, origin: true, destination: true, isActive: true } }),
    locationIds.length ? prisma.location.findMany({ where: { id: { in: locationIds } }, select: { id: true, country: true } }) : [],
  ]);
  const existingByKey = new Map();
  for (const r of existing) {
    if (!r.origin || !r.destination) continue;
    const k = key(r.companyId, r.origin.trim(), r.destination.trim());
    // Prefer an active route when duplicates exist.
    if (!existingByKey.has(k) || r.isActive) existingByKey.set(k, r);
  }
  const countryOf = new Map(locations.map((l) => [l.id, l.country?.trim().toUpperCase() || null]));

  let created = 0;
  let linked = 0;
  for (const [k, g] of groups) {
    let route = existingByKey.get(k);
    if (!route) {
      const from = countryOf.get(g.loadingLocationId);
      const to = countryOf.get(g.destinationLocationId);
      const complianceOperation = from && to && from !== to ? 'CROSS_BORDER' : 'LOCAL';
      route = await prisma.route.create({
        data: {
          companyId: g.companyId,
          name: `${g.origin} → ${g.destination}`,
          origin: g.origin,
          destination: g.destination,
          originLocationId: g.loadingLocationId || null,
          destinationLocationId: g.destinationLocationId || null,
          complianceOperation,
          isCrossBorder: complianceOperation !== 'LOCAL',
          createdById: userId,
        },
        select: { id: true },
      });
      created += 1;
    }
    const { count } = await prisma.trip.updateMany({ where: { id: { in: g.tripIds }, routeId: null }, data: { routeId: route.id } });
    linked += count;
  }
  return { created, linked };
}
