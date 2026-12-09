import { describe, expect, it } from 'vitest';
import { emailAppUrl } from '../src/config/env.js';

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
});
