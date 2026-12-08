/*
 * Actual trip distance from GPS: the tracker / driver-app pings FleetOps
 * already stores (LocationPing). Distances are summed point to point,
 * leaving out impossible jumps (GPS glitches), and stored per trip so
 * reports read one number. Used when there is no odometer reading.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { round2 } from './money.js';

const R = 6371; // km
const rad = (d) => (Number(d) * Math.PI) / 180;

export function haversineKm(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Sum a track. A segment implying more than maxKph (or a single jump over
 * maxJumpKm with no time to explain it) is skipped as a glitch.
 */
export function trackDistance(points, { maxKph = 130, maxJumpKm = 80 } = {}) {
  const pts = points
    .map((p) => ({ lat: Number(p.lat ?? p.gpsLat), lng: Number(p.lng ?? p.gpsLng), at: new Date(p.at ?? p.createdAt) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0))
    .sort((a, b) => a.at - b.at);
  let km = 0;
  let skipped = 0;
  let prev = null;
  for (const p of pts) {
    if (prev) {
      const d = haversineKm(prev, p);
      const hours = (p.at - prev.at) / 36e5;
      const speed = hours > 0 ? d / hours : Infinity;
      if (d > 0.01 && (speed > maxKph || (d > maxJumpKm && hours < 1))) { skipped += 1; continue; }
      km += d;
    }
    prev = p;
  }
  return { km: round2(km), points: pts.length, skipped, firstAt: pts[0]?.at || null, lastAt: pts.at(-1)?.at || null };
}

const MIN_POINTS = 10;

/** Compute and store GPS distance for one trip (null when too few pings). */
export async function computeTripGps(trip) {
  const end = trip.offloadedAt || trip.actualArrival || trip.closedAt || null;
  const start = trip.actualDeparture || trip.inTransitAt || trip.loadedAt || null;
  const where = { OR: [{ tripId: trip.id }, ...(trip.vehicleId && start && end ? [{ tripId: null, vehicleId: trip.vehicleId, createdAt: { gte: start, lte: end } }] : [])] };
  const pings = await prisma.locationPing.findMany({ where, select: { gpsLat: true, gpsLng: true, createdAt: true }, orderBy: { createdAt: 'asc' }, take: 20000 });
  if (pings.length < MIN_POINTS) return null;
  const r = trackDistance(pings);
  if (!(r.km > 0)) return null;
  return prisma.tripGpsDistance.upsert({
    where: { tripId: trip.id },
    update: { km: r.km, points: r.points, skipped: r.skipped, firstAt: r.firstAt, lastAt: r.lastAt, computedAt: new Date() },
    create: { companyId: trip.companyId, tripId: trip.id, km: r.km, points: r.points, skipped: r.skipped, firstAt: r.firstAt, lastAt: r.lastAt },
  });
}

/** Background sweep: delivered trips of the last 60 days without a GPS distance. */
export async function computeMissingGps(limit = 100) {
  const trips = await prisma.trip.findMany({
    where: { deletedAt: null, status: { in: ['OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'COMPLETED', 'CLOSED'] }, updatedAt: { gte: new Date(Date.now() - 60 * 864e5) } },
    select: { id: true, companyId: true, vehicleId: true, actualDeparture: true, inTransitAt: true, loadedAt: true, offloadedAt: true, actualArrival: true, closedAt: true },
    orderBy: { updatedAt: 'desc' },
    take: 1000,
  });
  const done = new Set((await prisma.tripGpsDistance.findMany({ where: { tripId: { in: trips.map((t) => t.id) } }, select: { tripId: true } }).catch(() => [])).map((d) => d.tripId));
  let n = 0;
  for (const t of trips) {
    if (done.has(t.id) || n >= limit) continue;
    try { if (await computeTripGps(t)) n += 1; } catch (err) { logger.warn({ err: err.message, tripId: t.id }, 'GPS distance failed'); }
  }
  return n;
}

/** tripId → GPS km for a set of trips. */
export async function gpsKmByTrip(tripIds) {
  if (!tripIds.length) return new Map();
  const rows = await prisma.tripGpsDistance.findMany({ where: { tripId: { in: tripIds } }, select: { tripId: true, km: true } }).catch(() => []);
  return new Map(rows.map((r) => [r.tripId, Number(r.km)]));
}
