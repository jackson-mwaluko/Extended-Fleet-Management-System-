/*
 * Rules a self-service clock in / clock out must pass before it counts:
 *   • a live selfie (a real JPEG / PNG / WebP photo, not an empty file), and
 *   • a liveness check passed on the device (the person turned their head left
 *     and right, so a printed photo or a picture on a screen does not pass), and
 *   • a place: a GPS position, precise enough, inside one of the attendance
 *     locations HR has set up (centre + radius), OR a connection from one of the
 *     office networks HR registered for a location (for computers, which have
 *     no GPS and only know their position to tens of kilometres).
 * A punch that fails is refused and never recorded as attendance.
 *
 * The liveness check runs on the person's device; the server only checks that
 * it was done and keeps what it reported with the punch for HR to review.
 */
import prisma from '../../config/prisma.js';

export const GUARDED_PUNCHES = ['CLOCK_IN', 'CLOCK_OUT'];
export const SELFIE_MAX = 5 * 1024 * 1024;
export const SELFIE_MIN = 4 * 1024; // smaller than this is not a usable photo of a face
export const MAX_ACCURACY_M = 150;
export const NETWORKS_KEY = 'attendance.locationNetworks';
const MAX_NETWORKS = 10;

export class ClockRefused extends Error {
  constructor(message, code, details = {}) { super(message); this.code = code; this.details = details; }
}

/** Metres between two GPS points (haversine). */
export function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1); const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

const far = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

/** The image type from its first bytes, or null when it is not a photo. */
export function photoType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export function checkSelfie(file) {
  if (!file?.buffer?.length) throw new ClockRefused('Take a selfie to clock in or out. Attendance is not recorded without your face.', 'SELFIE_MISSING');
  if (file.buffer.length > SELFIE_MAX) throw new ClockRefused('The selfie is too large. Take it again.', 'SELFIE_INVALID');
  const type = photoType(file.buffer);
  if (!type || file.buffer.length < SELFIE_MIN) throw new ClockRefused('The selfie could not be read as a photo. Take it again.', 'SELFIE_INVALID');
  return type;
}

/** The nearest active location with coordinates, and whether the point is inside it. */
export function nearestLocation(locations, lat, lng) {
  let best = null;
  for (const l of locations) {
    if (l.gpsLat == null || l.gpsLng == null) continue;
    const d = distanceMeters(lat, lng, Number(l.gpsLat), Number(l.gpsLng));
    const inside = d <= Number(l.radiusMeters || 0);
    // Prefer a location the point is inside; otherwise the closest.
    if (!best || (inside && !best.inside) || (inside === best.inside && d < best.distance)) best = { location: l, distance: d, inside };
  }
  return best;
}

/* ── Office networks ──────────────────────────────────────────────────── */

/** An address as Express gives it, without the IPv6 wrapper around IPv4. */
export function normalizeIp(ip) {
  const s = String(ip || '').trim().toLowerCase();
  return s.startsWith('::ffff:') && s.includes('.') ? s.slice(7) : s;
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6 = /^[0-9a-f:]+$/i;
const ipv4Number = (ip) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);

/** A network HR typed: one IPv4 / IPv6 address, or an IPv4 range like 41.59.10.0/24. Throws a plain message when not. */
export function parseNetwork(entry) {
  const s = normalizeIp(entry);
  const [addr, bits, extra] = s.split('/');
  if (extra !== undefined) throw new Error(`"${entry}" is not a network address.`);
  if (isPrivateIp(addr)) {
    throw new Error(`"${entry}" is a private address inside a local network, which the server never sees. Use the public address shown by "Add this network".`);
  }
  if (IPV4.test(addr)) {
    if (bits === undefined) return addr;
    const n = Number(bits);
    if (!/^\d+$/.test(bits) || n < 16 || n > 32) throw new Error(`"${entry}": a range must end in /16 to /32.`);
    return `${addr}/${n}`;
  }
  if (bits === undefined && addr.includes(':') && IPV6.test(addr)) return addr;
  throw new Error(`"${entry}" is not a network address. Use the address shown by "Add this network".`);
}

/** Is this address inside this network (an exact address or an IPv4 range)? */
export function ipInNetwork(ip, network) {
  const a = normalizeIp(ip);
  const [net, bits] = String(network).split('/');
  if (bits === undefined) return a === net;
  if (!IPV4.test(a) || !IPV4.test(net)) return false;
  const n = Number(bits);
  const mask = n === 0 ? 0 : (0xffffffff << (32 - n)) >>> 0;
  return ((ipv4Number(a) & mask) >>> 0) === ((ipv4Number(net) & mask) >>> 0);
}

/** Every location's office networks: { [locationId]: ['41.59.10.20', ...] }. */
export async function locationNetworks() {
  try {
    const row = await prisma.setting.findUnique({ where: { key: NETWORKS_KEY } });
    const map = row?.value ? JSON.parse(row.value) : {};
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  } catch {
    return {};
  }
}

const PRIVATE_NETWORKS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '100.64.0.0/10', '169.254.0.0/16'];
const isPrivateIp = (ip) => {
  const a = normalizeIp(ip);
  if (IPV4.test(a)) return PRIVATE_NETWORKS.some((n) => ipInNetwork(a, n));
  return a === '::1' || /^(fc|fd|fe80)/.test(a);
};
const validIp = (ip) => { const a = normalizeIp(ip); return IPV4.test(a) || (a.includes(':') && IPV6.test(a)) ? a : null; };

