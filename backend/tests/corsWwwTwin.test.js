import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';

let app;
let wwwTwin;
beforeAll(async () => {
  process.env.CLIENT_URL = 'http://localhost:5173,https://www.fleetops.africa';
  const mod = await import('../src/app.js');
  app = mod.default;
  wwwTwin = mod.wwwTwin;
}, 120_000); // the whole app loads here

describe('the website at both www.fleetops.africa and fleetops.africa', () => {
  it('pairs www and bare domains, never localhost or IPs', () => {
    expect(wwwTwin('https://www.fleetops.africa')).toBe('https://fleetops.africa');
    expect(wwwTwin('https://fleetops.africa')).toBe('https://www.fleetops.africa');
    expect(wwwTwin('http://localhost:5173')).toBeNull();
    expect(wwwTwin('https://192.168.3.229')).toBeNull();
    expect(wwwTwin('http://fleetops.africa')).toBeNull(); // https only
  });

  it('lets the API answer the site at either address when only www is configured', async () => {
    for (const origin of ['https://www.fleetops.africa', 'https://fleetops.africa']) {
      const res = await request(app).options('/api/public/system-status').set('Origin', origin).set('Access-Control-Request-Method', 'GET');
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
  });

  it('still refuses other sites', async () => {
    const res = await request(app).options('/api/public/system-status').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
