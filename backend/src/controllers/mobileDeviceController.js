/*
 * Mobile app installs.
 *
 *   POST /api/mobile/devices/checkin  the app, on sign-in and whenever it is opened
 *   GET  /api/mobile/devices          the register: every phone with the app
 *
 * The app sends its install id (made the first time it runs), the phone's
 * make, model and OS, and the app version. The first check-in of an install
 * is logged as APP_FIRST_SEEN; later opens as APP_OPEN, at most one per
 * OPEN_GAP_MS for the same phone and person so the log is not flooded.
 */
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { resolveUserPermissions, permHas } from '../services/access/permissions.service.js';

export const OPEN_GAP_MS = 30 * 60 * 1000;
const INSTALL_ID = /^[A-Za-z0-9-]{8,64}$/;

const text = (v, max = 64) => {
  if (v == null) return null;
  const s = String(v).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return s ? s.slice(0, max) : null;
};

/** "Samsung SM-A515F · Android 14 · app 0.1.2" — the line the activity log shows. */
export function deviceLabel(d) {
  const make = d.manufacturer && d.model && !d.model.toLowerCase().startsWith(d.manufacturer.toLowerCase())
    ? `${d.manufacturer} ${d.model}` : (d.model || d.manufacturer || 'Unknown phone');
  return [make, d.osVersion, d.appVersion ? `app ${d.appVersion}` : null].filter(Boolean).join(' · ');
}

/** The fields to save from a check-in body (header values fill gaps). Exported for the tests. */
export function checkinFields(body = {}, client = {}) {
  const platform = text(body.platform || client.platform, 32);
  return {
    platform: platform ? platform.toLowerCase() : null,
    osVersion: text(body.osVersion || client.osVersion),
    manufacturer: text(body.manufacturer, 64),
    model: text(body.model || client.model, 96),
    appVersion: text(body.appVersion || client.appVersion, 32),
    appBuild: text(body.appBuild, 16),
    pushEnabled: body.pushEnabled === true,
  };
}

/**
 * The location columns to update from the request's X-Geo headers: a fix
 * replaces the last one; without one only the reason is noted, and the last
 * known place is kept. Exported for the tests.
 */
export function locationFields(client = {}) {
  const loc = client?.location;
  if (loc) {
    return {
      lastLatitude: loc.lat, lastLongitude: loc.lng, lastLocationAccuracy: loc.accuracy ?? null,
      lastLocationAt: new Date(loc.at), locationStatus: null,
    };
  }
  return client?.locationStatus ? { locationStatus: client.locationStatus } : {};
}

/** Whether this check-in counts as a new open of the app. */
export function isNewOpen(existing, userId, now = new Date(), event = 'open') {
  if (!existing) return true;
  if (event === 'login') return true;
  if (existing.userId !== userId) return true;
  return !existing.lastOpenedAt || now - new Date(existing.lastOpenedAt) >= OPEN_GAP_MS;
}

