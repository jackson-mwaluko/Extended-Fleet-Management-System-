/*
 * Which app a request came from, kept for the rest of the request.
 *
 * The mobile app sends X-Client: mobile with its install id, phone model, OS
 * and app version on every call. Anything else is the web app. The details
 * sit in AsyncLocalStorage so logActivity can stamp every audit row with them
 * without each controller passing req along.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();

const clean = (v, max = 64) => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return s ? s.slice(0, max) : null;
};

// A fix older than this is not "where they were" when acting.
const MAX_FIX_AGE_S = 60 * 60;
const GEO_STATUSES = new Set(['denied', 'off', 'unavailable', 'pending', 'unsupported']);

/**
 * X-Geo: "lat,lng,accuracyMetres,ageSeconds" — the app's latest fix, sent by
 * both apps. The age (not a timestamp) keeps a wrong phone clock out of it.
 * Without a fix, X-Geo-Status says why. Exported for the tests.
 */
export function locationFromHeaders(headers = {}, now = Date.now()) {
  const raw = typeof headers['x-geo'] === 'string' ? headers['x-geo'] : '';
  const [lat, lng, acc, age] = raw.split(',').map((v) => Number.parseFloat(v));
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
    const ageS = Number.isFinite(age) && age >= 0 ? age : 0;
    if (ageS <= MAX_FIX_AGE_S) {
      return {
        location: {
          lat: Math.round(lat * 1e6) / 1e6,
          lng: Math.round(lng * 1e6) / 1e6,
          ...(Number.isFinite(acc) && acc >= 0 ? { accuracy: Math.round(acc) } : {}),
          at: new Date(now - ageS * 1000).toISOString(),
        },
      };
    }
    return { locationStatus: 'stale' };
  }
  const status = String(headers['x-geo-status'] || '').toLowerCase();
  return GEO_STATUSES.has(status) ? { locationStatus: status } : {};
}

/**
 * Browser, its version, operating system and kind of device from a browser's
 * User-Agent — enough for an audit trail, no library needed. Exported for the tests.
 */
export function parseUserAgent(ua) {
  if (typeof ua !== 'string' || !ua) return {};
  const v = (re) => { const m = ua.match(re); return m ? m[1] : null; };
  const major = (x) => (x ? x.split('.')[0] : null);
  let browser = null;
  let version = null;
  if ((version = v(/Edg(?:e|A|iOS)?\/([\d.]+)/))) browser = 'Edge';
  else if ((version = v(/(?:OPR|Opera)\/([\d.]+)/))) browser = 'Opera';
  else if ((version = v(/SamsungBrowser\/([\d.]+)/))) browser = 'Samsung Internet';
  else if ((version = v(/(?:Firefox|FxiOS)\/([\d.]+)/))) browser = 'Firefox';
  else if ((version = v(/(?:Chrome|CriOS)\/([\d.]+)/))) browser = 'Chrome';
  else if (/Safari\//.test(ua) && (version = v(/Version\/([\d.]+)/))) browser = 'Safari';

  let os = null;
  if (/Windows NT 10/.test(ua)) os = 'Windows 10/11';
  else if ((os = v(/Windows NT ([\d.]+)/))) os = `Windows NT ${os}`;
  else if (/(iPhone|iPad|iPod)/.test(ua)) os = `iOS ${(v(/OS (\d+[_\d]*)/) || '').replace(/_/g, '.')}`.trim();
  else if (/Android/.test(ua)) os = `Android ${v(/Android ([\d.]+)/) || ''}`.trim();
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Mac OS X/.test(ua)) os = `macOS ${(v(/Mac OS X (\d+[_.\d]*)/) || '').replace(/_/g, '.')}`.trim();
  else if (/Linux/.test(ua)) os = 'Linux';

  const deviceType = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'tablet'
    : /Mobi|iPhone|iPod/.test(ua) ? 'phone' : 'computer';
  return {
    ...(browser ? { browser: `${browser}${version ? ` ${major(version)}` : ''}` } : {}),
    ...(os ? { os } : {}),
    deviceType,
  };
}

/** The client details in a request's headers. Exported for the tests. */
export function clientFromHeaders(headers = {}, ip = null, now = Date.now()) {
  const geo = locationFromHeaders(headers, now);
  const mobile = String(headers['x-client'] || '').toLowerCase() === 'mobile';
  if (!mobile) {
    const ua = clean(headers['user-agent'], 300);
    return { channel: 'web', ip, ...geo, ...parseUserAgent(ua), ...(ua ? { userAgent: ua } : {}) };
  }
  return {
    channel: 'mobile',
    ip,
    ...geo,
    deviceId: clean(headers['x-device-id']),
    platform: clean(headers['x-device-platform'], 32),
    model: clean(headers['x-device-model'], 96),
    osVersion: clean(headers['x-os-version'], 64),
    appVersion: clean(headers['x-app-version'], 32),
  };
}

export function clientContext(req, _res, next) {
  req.client = clientFromHeaders(req.headers, req.ip);
  store.run(req.client, next);
}

/** The current request's client, or null outside a request (jobs, scripts). */
export function currentClient() {
  return store.getStore() || null;
}

export default clientContext;
