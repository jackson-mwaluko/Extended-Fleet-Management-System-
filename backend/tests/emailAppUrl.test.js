import { describe, expect, it } from 'vitest';
import { emailAppUrl } from '../src/config/env.js';
import { appLink, requestSite, trustedSites } from '../src/utils/appLink.js';

describe('the website address in invitation and reset emails', () => {
  it('uses APP_URL when set', () => {
    expect(emailAppUrl({ APP_URL: 'https://www.fleetops.africa/', CLIENT_URL: 'http://localhost:5173' })).toBe('https://www.fleetops.africa');
  });
  it('never mails a localhost or office-network link when a real address is configured', () => {
    expect(emailAppUrl({ CLIENT_URL: 'http://localhost:5173,http://192.168.3.229:5173,https://www.fleetops.africa' })).toBe('https://www.fleetops.africa');
    expect(emailAppUrl({ CLIENT_URL: 'http://localhost:5173', PUBLIC_APP_URL: 'https://www.fleetops.africa' })).toBe('https://www.fleetops.africa');
  });
  it('falls back to localhost only for local development', () => {
    expect(emailAppUrl({ CLIENT_URL: 'http://localhost:5173' })).toBe('http://localhost:5173');
    expect(emailAppUrl({})).toBe('http://localhost:5173');
  });
  it('never mails localhost from a deployed server, even when only localhost is configured', () => {
    expect(emailAppUrl({ NODE_ENV: 'production', CLIENT_URL: 'http://localhost:5173', PUBLIC_APP_URL: 'http://localhost:5173' })).toBe('https://fleetops.africa');
    expect(emailAppUrl({ RENDER: 'true' })).toBe('https://fleetops.africa');
    expect(emailAppUrl({ NODE_ENV: 'production', APP_URL: 'http://localhost:5173' })).toBe('https://fleetops.africa');
    expect(emailAppUrl({ NODE_ENV: 'production', APP_URL: 'http://localhost:5173', CLIENT_URL: 'https://app.example.com' })).toBe('https://app.example.com');
  });
});

describe('the site a reset or invitation link points at', () => {
  const req = (headers) => ({ get: (k) => headers[k.toLowerCase()], headers });
  const e = { NODE_ENV: 'production', CLIENT_URL: 'http://localhost:5173,https://www.fleetops.africa' };

  it('follows the trusted site the request came from, either twin', () => {
    expect(trustedSites(e).has('https://fleetops.africa')).toBe(true);
    expect(requestSite(req({ origin: 'https://fleetops.africa' }), e)).toBe('https://fleetops.africa');
    expect(requestSite(req({ origin: 'https://www.fleetops.africa' }), e)).toBe('https://www.fleetops.africa');
    expect(requestSite(req({ referer: 'https://www.fleetops.africa/forgot-password' }), e)).toBe('https://www.fleetops.africa');
  });

  it('ignores a forged or local origin, so a reset token is never sent to another site', () => {
    expect(requestSite(req({ origin: 'https://evil.example' }), e)).toBeNull();
    expect(requestSite(req({ origin: 'http://localhost:5173' }), e)).toBeNull();
    expect(requestSite(req({ origin: 'http://192.168.3.229:5173' }), e)).toBeNull();
    expect(appLink(req({ origin: 'https://evil.example' }), e)).not.toMatch(/evil|localhost/);
  });
});