// POST /api/mobile/devices/checkin
export const checkin = asyncHandler(async (req, res) => {
  const installId = text(req.body?.installId || req.client?.deviceId, 64);
  if (!installId || !INSTALL_ID.test(installId)) throw ApiError.badRequest('An install id is required');
  const event = req.body?.event === 'login' ? 'login' : 'open';
  const fields = checkinFields(req.body, req.client);
  const userId = req.user.id;
  const now = new Date();
  const seen = { ...fields, ...locationFields(req.client), userId, lastIp: req.ip || null, lastSeenAt: now };

  let existing = await prisma.mobileDevice.findUnique({ where: { installId } });
  let device;
  let created = false;
  if (!existing) {
    try {
      device = await prisma.mobileDevice.create({ data: { installId, ...seen, firstSeenAt: now, lastOpenedAt: now, opens: 1 } });
      created = true;
    } catch (e) {
      if (e?.code !== 'P2002') throw e;
      // Two check-ins raced (sign-in and app open together): the other one made it.
      existing = await prisma.mobileDevice.findUnique({ where: { installId } });
    }
  }
  const opened = created || isNewOpen(existing, userId, now, event);
  if (!created) {
    device = await prisma.mobileDevice.update({
      where: { installId },
      data: { ...seen, ...(opened ? { lastOpenedAt: now, opens: { increment: 1 } } : {}) },
    });
  }

  const metadata = {
    name: deviceLabel(device),
    ...(existing?.userId && existing.userId !== userId ? { previousUserId: existing.userId } : {}),
  };
  // The sign-in itself is already logged as LOGIN (with the phone attached).
  if (created) void logActivity({ userId, action: 'APP_FIRST_SEEN', entity: 'MobileDevice', entityId: device.id, metadata });
  else if (opened && event !== 'login') void logActivity({ userId, action: 'APP_OPEN', entity: 'MobileDevice', entityId: device.id, metadata });

  res.json({ success: true, data: { id: device.id, firstSeenAt: device.firstSeenAt } });
});

/** Runs middleware in order; calls done(err) at the first refusal. */
function runChain(chain, req, res, done) {
  const step = (i) => (i >= chain.length ? done() : Promise.resolve(chain[i](req, res, (err) => (err ? done(err) : step(i + 1)))).catch(done));
  step(0);
}

/**
 * Who may open the register: ICT staff holding ict.device.view (the ICT Admin
 * holds every ict.* permission) with the ICT module on, or else whoever passes
 * the activity log's audit checks. Middleware chains are passed in so the
 * routes keep their usual guards.
 */
export function registerAccess({ ict = [], audit = [] }, resolve = resolveUserPermissions) {
  return async (req, res, next) => {
    try {
      const perms = await resolve(req.user.id, req.actingCompanyId);
      if (permHas(perms, 'ict.device.view')) {
        return runChain(ict, req, res, (err) => (err ? runChain(audit, req, res, (auditErr) => next(auditErr ? err : undefined)) : next()));
      }
      return runChain(audit, req, res, next);
    } catch (e) {
      return next(e);
    }
  };
}

const DAY = 24 * 60 * 60 * 1000;

/** Totals for the register's cards. Exported for the tests. */
export function summarize(devices, now = Date.now()) {
  const since = (ms) => devices.filter((d) => now - new Date(d.lastSeenAt).getTime() <= ms).length;
  const count = (key) => devices.reduce((acc, d) => {
    const k = d[key] || 'unknown';
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});
  return {
    total: devices.length,
    active24h: since(DAY),
    active7d: since(7 * DAY),
    active30d: since(30 * DAY),
    newLast7d: devices.filter((d) => now - new Date(d.firstSeenAt).getTime() <= 7 * DAY).length,
    users: new Set(devices.map((d) => d.userId).filter(Boolean)).size,
    byPlatform: count('platform'),
    byAppVersion: count('appVersion'),
  };
}

// GET /api/mobile/devices?search=&platform=
export const listDevices = asyncHandler(async (req, res) => {
  const search = text(req.query.search, 80);
  const platform = text(req.query.platform, 32);
  const devices = await prisma.mobileDevice.findMany({
    orderBy: { lastSeenAt: 'desc' },
    take: 2000,
    include: { user: { select: { id: true, firstName: true, lastName: true, email: true, username: true, role: true } } },
  });
  const q = search?.toLowerCase();
  const rows = devices.filter((d) => {
    if (platform && (d.platform || 'unknown') !== platform.toLowerCase()) return false;
    if (!q) return true;
    const u = d.user;
    return [d.model, d.manufacturer, d.osVersion, d.appVersion, d.installId, u?.firstName, u?.lastName, u?.email, u?.username]
      .some((v) => v && String(v).toLowerCase().includes(q));
  });
  res.json({ success: true, data: rows.map((d) => ({ ...d, label: deviceLabel(d) })), summary: summarize(devices) });
});

export default { checkin, listDevices };
