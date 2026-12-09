import prisma from '../../config/prisma.js';

const R = 6371000; // earth radius, metres
const rad = (d) => (d * Math.PI) / 180;

// Great-circle distance between two lat/lng points, in metres.
export function haversine(lat1, lng1, lat2, lng2) {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function pointInCircle(lat, lng, centerLat, centerLng, radiusM) {
  return haversine(lat, lng, centerLat, centerLng) <= radiusM;
}

// Ray-casting point-in-polygon. polygon = [[lat,lng], ...].
export function pointInPolygon(lat, lng, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersect = (xi > lng) !== (xj > lng) && lat < ((yj - yi) * (lng - xi)) / (xj - xi) + yi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isInside(lat, lng, fence) {
  if (fence.type === 'POLYGON') return pointInPolygon(lat, lng, fence.polygon || []);
  if (fence.centerLat == null || fence.centerLng == null || !fence.radiusM) return false;
  return pointInCircle(lat, lng, Number(fence.centerLat), Number(fence.centerLng), fence.radiusM);
}

// Compare a new ping against the previous inside-set to derive ENTER/EXIT events.
// prevInsideIds: Set of geofence ids the entity was inside at the last ping.
export function deriveEvents({ lat, lng }, fences, prevInsideIds = new Set()) {
  const nowInside = new Set();
  const events = [];
  for (const f of fences) {
    const inside = isInside(lat, lng, f);
    if (inside) nowInside.add(f.id);
    const was = prevInsideIds.has(f.id);
    if (inside && !was && f.alertOnEnter) events.push({ geofenceId: f.id, type: 'ENTER' });
    if (!inside && was && f.alertOnExit) events.push({ geofenceId: f.id, type: 'EXIT' });
  }
  return { nowInside, events };
}

// Ingest a location ping, persist it, evaluate active geofences, and record events.
export async function ingestPing({ companyId, vehicleId, tripId, driverId, lat, lng }, actor) {
  const fences = await prisma.geofence.findMany({ where: { companyId, isActive: true } });

  return prisma.$transaction(async (tx) => {
    // Lock the truck (or the trip when there is no truck): two pings at once are
    // evaluated one after the other, so one crossing records one ENTER / EXIT.
    if (vehicleId) await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicleId} FOR UPDATE`;
    else if (tripId) await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${tripId} FOR UPDATE`;
    await tx.locationPing.create({ data: { companyId, vehicleId, tripId, driverId, gpsLat: lat, gpsLng: lng } });

    // Reconstruct prior inside-set from the most recent events for this vehicle/trip.
    const key = vehicleId || tripId;
    const prev = new Set();
    if (key) {
      const recent = await tx.geofenceEvent.findMany({ where: { companyId, OR: [{ vehicleId }, { tripId }] }, orderBy: { occurredAt: 'desc' }, take: 50 });
      const seen = new Set();
      for (const e of recent) { if (seen.has(e.geofenceId)) continue; seen.add(e.geofenceId); if (e.type === 'ENTER') prev.add(e.geofenceId); }
    }
    const { events } = deriveEvents({ lat, lng }, fences, prev);
    for (const ev of events) {
      // eslint-disable-next-line no-await-in-loop
      await tx.geofenceEvent.create({ data: { companyId, geofenceId: ev.geofenceId, vehicleId, tripId, driverId, type: ev.type, gpsLat: lat, gpsLng: lng } });
    }
    return { events };
  });
}

export default { haversine, pointInCircle, pointInPolygon, isInside, deriveEvents, ingestPing };
