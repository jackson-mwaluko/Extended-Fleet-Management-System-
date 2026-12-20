import { describe, it, expect } from 'vitest';
import { clientFromHeaders, locationFromHeaders, parseUserAgent } from '../src/middleware/clientContext.js';
import { withClient } from '../src/utils/activity.js';
import { checkinFields, deviceLabel, isNewOpen, summarize, OPEN_GAP_MS, registerAccess, locationFields } from '../src/controllers/mobileDeviceController.js';
import { PERMISSIONS } from '../src/config/accessModel.js';

describe('client context', () => {
  it('treats a request without X-Client: mobile as the web app', () => {
    expect(clientFromHeaders({}, '1.2.3.4')).toEqual({ channel: 'web', ip: '1.2.3.4' });
    const web = clientFromHeaders({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
    expect(web).toMatchObject({ channel: 'web', browser: 'Chrome 131', os: 'Windows 10/11', deviceType: 'computer' });
  });

  it('reads the phone from the mobile headers and strips control characters', () => {
    const c = clientFromHeaders({
      'x-client': 'Mobile', 'x-device-id': 'abc-12345678', 'x-device-platform': 'android',
      'x-device-model': 'SM-A515F\n', 'x-os-version': 'Android 14', 'x-app-version': '0.1.3',
    });
    expect(c).toMatchObject({ channel: 'mobile', deviceId: 'abc-12345678', platform: 'android', model: 'SM-A515F', osVersion: 'Android 14', appVersion: '0.1.3' });
  });
});

describe('activity metadata', () => {
  const mobile = { channel: 'mobile', ip: '1.1.1.1', deviceId: 'abc-12345678', model: 'Pixel 8', osVersion: null };

  it('adds the client to object metadata, leaving out the ip and empty values', () => {
    expect(withClient({ name: 'x' }, mobile)).toEqual({ name: 'x', client: { channel: 'mobile', deviceId: 'abc-12345678', model: 'Pixel 8' } });
  });

  it('creates metadata when there was none', () => {
    expect(withClient(undefined, { channel: 'web', ip: '1.1.1.1' })).toEqual({ client: { channel: 'web' } });
  });

  it('leaves arrays, other values and work outside a request alone', () => {
    expect(withClient([1, 2], mobile)).toEqual([1, 2]);
    expect(withClient('note', mobile)).toBe('note');
    expect(withClient({ a: 1 }, null)).toEqual({ a: 1 });
  });
});

describe('mobile device register', () => {
  it('labels a phone without repeating the make', () => {
    expect(deviceLabel({ manufacturer: 'samsung', model: 'SM-A515F', osVersion: 'Android 14', appVersion: '0.1.3' })).toBe('samsung SM-A515F · Android 14 · app 0.1.3');
    expect(deviceLabel({ manufacturer: 'Google', model: 'Google Pixel 8' })).toBe('Google Pixel 8');
    expect(deviceLabel({})).toBe('Unknown phone');
  });

  it('takes the body first and the headers for anything missing', () => {
    const f = checkinFields({ model: 'Pixel 8', platform: 'Android', pushEnabled: true }, { appVersion: '0.1.3', osVersion: 'Android 15' });
    expect(f).toMatchObject({ model: 'Pixel 8', platform: 'android', appVersion: '0.1.3', osVersion: 'Android 15', pushEnabled: true });
  });

  it('counts an open once per gap, and always on sign-in or a new person', () => {
    const now = new Date('2026-12-20T10:00:00Z');
    const recent = { userId: 'u1', lastOpenedAt: new Date(now - 5 * 60 * 1000) };
    expect(isNewOpen(null, 'u1', now)).toBe(true);
    expect(isNewOpen(recent, 'u1', now)).toBe(false);
    expect(isNewOpen(recent, 'u1', now, 'login')).toBe(true);
    expect(isNewOpen(recent, 'u2', now)).toBe(true);
    expect(isNewOpen({ userId: 'u1', lastOpenedAt: new Date(now - OPEN_GAP_MS) }, 'u1', now)).toBe(true);
  });

  it('summarises installs, activity and versions', () => {
    const now = new Date('2026-12-20T10:00:00Z').getTime();
    const day = 24 * 60 * 60 * 1000;
    const s = summarize([
      { userId: 'a', platform: 'android', appVersion: '0.1.3', lastSeenAt: new Date(now - 1000), firstSeenAt: new Date(now - 2 * day) },
      { userId: 'a', platform: 'android', appVersion: '0.1.2', lastSeenAt: new Date(now - 3 * day), firstSeenAt: new Date(now - 40 * day) },
      { userId: null, platform: 'ios', appVersion: '0.1.3', lastSeenAt: new Date(now - 60 * day), firstSeenAt: new Date(now - 90 * day) },
    ], now);
    expect(s).toEqual({
      total: 3, active24h: 1, active7d: 2, active30d: 2, newLast7d: 1, users: 1,
      byPlatform: { android: 2, ios: 1 }, byAppVersion: { '0.1.3': 2, '0.1.2': 1 },
    });
  });
});

describe('who may open the device register', () => {
  const allow = (_req, _res, next) => next();
  const refuse = (msg) => (_req, _res, next) => next(new Error(msg));
  const run = (perms, chains) => new Promise((resolve) => {
    registerAccess(chains, async () => new Set(perms))({ user: { id: 'u1' } }, {}, (err) => resolve(err?.message || 'ok'));
  });

  it('is an ICT permission, so the ICT Admin holds it as module manager', () => {
    expect(PERMISSIONS.some((p) => p.code === 'ict.device.view')).toBe(true);
  });

  it('lets ICT staff with ict.device.view in when the ICT module is on', async () => {
    expect(await run(['ict.device.view'], { ict: [allow], audit: [refuse('audit refused')] })).toBe('ok');
  });

  it('falls back to the audit checks when ICT is off, keeping the ICT reason if both refuse', async () => {
    expect(await run(['ict.device.view'], { ict: [refuse('ict off')], audit: [allow] })).toBe('ok');
    expect(await run(['ict.device.view'], { ict: [refuse('ict off')], audit: [refuse('audit refused')] })).toBe('ict off');
  });

  it('sends everyone else through the activity log audit checks', async () => {
    expect(await run(['system.audit.view'], { ict: [allow], audit: [allow] })).toBe('ok');
    expect(await run(['ict.ticket.view'], { ict: [allow], audit: [refuse('audit refused')] })).toBe('audit refused');
  });
});

describe('location', () => {
  const now = new Date('2026-12-20T10:00:00Z').getTime();

  it('reads a fix and dates it from its age, not the phone clock', () => {
    expect(locationFromHeaders({ 'x-geo': '-6.7924,39.2083,25,120' }, now)).toEqual({
      location: { lat: -6.7924, lng: 39.2083, accuracy: 25, at: '2026-12-20T09:58:00.000Z' },
    });
  });

  it('notes why there is no fix, and refuses bad or old ones', () => {
    expect(locationFromHeaders({ 'x-geo-status': 'denied' }, now)).toEqual({ locationStatus: 'denied' });
    expect(locationFromHeaders({ 'x-geo-status': 'hacked' }, now)).toEqual({});
    expect(locationFromHeaders({ 'x-geo': '95,10,5,0' }, now)).toEqual({});
    expect(locationFromHeaders({ 'x-geo': '0,0,5,0' }, now)).toEqual({});
    expect(locationFromHeaders({ 'x-geo': '-6.79,39.2,5,7200' }, now)).toEqual({ locationStatus: 'stale' });
  });

  it('comes with both web and mobile requests', () => {
    expect(clientFromHeaders({ 'x-geo': '-6.8,39.2,30,0' }, null, now).location).toMatchObject({ lat: -6.8, lng: 39.2 });
    expect(clientFromHeaders({ 'x-client': 'mobile', 'x-geo-status': 'off' }, null, now).locationStatus).toBe('off');
  });

  it('lands in the activity record', () => {
    const client = clientFromHeaders({ 'x-client': 'mobile', 'x-geo': '-6.8,39.2,30,0' }, '1.1.1.1', now);
    expect(withClient({}, client).client.location).toEqual({ lat: -6.8, lng: 39.2, accuracy: 30, at: '2026-12-20T10:00:00.000Z' });
  });

  it('updates the phone\'s last place, or only the reason when there is no fix', () => {
    expect(locationFields({ location: { lat: -6.8, lng: 39.2, accuracy: 30, at: '2026-12-20T10:00:00.000Z' } })).toEqual({
      lastLatitude: -6.8, lastLongitude: 39.2, lastLocationAccuracy: 30, lastLocationAt: new Date('2026-12-20T10:00:00.000Z'), locationStatus: null,
    });
    expect(locationFields({ locationStatus: 'denied' })).toEqual({ locationStatus: 'denied' });
    expect(locationFields({})).toEqual({});
  });
});

describe('browser details', () => {
  const cases = [
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70', { browser: 'Edge 131', os: 'Windows 10/11', deviceType: 'computer' }],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', { browser: 'Safari 17', os: 'iOS 17.5', deviceType: 'phone' }],
    ['Mozilla/5.0 (Linux; Android 14; SM-A515F) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36', { browser: 'Samsung Internet 25', os: 'Android 14', deviceType: 'phone' }],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0', { browser: 'Firefox 133', os: 'macOS 10.15', deviceType: 'computer' }],
    ['Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', { browser: 'Chrome 130', os: 'Android 13', deviceType: 'tablet' }],
  ];
  it.each(cases)('reads %s', (ua, expected) => expect(parseUserAgent(ua)).toEqual(expected));
  it('gives nothing for no user agent', () => expect(parseUserAgent(undefined)).toEqual({}));
});