/**
 * The visitor's public internet address. The host puts proxies in front of the
 * app (Cloudflare, then its own load balancers on 10.x addresses), so req.ip is
 * often a proxy: take Cloudflare's client header, else the nearest public
 * address in X-Forwarded-For, else req.ip.
 */
export function clientIp(req) {
  const cf = validIp(req.get?.('cf-connecting-ip'));
  if (cf) return cf;
  const chain = String(req.headers?.['x-forwarded-for'] || '').split(',').map(validIp).filter(Boolean);
  for (let i = chain.length - 1; i >= 0; i -= 1) if (!isPrivateIp(chain[i])) return chain[i];
  return normalizeIp(req.ip);
}

/** Check and save one location's networks (an empty list removes them). Returns the saved list. */
export async function saveLocationNetworks(locationId, list) {
  const clean = [...new Set((Array.isArray(list) ? list : []).map((x) => String(x || '').trim()).filter(Boolean).map(parseNetwork))];
  if (clean.length > MAX_NETWORKS) throw new Error(`A location can have at most ${MAX_NETWORKS} networks.`);
  const map = await locationNetworks();
  if (clean.length) map[locationId] = clean; else delete map[locationId];
  const value = JSON.stringify(map);
  await prisma.setting.upsert({ where: { key: NETWORKS_KEY }, update: { value }, create: { key: NETWORKS_KEY, value } });
  return clean;
}

/** The location whose office network this address belongs to, or null. */
export function networkLocation(locations, networks, ip) {
  if (!ip) return null;
  return locations.find((l) => (networks[l.id] || []).some((n) => ipInNetwork(ip, n))) || null;
}

/* ── Liveness ─────────────────────────────────────────────────────────── */

export const LIVENESS_STEPS = ['LEFT', 'RIGHT'];

/** The device's liveness report, checked: it must say it passed, with a head turn each way. */
export function checkLiveness(raw) {
  let data = raw;
  if (typeof raw === 'string') { try { data = JSON.parse(raw); } catch { data = null; } }
  const steps = Array.isArray(data?.steps) ? data.steps.map(String) : [];
  if (!data || data.passed !== true || !LIVENESS_STEPS.every((st) => steps.includes(st))) {
    throw new ClockRefused('The live check was not completed. Turn your head left and right when asked, so the camera knows it is really you and not a photo.', 'LIVENESS_MISSING');
  }
  return {
    passed: true, steps: steps.slice(0, 6), method: String(data.method || 'HEAD_TURN').slice(0, 30),
    ms: Number.isFinite(Number(data.ms)) ? Math.round(Number(data.ms)) : null,
  };
}

export async function companyLocations(companyId) {
  return prisma.attendanceLocation.findMany({
    where: { isActive: true, OR: [{ companyId }, { companyId: null }] },
    select: { id: true, name: true, code: true, gpsLat: true, gpsLng: true, radiusMeters: true },
  });
}

/**
 * Throws ClockRefused unless the person is at an approved location: on one of
 * its office networks, or with a precise GPS position inside it.
 */
export async function checkLocation(companyId, { gpsLat, gpsLng, gpsAccuracy }, { ip } = {}) {
  const lat = Number(gpsLat); const lng = Number(gpsLng);
  const gpsOk = !(gpsLat == null || gpsLng == null || gpsLat === '' || gpsLng === '' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180);
  const accuracy = gpsAccuracy == null || gpsAccuracy === '' ? null : Number(gpsAccuracy);
  const locations = await companyLocations(companyId);
  if (!locations.length) throw new ClockRefused('HR has not set up an attendance location yet, so attendance cannot be recorded. Contact HR.', 'NO_LOCATIONS');

  // On the office network: the place is known whatever the GPS says.
  const onNetwork = networkLocation(locations, await locationNetworks(), normalizeIp(ip));
  if (onNetwork) {
    return { location: onNetwork, distance: null, lat: gpsOk ? lat : null, lng: gpsOk ? lng : null, accuracy, method: 'NETWORK' };
  }

  if (gpsLat == null || gpsLng == null || gpsLat === '' || gpsLng === '' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new ClockRefused('Turn on location. Attendance is only recorded from an approved location.', 'LOCATION_MISSING');
  }
  if (accuracy != null && Number.isFinite(accuracy) && accuracy > MAX_ACCURACY_M) {
    throw new ClockRefused(
      accuracy > 2000
        ? `This device only knows your location roughly (±${far(accuracy)}). Computers have no GPS: use the mobile app, or ask HR to add this office's network to the attendance location.`
        : `Your location is not precise enough (±${Math.round(accuracy)} m). Turn on precise location or move to an open area and try again.`,
      'LOCATION_IMPRECISE', { accuracy },
    );
  }
  const best = nearestLocation(locations, lat, lng);
  if (!best) throw new ClockRefused('HR has not set up an attendance location yet, so attendance cannot be recorded. Contact HR.', 'NO_LOCATIONS');
  if (!best.inside) {
    throw new ClockRefused(
      `You are ${far(best.distance)} from ${best.location.name}. Clock in and out only from an approved location (within ${best.location.radiusMeters} m).`,
      'OUTSIDE_LOCATION', { distance: Math.round(best.distance), locationId: best.location.id, locationName: best.location.name },
    );
  }
  return { location: best.location, distance: Math.round(best.distance), lat, lng, accuracy, method: 'GPS' };
}
